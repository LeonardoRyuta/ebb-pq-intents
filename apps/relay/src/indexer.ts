// SPDX-License-Identifier: MIT
/**
 * Settlement indexer: polls `eth_getLogs` over `[cursor + 1, head]` in bounded chunks (the RPC caps a query at
 * 10,000 blocks), applies each log to the store exactly once, persists the cursor in SQLite and broadcasts what
 * changed. QoreChain has instant finality (no reorgs), so no confirmation depth is needed.
 *
 * Also sweeps open orders past their deadline to `expired` on every tick.
 */
import { type Address, type Hex, ZERO_ADDRESS } from "@ebb/sdk";
import type { RelayChain, SettlementLog } from "./chain.js";
import type { SseHub } from "./sse.js";
import type { RelayStore } from "./store.js";

export const CURSOR_KEY = "indexer.cursor";

export interface IndexerOptions {
  chain: RelayChain;
  store: RelayStore;
  hub: SseHub;
  /** Unix seconds. */
  now: () => number;
  /** First block to index when there is no stored cursor. Default: the head at first start. */
  startBlock?: bigint;
  /** Blocks per getLogs query. Default 2,000. */
  chunkSize?: bigint;
  pollMs?: number;
  log?: (msg: string, data?: Record<string, unknown>) => void;
}

export interface IndexerStatus {
  cursor: string | undefined;
  head: string | undefined;
  lastTickAt: number | undefined;
  lastError: string | undefined;
}

export class Indexer {
  readonly #o: IndexerOptions;
  readonly #chunk: bigint;
  #timer: NodeJS.Timeout | undefined;
  #running = false;
  #stopped = false;
  #head: bigint | undefined;
  #lastTickAt: number | undefined;
  #lastError: string | undefined;
  /** "maker:token" pairs whose internal balance changed since the last funding refresh. */
  readonly #dirty = new Set<string>();

  constructor(o: IndexerOptions) {
    this.#o = o;
    this.#chunk = o.chunkSize ?? 2000n;
    if (this.#chunk < 1n || this.#chunk > 10_000n) throw new RangeError("chunkSize must be 1..10000");
  }

  status(): IndexerStatus {
    return {
      cursor: this.#o.store.getMeta(CURSOR_KEY),
      head: this.#head?.toString(),
      lastTickAt: this.#lastTickAt,
      lastError: this.#lastError,
    };
  }

  start(): void {
    this.#stopped = false;
    const loop = async () => {
      await this.tick();
      if (!this.#stopped) this.#timer = setTimeout(loop, this.#o.pollMs ?? 1500);
    };
    void loop();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
  }

  /** One poll: expire, then catch up to the head (bounded to a few chunks per tick). Never throws. */
  async tick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      this.expire();
      await this.#catchUp(5);
      this.#lastError = undefined;
    } catch (e) {
      this.#lastError = (e as Error).message;
      this.#o.log?.("indexer.error", { error: this.#lastError });
    } finally {
      this.#lastTickAt = this.#o.now();
      this.#running = false;
    }
  }

  /** Mark open orders past their deadline expired and broadcast them. */
  expire(): void {
    for (const rec of this.#o.store.expireOrders(this.#o.now())) {
      this.#o.hub.broadcast("order", { type: "status", ...rec });
    }
  }

  async #catchUp(maxChunks: number): Promise<void> {
    const head = await this.#o.chain.latestBlock();
    this.#head = head;
    const stored = this.#o.store.getMeta(CURSOR_KEY);
    let cursor: bigint;
    if (stored === undefined) {
      cursor = (this.#o.startBlock ?? head + 1n) - 1n;
      this.#o.store.setMeta(CURSOR_KEY, cursor.toString());
    } else {
      cursor = BigInt(stored);
    }
    for (let i = 0; i < maxChunks && cursor < head; i++) {
      const from = cursor + 1n;
      const to = from + this.#chunk - 1n < head ? from + this.#chunk - 1n : head;
      const logs = await this.#o.chain.settlementLogs(from, to);
      this.#o.store.tx(() => {
        for (const log of logs) this.apply(log);
        this.#o.store.setMeta(CURSOR_KEY, to.toString());
      });
      cursor = to;
      await this.refreshFunding();
    }
  }

  /**
   * Re-evaluate the derived `funded` flag of the open orders of every (maker, token) whose internal balance a
   * log touched (Deposited, Withdrawn, Filled for both sides). Reads the balance at the head; an order is
   * funded when that balance covers its own unfilled remainder. A failed read keeps the old flag and stays
   * queued for the next tick.
   */
  async refreshFunding(): Promise<void> {
    const pairs = [...this.#dirty];
    for (const key of pairs) {
      const [maker, token] = key.split(":") as [Address, Address];
      const orders = this.#o.store.openOrdersSelling(maker, token);
      if (orders.length === 0) {
        this.#dirty.delete(key);
        continue;
      }
      let balance: bigint;
      try {
        balance = await this.#o.chain.balanceOf(maker, token);
      } catch (e) {
        this.#o.log?.("indexer.balance", { maker, token, error: (e as Error).message });
        continue;
      }
      this.#dirty.delete(key);
      const now = this.#o.now();
      for (const o of orders) {
        const rec = this.#o.store.setFunded(o.orderHash, balance >= o.remaining, now);
        if (rec) this.#o.hub.broadcast("order", { type: "funding", ...rec });
      }
    }
  }

  #touch(owner: Address, token: Address): void {
    this.#dirty.add(`${owner.toLowerCase()}:${token.toLowerCase()}`);
  }

  /** Apply one log (idempotent: a log id is applied at most once). Exposed for tests. */
  apply(log: SettlementLog): void {
    const { store, hub } = this.#o;
    const now = this.#o.now();
    const id = `${log.txHash}:${log.logIndex}`;
    const base = { txHash: log.txHash, blockNumber: log.blockNumber.toString() };
    if (log.kind === "Filled") {
      const out = store.applyFill(
        {
          txHash: log.txHash,
          logIndex: log.logIndex,
          blockNumber: log.blockNumber.toString(),
          orderHash: log.orderHash,
          maker: log.maker,
          filler: log.filler,
          sellToken: log.sellToken,
          buyToken: log.buyToken,
          sellFill: log.sellFill.toString(),
          buyAmount: log.buyAmount.toString(),
          recipient: log.recipient,
        },
        now,
      );
      if (!out) return;
      this.#touch(log.maker, log.sellToken);
      this.#touch(log.recipient === ZERO_ADDRESS ? log.maker : log.recipient, log.buyToken);
      hub.broadcast("fill", {
        ...out.fill,
        filledSell: out.order?.filledSell,
        status: out.order?.status,
      });
      if (out.order) hub.broadcast("order", { type: "status", ...out.order });
      return;
    }
    if (!store.markLogSeen(id)) return;
    switch (log.kind) {
      case "Cancelled": {
        const rec = store.markCancelled(log.maker, log.orderHash, now);
        hub.broadcast("cancel", { ...base, maker: log.maker, orderHash: log.orderHash });
        if (rec) hub.broadcast("order", { type: "status", ...rec });
        return;
      }
      case "EpochBumped": {
        const recs = store.markEpochBumped(log.maker, log.epoch, now);
        const cancelled: Hex[] = recs.map((r) => r.orderHash);
        hub.broadcast("epoch", { ...base, maker: log.maker, epoch: log.epoch, cancelled });
        for (const r of recs) hub.broadcast("order", { type: "status", ...r });
        return;
      }
      case "OrderApproved":
        hub.broadcast("approved", {
          ...base,
          orderHash: log.orderHash,
          maker: log.maker,
          keyHash: log.keyHash,
        });
        return;
      case "Deposited":
        this.#touch(log.owner, log.token);
        hub.broadcast("deposit", {
          ...base,
          from: log.from,
          owner: log.owner,
          token: log.token,
          amount: log.amount,
        });
        return;
      case "Withdrawn":
        this.#touch(log.maker, log.token);
        hub.broadcast("withdraw", {
          ...base,
          maker: log.maker,
          token: log.token,
          to: log.to,
          amount: log.amount,
          nonce: log.nonce,
        });
        return;
    }
  }
}
