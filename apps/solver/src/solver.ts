// SPDX-License-Identifier: MIT
/**
 * The solver loop. Each tick (per block, ~1.5 s, or immediately on an SSE push):
 *  1. read the head, the open book (relay), and the inventory (buy-token balance ∧ allowance);
 *  2. for every order: authoritative `orderState` from chain, exclusivity, the largest affordable fill, the
 *     AMM quote for what we would receive, gas converted to buy-token terms → profit vs. threshold;
 *  3. allocate inventory to the most profitable fills, pack them into `fillBatch` txs, send through the
 *     WindowedSender (scoped window), and optionally swap the proceeds back on the AMM to realise the profit.
 *
 * Partially filled orders whose approval is cached for the maker's CURRENT key (`orderState.approvedKeyHash ==
 * keccak256(pubkey)`) are sent with an empty signature: ~4.6 KB less calldata and no 91k-gas `pqcVerify`.
 */
import {
  type Address,
  EBB_SETTLEMENT_ABI,
  EBB_TEST_TOKEN_ABI,
  type FillParams,
  type Hex,
  MINI_AMM_ABI,
  normalizeOrder,
} from "@ebb/sdk";
import type { SendResult, WindowedSender } from "@ebb/sdk/node";
import { encodeFunctionData, maxUint256 } from "viem";
import { type BatchLimits, type Candidate, DEFAULT_BATCH_LIMITS, planBatches } from "./batch.js";
import { formatUnitsGrouped, HEARTBEAT_INTERVAL_MS } from "./heartbeat.js";
import type { Market } from "./market.js";
import { assessProfit, gasCostInQusd, minusBps, planFill, type SkipReason } from "./pricing.js";
import type { BookOrder, SolverLogEntry, SolverLogKind } from "./relay.js";

export interface SolverConfig {
  /** Label in logs (the account name, e.g. `solver1`). */
  name: string;
  address: Address;
  settlement: Address;
  amm?: Address | undefined;
  tokens: { qUSD?: Address | undefined; qETH?: Address | undefined };
  minProfitBps: number;
  inclusionDelaySec: number;
  /** qUSD base units per 1 QOR, to price gas. */
  qorPriceQusd: bigint;
  rebalance: boolean;
  rebalanceSlippageBps: number;
  /** After a revert, ignore the order for this many blocks. */
  badBlocks: number;
  /** Modelled gas per fill for the profit decision (real sends use estimateGas × 1.2). */
  gasModel: { withSig: bigint; cached: bigint };
  batch: BatchLimits;
  dryRun: boolean;
  /** Emit an `idle` line at most this often while nothing is profitable. */
  idleIntervalMs: number;
}

export interface SolverDeps {
  market: Market;
  book: () => Promise<{ orders: BookOrder[]; rejected: number }>;
  /** Absent in dry-run. */
  sender?: WindowedSender;
  log: (e: SolverLogEntry) => void;
  now?: () => number;
}

/** Errors meaning another solver (or the maker) got there first: expected under competition, not a bug. */
export const LOST_RACE_ERRORS: ReadonlySet<string> = new Set([
  "Overfill",
  "OrderCancelled",
  "OrderExpired",
  "StaleEpoch",
  "PartialFillNotAllowed",
  "NotExclusiveFiller",
  "InsufficientBalance",
]);

export const DEFAULT_GAS_MODEL = { withSig: 320_000n, cached: 120_000n };

export function defaultConfig(
  base: Pick<SolverConfig, "name" | "address" | "settlement"> & Partial<SolverConfig>,
): SolverConfig {
  return {
    amm: undefined,
    tokens: {},
    minProfitBps: 30,
    inclusionDelaySec: 3,
    qorPriceQusd: 1_000_000n,
    rebalance: true,
    rebalanceSlippageBps: 100,
    badBlocks: 20,
    gasModel: DEFAULT_GAS_MODEL,
    batch: DEFAULT_BATCH_LIMITS,
    dryRun: false,
    idleIntervalMs: HEARTBEAT_INTERVAL_MS,
    ...base,
  };
}

interface Quoted {
  book: BookOrder;
  fill: FillParams;
  owedMax: bigint;
  owedExpected: bigint;
  ammOut: bigint;
  profit: bigint;
  profitBps: number;
  cached: boolean;
  gas: bigint;
}

export interface TickReport {
  considered: number;
  skipped: Partial<Record<SkipReason, number>>;
  profitable: number;
  batches: number;
  sent: number;
}

export class Solver {
  readonly cfg: SolverConfig;
  readonly #d: SolverDeps;
  /** orderHash → block number until which it is ignored. */
  readonly #bad = new Map<Hex, bigint>();
  /** Orders with a fill in flight. */
  readonly #pending = new Set<Hex>();
  readonly #lastQuoteLog = new Map<Hex, { at: number; bps: number }>();
  #busy = false;
  #wake = false;
  #headNumber = 0n;
  #lastIdleAt = Number.NEGATIVE_INFINITY;
  /** `${orderHash}:${reason}` → when that skip was last logged (throttle). */
  readonly #lastSkipLog = new Map<string, number>();

  constructor(cfg: SolverConfig, deps: SolverDeps) {
    this.cfg = cfg;
    this.#d = deps;
  }

  get targets(): Address[] {
    const t = [this.cfg.settlement, this.cfg.amm, this.cfg.tokens.qUSD, this.cfg.tokens.qETH].filter(
      (x): x is Address => x !== undefined,
    );
    return [...new Set(t.map((x) => x.toLowerCase() as Address))];
  }

  isBad(hash: Hex): boolean {
    const until = this.#bad.get(hash);
    if (until === undefined) return false;
    if (this.#headNumber > until) {
      this.#bad.delete(hash);
      return false;
    }
    return true;
  }

  markBad(hash: Hex, why: string): void {
    this.#bad.set(hash, this.#headNumber + BigInt(this.cfg.badBlocks));
    this.#emit("skip", {
      orderHash: hash,
      details: { reason: "marked-bad", why, blocks: this.cfg.badBlocks },
    });
  }

  #emit(kind: SolverLogKind, e: { orderHash?: Hex; details?: Record<string, unknown> } = {}): void {
    this.#d.log({ ts: (this.#d.now ?? Date.now)(), solver: this.cfg.name, kind, ...e });
  }

  #knownToken(t: Address): boolean {
    const { qUSD, qETH } = this.cfg.tokens;
    return t === qUSD || t === qETH;
  }

  /** Gas (wei) priced in `buyToken` units: QOR → qUSD at the configured price, then qUSD → qETH via the AMM. */
  async gasCostIn(buyToken: Address, gasWei: bigint): Promise<bigint> {
    const usd = gasCostInQusd(gasWei, this.cfg.qorPriceQusd);
    if (buyToken === this.cfg.tokens.qUSD) return usd;
    if (usd === 0n || !this.cfg.tokens.qUSD) return 0n;
    return this.#d.market.ammOut(this.cfg.tokens.qUSD, usd);
  }

  /** Approve settlement (to pay buy tokens) and, if rebalancing, the AMM (to sell proceeds). Max allowance once. */
  async ensureApprovals(): Promise<void> {
    const sender = this.#d.sender;
    if (!sender) return;
    const spenders = [this.cfg.settlement, ...(this.cfg.rebalance && this.cfg.amm ? [this.cfg.amm] : [])];
    for (const token of [this.cfg.tokens.qUSD, this.cfg.tokens.qETH]) {
      if (!token) continue;
      for (const spender of spenders) {
        const cur = await this.#d.market.allowance(token, this.cfg.address, spender);
        if (cur >= maxUint256 / 2n) continue;
        const data = encodeFunctionData({
          abi: EBB_TEST_TOKEN_ABI,
          functionName: "approve",
          args: [spender, maxUint256],
        });
        const res = await sender.send({ label: `approve ${token}→${spender}`, to: token, data });
        if (!res.ok) throw new Error(`approve ${token} for ${spender} failed (${res.kind}): ${res.message}`);
        const r = await res.receipt;
        if (r.status !== "success") throw new Error(`approve ${token} for ${spender} reverted`);
        this.#emit("window", { details: { message: "approved", token, spender, txHash: res.hash } });
      }
    }
  }

  /** Request a tick as soon as the current one finishes (SSE push). */
  poke(): void {
    this.#wake = true;
  }

  takeWake(): boolean {
    const w = this.#wake;
    this.#wake = false;
    return w;
  }

  /** One pass. Never throws (errors are logged). */
  async tick(): Promise<TickReport | undefined> {
    if (this.#busy) {
      this.#wake = true;
      return undefined;
    }
    this.#busy = true;
    try {
      return await this.#tick();
    } catch (e) {
      this.#emit("error", { details: { message: (e as Error).message } });
      return undefined;
    } finally {
      this.#busy = false;
    }
  }

  async #tick(): Promise<TickReport> {
    const { market } = this.#d;
    const head = await market.head();
    this.#headNumber = head.number;
    const { orders } = await this.#d.book();
    const report: TickReport = { considered: orders.length, skipped: {}, profitable: 0, batches: 0, sent: 0 };
    const skip = (r: SkipReason) => {
      report.skipped[r] = (report.skipped[r] ?? 0) + 1;
    };

    // inventory: what settlement can pull from us, per buy token
    const available = new Map<Address, bigint>();
    for (const t of [this.cfg.tokens.qUSD, this.cfg.tokens.qETH]) {
      if (!t) continue;
      const [bal, allow] = await Promise.all([
        market.tokenBalance(t, this.cfg.address),
        market.allowance(t, this.cfg.address, this.cfg.settlement),
      ]);
      // biome-ignore lint/complexity/useMathMinMax: bigint (Math.min does not take bigints)
      available.set(t, bal < allow ? bal : allow);
    }
    const gasPrice = await market.gasPrice();
    const keyHashes = new Map<Address, Hex | undefined>();
    // maker:sellToken → internal balance still unreserved this tick (fills debit it; above it they revert)
    const makerLeft = new Map<string, bigint>();
    const makerKey = (o: BookOrder["order"]) => `${o.maker}:${o.sellToken}`;
    const quoteCtx = (b: BookOrder, avail: bigint) => ({
      headTs: head.timestamp,
      avail,
      gasPrice,
      keyHashes,
      makerLeft: makerLeft.get(makerKey(b.order)),
    });

    const quoted: Quoted[] = [];
    for (const b of orders) {
      const o = b.order;
      if (this.#pending.has(b.orderHash)) {
        skip("pending");
        continue;
      }
      if (this.isBad(b.orderHash)) {
        skip("bad");
        continue;
      }
      if (!this.#knownToken(o.buyToken) || !this.#knownToken(o.sellToken)) {
        skip("unknown-token");
        continue;
      }
      if (!makerLeft.has(makerKey(o))) {
        makerLeft.set(makerKey(o), await market.makerBalance(o.maker, o.sellToken));
      }
      const q = await this.#quote(b, quoteCtx(b, available.get(o.buyToken) ?? 0n));
      if ("reason" in q) {
        skip(q.reason);
        continue;
      }
      quoted.push(q);
    }

    // allocate inventory, most profitable first; re-plan partial fills against what is left
    quoted.sort((x, y) => y.profitBps - x.profitBps);
    const chosen: Quoted[] = [];
    for (const q of quoted) {
      const left = available.get(q.book.order.buyToken) ?? 0n;
      const mk = makerKey(q.book.order);
      const makerHas = makerLeft.get(mk) ?? 0n;
      let pick: Quoted | undefined = q;
      if (q.owedMax > left || q.fill.sellFill > makerHas) {
        // an earlier pick used up our inventory or the maker's balance: re-plan a partial fill against the rest
        const re = q.book.order.partiallyFillable
          ? await this.#quote(q.book, quoteCtx(q.book, left))
          : undefined;
        pick = re && !("reason" in re) ? re : undefined;
      }
      if (!pick) {
        const reason: SkipReason = q.fill.sellFill > makerHas ? "unfunded" : "no-inventory";
        skip(reason);
        this.#logSkip(q.book.orderHash, reason);
        continue;
      }
      available.set(pick.book.order.buyToken, left - pick.owedMax);
      makerLeft.set(mk, makerHas - pick.fill.sellFill);
      chosen.push(pick);
    }
    report.profitable = chosen.length;
    if (chosen.length === 0) {
      await this.#maybeIdle(orders.length);
      return report;
    }
    this.#lastIdleAt = (this.#d.now ?? Date.now)();

    const byHash = new Map(chosen.map((c) => [c.book.orderHash, c]));
    const batches = planBatches(
      chosen.map(
        (c): Candidate => ({
          orderHash: c.book.orderHash,
          fill: c.fill,
          profit: c.profit,
          profitBps: c.profitBps,
          gas: c.gas,
        }),
      ),
      this.cfg.batch,
    );
    report.batches = batches.length;
    for (const batch of batches) {
      const items = batch.map((c) => byHash.get(c.orderHash) as Quoted);
      report.sent += await this.execute(items);
    }
    return report;
  }

  /** At most every `idleIntervalMs` while nothing is profitable: "watching N open orders · AMM 3,177.70". */
  async #maybeIdle(openOrders: number): Promise<void> {
    const now = (this.#d.now ?? Date.now)();
    if (now - this.#lastIdleAt < this.cfg.idleIntervalMs) return;
    this.#lastIdleAt = now;
    const { qUSD, qETH } = this.cfg.tokens;
    let ammPrice: string | undefined;
    if (qUSD && qETH && this.cfg.amm) {
      try {
        ammPrice = formatUnitsGrouped(await this.#d.market.ammOut(qETH, 10n ** 18n), 6, 2);
      } catch {
        ammPrice = undefined;
      }
    }
    const noun = openOrders === 1 ? "order" : "orders";
    this.#emit("idle", {
      details: {
        message: `watching ${openOrders} open ${noun}${ammPrice ? ` · AMM ${ammPrice}` : ""}`,
        openOrders,
        ...(ammPrice ? { ammQusdPerQeth: ammPrice } : {}),
        minProfitBps: this.cfg.minProfitBps,
      },
    });
  }

  async #quote(
    b: BookOrder,
    ctx: {
      headTs: number;
      avail: bigint;
      gasPrice: bigint;
      keyHashes: Map<Address, Hex | undefined>;
      /** The maker's unreserved internal balance of the sell token, if known. */
      makerLeft: bigint | undefined;
    },
  ): Promise<Quoted | { reason: SkipReason }> {
    const { headTs, avail, gasPrice, keyHashes } = ctx;
    const o = b.order;
    const [state, cancelled] = await Promise.all([
      this.#d.market.orderState(b.orderHash),
      this.#d.market.isCancelled(o.maker, b.orderHash),
    ]);
    if (cancelled) return { reason: "cancelled" };
    const plan = planFill({
      order: o,
      filledSell: state.filledSell,
      solver: this.cfg.address,
      headTimestamp: headTs,
      inclusionDelaySec: this.cfg.inclusionDelaySec,
      available: avail,
      ...(ctx.makerLeft !== undefined ? { makerBalance: ctx.makerLeft } : {}),
    });
    if (!plan.ok) {
      this.#logSkip(b.orderHash, plan.reason);
      return { reason: plan.reason };
    }
    if (!keyHashes.has(o.maker))
      keyHashes.set(o.maker, await this.#d.market.keyHash(o.maker).catch(() => undefined));
    const keyHash = keyHashes.get(o.maker);
    const cached = keyHash !== undefined && state.approvedKeyHash.toLowerCase() === keyHash.toLowerCase();
    const gas = cached ? this.cfg.gasModel.cached : this.cfg.gasModel.withSig;
    const ammOut = await this.#d.market.ammOut(o.sellToken, plan.sellFill);
    const gasCost = await this.gasCostIn(o.buyToken, gas * gasPrice);
    const a = assessProfit({ owed: plan.owedExpected, ammOut, gasCost, minProfitBps: this.cfg.minProfitBps });
    this.#logQuote(b.orderHash, {
      sellFill: plan.sellFill,
      owed: plan.owedExpected,
      ammOut,
      gasCost,
      profit: a.profit,
      profitBps: a.profitBps,
      thresholdBps: this.cfg.minProfitBps,
      cached,
      decision: a.profitable ? "fill" : "wait",
    });
    if (!a.profitable) return { reason: "unprofitable" };
    return {
      book: b,
      fill: { order: normalizeOrder(o), sig: cached ? "0x" : b.signature, sellFill: plan.sellFill },
      owedMax: plan.owedMax,
      owedExpected: plan.owedExpected,
      ammOut,
      profit: a.profit,
      profitBps: a.profitBps,
      cached,
      gas,
    };
  }

  #logQuote(hash: Hex, details: Record<string, unknown>): void {
    const now = (this.#d.now ?? Date.now)();
    const bps = Number(details.profitBps);
    const last = this.#lastQuoteLog.get(hash);
    if (last && now - last.at < 5_000 && Math.abs(last.bps - bps) < 5 && details.decision !== "fill") return;
    this.#lastQuoteLog.set(hash, { at: now, bps });
    if (this.#lastQuoteLog.size > 5000) this.#lastQuoteLog.clear();
    this.#emit("quote", { orderHash: hash, details });
  }

  #logSkip(hash: Hex, reason: SkipReason): void {
    const now = (this.#d.now ?? Date.now)();
    const key = `${hash}:${reason}`;
    const last = this.#lastSkipLog.get(key);
    if (last !== undefined && now - last < 10_000) return;
    if (this.#lastSkipLog.size > 5000) this.#lastSkipLog.clear();
    this.#lastSkipLog.set(key, now);
    this.#emit("skip", { orderHash: hash, details: { reason } });
  }

  /** Send one batch (or a single fill). Returns the number of fills sent. Splits a batch that would revert. */
  async execute(items: readonly Quoted[]): Promise<number> {
    if (items.length === 0) return 0;
    if (this.cfg.dryRun || !this.#d.sender) {
      for (const q of items) {
        this.#emit("fill", {
          orderHash: q.book.orderHash,
          details: { dryRun: true, sellFill: q.fill.sellFill, owed: q.owedExpected, profitBps: q.profitBps },
        });
      }
      return items.length;
    }
    const sender = this.#d.sender;
    const first = items[0] as Quoted;
    const data =
      items.length === 1
        ? encodeFunctionData({
            abi: EBB_SETTLEMENT_ABI,
            functionName: "fill",
            args: [first.fill.order, first.fill.sig, first.fill.sellFill],
          })
        : encodeFunctionData({
            abi: EBB_SETTLEMENT_ABI,
            functionName: "fillBatch",
            args: [items.map((q) => q.fill)],
          });
    const label =
      items.length === 1 ? `fill ${first.book.orderHash.slice(0, 10)}` : `fillBatch×${items.length}`;
    const res = await sender.send({ label, to: this.cfg.settlement, data });
    if (!res.ok) return this.#onFailure(items, res);

    for (const q of items) this.#pending.add(q.book.orderHash);
    for (const q of items) {
      this.#emit("fill", {
        orderHash: q.book.orderHash,
        details: {
          stage: "sent",
          txHash: res.hash,
          batch: items.length,
          sellFill: q.fill.sellFill,
          owed: q.owedExpected,
          expectedProfit: q.profit,
          profitBps: q.profitBps,
          cachedApproval: q.cached,
          gasLimit: res.gas,
          maxFeePerGas: res.fees.maxFeePerGas,
        },
      });
    }
    void res.receipt
      .then(async (r) => {
        if (r.status === "success") {
          for (const q of items) {
            this.#emit("fill", {
              orderHash: q.book.orderHash,
              details: { stage: "confirmed", txHash: res.hash, block: r.blockNumber, gasUsed: r.gasUsed },
            });
          }
          if (this.cfg.rebalance) for (const q of items) await this.rebalance(q);
        } else {
          for (const q of items) this.markBad(q.book.orderHash, "reverted on chain (likely lost the race)");
        }
      })
      .catch((e: unknown) =>
        this.#emit("error", { details: { message: `receipt: ${(e as Error).message}` } }),
      )
      .finally(() => {
        for (const q of items) this.#pending.delete(q.book.orderHash);
      });
    return items.length;
  }

  async #onFailure(items: readonly Quoted[], res: Extract<SendResult, { ok: false }>): Promise<number> {
    const sender = this.#d.sender;
    if (res.kind === "revert" && items.length > 1 && sender) {
      // fillBatch is atomic: find the culprits by estimating each fill alone, then resend the rest
      const good: Quoted[] = [];
      for (const q of items) {
        const data = encodeFunctionData({
          abi: EBB_SETTLEMENT_ABI,
          functionName: "fill",
          args: [q.fill.order, q.fill.sig, q.fill.sellFill],
        });
        try {
          await sender.gasFor({ to: this.cfg.settlement, data });
          good.push(q);
        } catch {
          this.markBad(q.book.orderHash, "fill would revert (found by splitting a batch)");
        }
      }
      return good.length > 0 && good.length < items.length ? this.execute(good) : 0;
    }
    for (const q of items) {
      if (res.kind === "revert") {
        if (res.reason && LOST_RACE_ERRORS.has(res.reason)) {
          this.#emit("skip", {
            orderHash: q.book.orderHash,
            details: { reason: "lost-race", error: res.reason },
          });
          this.markBad(q.book.orderHash, res.reason);
        } else {
          this.#emit("error", {
            orderHash: q.book.orderHash,
            details: { stage: res.stage, error: res.reason ?? "revert", message: res.message.slice(0, 300) },
          });
          this.markBad(q.book.orderHash, res.reason ?? "revert");
        }
      } else {
        this.#emit("error", {
          orderHash: q.book.orderHash,
          details: { stage: res.stage, kind: res.kind, message: res.message.slice(0, 300) },
        });
      }
    }
    return 0;
  }

  /** Swap the sell token we just received back into the buy token on the AMM (realises the profit). */
  async rebalance(q: Quoted): Promise<void> {
    const sender = this.#d.sender;
    const amm = this.cfg.amm;
    if (!sender || !amm) return;
    const o = q.book.order;
    let quote: bigint;
    try {
      quote = await this.#d.market.ammOut(o.sellToken, q.fill.sellFill);
    } catch (e) {
      this.#emit("error", {
        orderHash: q.book.orderHash,
        details: { stage: "rebalance", message: (e as Error).message },
      });
      return;
    }
    const minOut = minusBps(quote, this.cfg.rebalanceSlippageBps);
    const data = encodeFunctionData({
      abi: MINI_AMM_ABI,
      functionName: "swap",
      args: [o.sellToken, q.fill.sellFill, minOut, this.cfg.address],
    });
    const res = await sender.send({ label: "rebalance swap", to: amm, data });
    if (!res.ok) {
      this.#emit("error", {
        orderHash: q.book.orderHash,
        details: { stage: "rebalance", kind: res.kind, reason: res.reason },
      });
      return;
    }
    this.#emit("fill", {
      orderHash: q.book.orderHash,
      details: {
        stage: "rebalanced",
        txHash: res.hash,
        tokenIn: o.sellToken,
        amountIn: q.fill.sellFill,
        minOut,
      },
    });
  }

  /** Wait for in-flight work (graceful shutdown). */
  async drain(timeoutMs = 60_000): Promise<void> {
    const until = Date.now() + timeoutMs;
    while (this.#pending.size > 0 && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    await this.#d.sender?.drain();
  }
}
