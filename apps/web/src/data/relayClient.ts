/**
 * The real EbbClient: the relay's HTTP/SSE API (apps/relay, SPEC §5) for the book, `@ebb/sdk` + viem for chain
 * reads, the connected wallet (wagmi, QoreX opens a per-tx window) for ECDSA txs, and the active
 * {@link currentSigner} (QoreX or the demo signer) for every ML-DSA-87 signature.
 */
import {
  approveToken,
  EbbSettlementClient,
  hashOrder,
  MINI_AMM_ABI,
  type MessageDomain,
  mintTestToken,
  newOrder,
  orderFromJSON,
  orderToJSON,
  type PqcSigner,
  PqcUnavailableError,
  readAllowance,
  readKeyStatus,
  readTokenBalance,
  signCancel,
  signEpoch,
  signOrder,
  signWithdraw,
  verifyOrderSignature,
  WEI_PER_UQOR,
  withdrawPayloadToJSON,
} from "@ebb/sdk";
import { type Account, type Chain, createPublicClient, http, type PublicClient, type Transport, type WalletClient } from "viem";
import { ebbChain } from "../wallet/chain";
import { BUILD_DEPLOYMENT, RECORDED_ATTACK } from "./deployments";
import { type ConfirmSign, type EbbClient, type ListOrdersQuery, UserRejected } from "./EbbClient";
import { currentSigner } from "./signer";
import type {
  Address,
  AttackPlan,
  AttackResult,
  Balances,
  EbbConfig,

  FillEvent,
  Hex,
  Order,
  OrderRow,
  OrderStatus,
  PqcKeyStatus,
  SolverLogEvent,
  SolverLogLevel,
  TokenSymbol,
  WindowEvent,
} from "./types";
import { cancelText, epochText, lc, orderText, signedPrefix, withdrawText } from "../lib/ebb";
import { createMockClient } from "./mockClient";

// ── wire shapes (apps/relay/src/store.ts, indexer.ts, app.ts) ───────────────

interface RawConfig {
  chainId: number;
  cosmosChainId: string;
  settlement: Address | null;
  tokens: { qUSD: Address | null; qETH: Address | null } | null;
  amm: Address | null;
  rpc: string;
}

interface RawOrder {
  orderHash: Hex;
  order: unknown;
  signature: Hex;
  status: Exclude<OrderStatus, "partial">;
  filledSell: string;
  createdAt: number;
  updatedAt?: number;
  funded?: boolean;
}

interface RawFill {
  txHash: Hex;
  logIndex: number;
  blockNumber: string;
  orderHash: Hex;
  maker: Address;
  filler: Address;
  sellToken: Address;
  buyToken: Address;
  sellFill: string;
  buyAmount: string;
  recipient: Address;
}

export class RelayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "RelayError";
  }
}

export function rowFromRaw(r: RawOrder): OrderRow {
  const filledSell = BigInt(r.filledSell);
  const status: OrderStatus = r.status === "open" && filledSell > 0n ? "partial" : r.status;
  return { orderHash: lc(r.orderHash), order: orderFromJSON(r.order), signature: r.signature, status, filledSell, createdAt: r.createdAt, funded: r.funded ?? true };
}

const SOLVER_LEVEL: Record<string, SolverLogLevel> = {
  quote: "quote",
  fill: "fill",
  skip: "info",
  idle: "idle",
  window: "window",
  error: "error",
};

/** A readable one-liner from a solver/relay log entry's free-form `details`. */
export function describeDetails(kind: string, orderHash: unknown, details: unknown): string {
  const d = (typeof details === "object" && details !== null ? details : {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof orderHash === "string") parts.push(`${orderHash.slice(0, 10)}…`);
  if (typeof d.message === "string") parts.push(d.message);
  else if (typeof d.event === "string") parts.push(d.event);
  if (typeof d.decision === "string") parts.push(d.decision);
  if (d.profitBps !== undefined) parts.push(`${String(d.profitBps)} bps`);
  if (typeof d.reason === "string") parts.push(d.reason);
  if (typeof d.stage === "string") parts.push(d.stage);
  if (typeof d.error === "string") parts.push(d.error);
  return parts.length ? parts.join(" · ") : kind;
}

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\d+$/.test(v)) return Number(v);
  return null;
};
const big = (v: unknown): bigint | null => {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === "string" && /^\d+$/.test(v)) return BigInt(v);
  return null;
};

/** Window values come in uqor (6 decimals); the UI shows QOR from 18-decimal wei. */
const uqorToWei = (v: bigint | null): bigint | null => (v === null ? null : v * WEI_PER_UQOR);

/** A `window` SSE frame: a solver's `/solver/log` entry (kind "window"/"error") or the relay's own sender event. */
export interface RawWindowEvent {
  source?: string;
  ts?: number;
  solver?: string;
  kind?: string;
  message?: string;
  details?: Record<string, unknown>;
}

/**
 * Turn a `window` frame into a log line plus, for solver frames, the Solver window panel state.
 * Heartbeats (`details.event: "heartbeat"`) carry the live meters; other window events (open, renew, errors)
 * update the status and keep the last known meters. The relay's own window events only go to the log, so they
 * never overwrite the solver's panel.
 */
export function windowFromEvent(
  w: RawWindowEvent,
  prev: WindowEvent | null,
  eventId?: string,
): { log: SolverLogEvent; window: WindowEvent | null } {
  const d = w.details ?? {};
  const message = w.message ?? describeDetails("window", undefined, d);
  const who = w.solver ?? w.source ?? "relay";
  const log: SolverLogEvent = {
    id: eventId ? `e${eventId}` : `w${Math.random().toString(36).slice(2)}`,
    ts: w.ts ?? Date.now(),
    solver: who,
    level: w.kind === "error" ? "error" : "window",
    msg: message,
  };
  if (w.source === "relay" || !w.solver) return { log, window: null };

  const same = prev?.solver === who ? prev : null;
  const opened = d.event === "window.opened" || /window opened/i.test(message);
  const base: WindowEvent = same ?? {
    solver: who,
    status: "open",
    allowedTargets: [],
    blocksRemaining: null,
    blocksTotal: null,
    txsRemaining: null,
    txsTotal: null,
    budgetRemaining: null,
    budgetTotal: null,
    renewals: 0,
    currentBlock: null,
  };
  const next: WindowEvent = { ...base, message, renewals: base.renewals + (opened ? 1 : 0) };
  if (Array.isArray(d.allowedTargets)) next.allowedTargets = d.allowedTargets as Address[];

  if (d.event === "heartbeat") {
    const live = d.live === true;
    next.status = live ? "open" : "closed";
    const blocks = num(d.remainingBlocks);
    next.blocksRemaining = live ? blocks : null;
    // Heartbeats carry no window length; use the largest remaining count seen since the window opened.
    next.blocksTotal = live && blocks !== null ? Math.max(blocks, same?.status === "open" ? (same.blocksTotal ?? 0) : 0) : null;
    next.txsRemaining = live ? num(d.remainingTxs) : null;
    next.txsTotal = live ? num(d.maxTxs) : null;
    next.budgetRemaining = live ? uqorToWei(big(d.remainingValueUqor ?? d.remainingValue)) : null;
    next.budgetTotal = live ? uqorToWei(big(d.maxValueUqor ?? d.maxValue)) : null;

  } else if (w.kind === "error") {
    next.status = "closed";
  } else if (/renew|paus|drain/i.test(message)) {
    next.status = "renewing";
  } else if (opened) {
    next.status = "open";
    next.blocksTotal = null; // a fresh window: re-learn its length from the next heartbeat
  }
  return { log, window: next };
}

export interface RelayClientDeps {
  baseUrl: string;
  /** The connected wallet (wagmi `getWalletClient`); needed for ECDSA txs only. */
  getWalletClient: () => Promise<WalletClient<Transport, Chain, Account> | undefined>;
}

export function createRelayClient(deps: RelayClientDeps): EbbClient {
  const base = deps.baseUrl.replace(/\/$/, "");
  let cfgP: Promise<EbbConfig> | null = null;
  let pub: PublicClient<Transport, Chain> | null = null;
  let mockForAttacks: EbbClient | null = null;
  const knownOrders = new Map<Hex, Order>();
  let lastWindow: WindowEvent | null = null;

  const j = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(`${base}${path}`, {
      cache: "no-store",
      ...init,
      headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...(init?.headers ?? {}) },
    });
    const body = (await res.json().catch(() => ({}))) as T & { error?: string; code?: string };
    if (!res.ok) throw new RelayError(res.status, body.code ?? "Error", body.error ?? `Relay ${res.status} on ${path}`);
    return body;
  };

  const getConfig = () => {
    cfgP ??= j<RawConfig>("/config").then((c): EbbConfig => {
      // The relay answers null until it knows the deployment; fall back to deployments/9800.json.
      const settlement = c.settlement ?? BUILD_DEPLOYMENT?.settlement;
      const qUSD = c.tokens?.qUSD ?? BUILD_DEPLOYMENT?.tokens.qUSD;
      const qETH = c.tokens?.qETH ?? BUILD_DEPLOYMENT?.tokens.qETH;
      if (!settlement || !qUSD || !qETH) throw new Error("The relay doesn't know the deployment yet (no settlement address)");
      return {
        chainId: c.chainId,
        cosmosChainId: c.cosmosChainId,
        settlement: lc(settlement),
        amm: lc(c.amm ?? BUILD_DEPLOYMENT?.amm ?? "0x0000000000000000000000000000000000000000"),
        rpc: c.rpc,
        tokens: {
          qUSD: { symbol: "qUSD", address: lc(qUSD), decimals: 6 },
          qETH: { symbol: "qETH", address: lc(qETH), decimals: 18 },
        },
        mock: false,
      };
    });
    cfgP.catch(() => {
      cfgP = null;
    });
    return cfgP;
  };

  const publicClient = async () => {
    const cfg = await getConfig();
    pub ??= createPublicClient({ chain: ebbChain, transport: http(cfg.rpc || ebbChain.rpcUrls.default.http[0]) });
    return pub;
  };

  const settlement = async (withWallet = false) => {
    const [cfg, pc] = await Promise.all([getConfig(), publicClient()]);
    const walletClient = withWallet ? await wallet() : undefined;
    return new EbbSettlementClient({ address: cfg.settlement, publicClient: pc, ...(walletClient ? { walletClient } : {}) });
  };

  const wallet = async () => {
    const w = await deps.getWalletClient();
    if (!w?.account) throw new Error("Connect a coin-60 QoreX account to send this transaction");
    return w;
  };

  const domain = async (): Promise<MessageDomain & { cosmos: string }> => {
    const c = await getConfig();
    return { chainId: c.chainId, settlement: c.settlement, cosmos: c.cosmosChainId };
  };

  const signerFor = (maker: Address): PqcSigner => {
    const s = currentSigner();
    if (!s) throw new Error("Choose a signer first: QoreX, or the demo signer for a testnet key");
    if (s.address !== lc(maker)) throw new Error(`The active signer is ${s.address}, not ${lc(maker)}`);
    return s;
  };

  const confirmOrThrow = async (confirm: ConfirmSign | undefined, data: string, title: string) => {
    if (confirm && !(await confirm(data, title))) throw new UserRejected();
  };

  const post = <T>(path: string, body: unknown) => j<T>(path, { method: "POST", body: JSON.stringify(body) });

  const toFill = (f: RawFill, timestamp: number): FillEvent => {
    const o = knownOrders.get(lc(f.orderHash));
    const sellFill = BigInt(f.sellFill);
    return {
      orderHash: lc(f.orderHash),
      maker: lc(f.maker),
      filler: lc(f.filler),
      sellToken: lc(f.sellToken),
      buyToken: lc(f.buyToken),
      sellFill,
      buyAmount: BigInt(f.buyAmount),
      recipient: lc(f.recipient),
      // What the floor would have paid for this fill: ceil(sellFill * endBuy / sellAmount). 0 if the order is unknown.
      floorBuyAmount: o ? (sellFill * o.endBuyAmount + o.sellAmount - 1n) / o.sellAmount : 0n,
      txHash: lc(f.txHash),
      blockNumber: Number(f.blockNumber),
      timestamp,
      cachedApproval: false,
    };
  };

  /** Initial fills from `GET /fills`, with block timestamps for the feed (unique blocks only). */
  const initialFills = async (): Promise<FillEvent[]> => {
    const raw = await j<RawFill[]>("/fills?limit=40").catch(() => [] as RawFill[]);
    if (!raw.length) return [];
    const pc = await publicClient();
    const blocks = [...new Set(raw.map((f) => f.blockNumber))].slice(0, 30);
    const ts = new Map<string, number>();
    await Promise.all(
      blocks.map((b) =>
        pc
          .getBlock({ blockNumber: BigInt(b) })
          .then((blk) => ts.set(b, Number(blk.timestamp)))
          .catch(() => undefined),
      ),
    );
    return raw.map((f) => toFill(f, ts.get(f.blockNumber) ?? Math.floor(Date.now() / 1000)));
  };

  return {
    kind: "relay",
    getConfig,

    async listOrders(q?: ListOrdersQuery) {
      const p = new URLSearchParams();
      if (q?.status) p.set("status", q.status);
      if (q?.maker) p.set("maker", lc(q.maker));
      p.set("limit", "200");
      const rows = (await j<RawOrder[]>(`/orders?${p}`)).flatMap((r) => {
        try {
          return [rowFromRaw(r)];
        } catch {
          return []; // a malformed row never breaks the book
        }
      });
      for (const r of rows) knownOrders.set(r.orderHash, r.order);
      return rows;
    },

    subscribe(onEvent) {
      let closed = false;
      const es = new EventSource(`${base}/events`);
      const on = <T>(name: string, handle: (data: T, eventId: string | undefined) => void) =>
        es.addEventListener(name, (msg) => {
          try {
            const m = msg as MessageEvent<string>;
            handle(JSON.parse(m.data) as T, m.lastEventId || undefined);
          } catch {
            /* ignore malformed frames */
          }
        });

      on<RawOrder & { type: string }>("order", (raw) => {
        const row = rowFromRaw(raw);
        knownOrders.set(row.orderHash, row.order);
        onEvent({ type: "order", data: row });
      });
      on<RawFill>("fill", (raw) => onEvent({ type: "fill", data: toFill(raw, Math.floor(Date.now() / 1000)) }));
      on<{ maker: Address; orderHash: Hex; txHash: Hex }>("cancel", (c) =>
        onEvent({ type: "cancel", data: { maker: lc(c.maker), orderHashes: [lc(c.orderHash)], txHash: lc(c.txHash) } }),
      );
      on<{ maker: Address; epoch: number; txHash: Hex }>("epoch", (e) =>
        onEvent({ type: "epoch", data: { maker: lc(e.maker), epoch: e.epoch, txHash: lc(e.txHash) } }),
      );
      on<{ maker: Address; token: Address; to: Address; amount: string; nonce: string; txHash: Hex }>("withdraw", (w) =>
        onEvent({
          type: "withdraw",
          data: { maker: lc(w.maker), token: lc(w.token), to: lc(w.to), amount: BigInt(w.amount), nonce: BigInt(w.nonce), txHash: lc(w.txHash) },
        }),
      );
      on<{ ts?: number; solver?: string; kind: string; orderHash?: Hex; details?: Record<string, unknown> }>("solver", (s, eventId) => {
        const d = s.details ?? {};
        const ev: SolverLogEvent = {
          id: eventId ? `e${eventId}` : `s${Math.random().toString(36).slice(2)}`,
          ts: s.ts ?? Date.now(),
          solver: s.solver ?? "solver",
          level: SOLVER_LEVEL[s.kind] ?? "info",
          msg: describeDetails(s.kind, s.orderHash, d),
          ...(typeof d.txHash === "string" ? { txHash: lc(d.txHash as Hex) } : {}),
        };
        onEvent({ type: "solver", data: ev });
      });
      on<RawWindowEvent>("window", (w, eventId) => {
        const { log, window: win } = windowFromEvent(w, lastWindow, eventId);
        onEvent({ type: "solver", data: log });
        if (win) {
          lastWindow = win;
          onEvent({ type: "window", data: win });
        }
      });

      // Recent fills, then a market price poll (MiniAMM quote for 1 qETH) as the reference line.
      void initialFills().then((fs) => {
        if (!closed) for (const f of fs.reverse()) onEvent({ type: "fill", data: f });
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const poll = async () => {
        try {
          const [cfg, pc] = await Promise.all([getConfig(), publicClient()]);
          if (cfg.amm !== "0x0000000000000000000000000000000000000000") {
            const [price, block] = await Promise.all([
              pc.readContract({ address: cfg.amm, abi: MINI_AMM_ABI, functionName: "getAmountOut", args: [cfg.tokens.qETH.address, 10n ** 18n] }),
              pc.getBlockNumber(),
            ]);
            if (!closed) onEvent({ type: "market", data: { price, block: Number(block), ts: Date.now() } });
          }
        } catch {
          /* the next poll retries */
        }
        if (!closed) timer = setTimeout(poll, 4000);
      };
      void poll();

      return () => {
        closed = true;
        if (timer) clearTimeout(timer);
        es.close();
      };
    },

    async balances(owner): Promise<Balances> {
      const [cfg, pc, s] = await Promise.all([getConfig(), publicClient(), settlement()]);
      const read = async (sym: TokenSymbol) => {
        const token = cfg.tokens[sym].address;
        const [w, i, a] = await Promise.all([
          readTokenBalance(pc, token, owner),
          s.balanceOf(owner, token),
          readAllowance(pc, token, owner, cfg.settlement),
        ]);
        return { wallet: w, internal: i, allowance: a };
      };
      const [qUSD, qETH, epoch, withdrawNonce] = await Promise.all([read("qUSD"), read("qETH"), s.makerEpoch(owner), s.withdrawNonce(owner)]);
      return { owner: lc(owner), tokens: { qUSD, qETH }, epoch, withdrawNonce };
    },

    async keyStatus(addr): Promise<PqcKeyStatus> {
      const pc = await publicClient();
      try {
        const k = await readKeyStatus(pc, addr);
        return {
          address: lc(addr),
          registered: k.registered,
          algorithmId: k.algorithmId,
          pubkeyLength: (k.publicKey.length - 2) / 2,
          possessionProven: k.possessionProven,
          ...(k.keyHash ? { keyHash: k.keyHash } : {}),
        };
      } catch (e) {
        if (!(e instanceof PqcUnavailableError)) console.warn("pqcKeyStatus read failed", e);
        // Inactive precompile or RPC failure: not usable, and the contract fails closed too.
        return { address: lc(addr), registered: false, algorithmId: 0, pubkeyLength: 0, possessionProven: false };
      }
    },

    async prepareOrder(maker, d) {
      const [cfg, dom, s] = await Promise.all([getConfig(), domain(), settlement()]);
      const epoch = await s.makerEpoch(maker);
      const start = Math.floor(Date.now() / 1000);
      const endTime = start + d.decaySeconds;
      const order = newOrder({
        maker: lc(maker),
        sellToken: cfg.tokens[d.sell].address,
        buyToken: cfg.tokens[d.buy].address,
        sellAmount: d.sellAmount,
        startBuyAmount: d.startBuyAmount,
        endBuyAmount: d.endBuyAmount,
        startTime: start,
        endTime,
        deadline: endTime + d.deadlineExtensionSeconds,
        ...(d.recipient ? { recipient: lc(d.recipient) } : {}),
        ...(d.exclusiveFiller ? { exclusiveFiller: lc(d.exclusiveFiller), exclusivityEnd: start + (d.exclusivitySeconds ?? 0) } : {}),
        epoch,
        partiallyFillable: d.partiallyFillable,
      });
      const orderHash = hashOrder(order);
      return { order, orderHash, data: orderText(dom, orderHash), prefix: signedPrefix(dom.cosmos) };
    },

    async signAndPostOrder(maker, p) {
      const [dom, pc] = await Promise.all([domain(), publicClient()]);
      const signed = await signOrder(signerFor(maker), dom, p.order);
      // Check against the key registered on chain before posting: catches a wallet encoding mismatch with a clear
      // message (the QoreX signArbitrary parsing is provisional until the probe lands).
      const key = await readKeyStatus(pc, maker).catch(() => null);
      if (key?.usable && !verifyOrderSignature({ publicKey: key.publicKey, cosmosChainId: dom.cosmos, domain: dom }, p.order, signed.signature)) {
        throw new Error("The signature doesn't verify against your registered ML-DSA-87 key, so the relay would refuse it.");
      }
      const res = await post<{ orderHash: Hex }>("/orders", { order: orderToJSON(signed.order), signature: signed.signature });
      return { orderHash: res.orderHash, signature: signed.signature, data: p.data };
    },

    async deposit(owner, token, amount, onStep) {
      const [cfg, pc, w] = await Promise.all([getConfig(), publicClient(), wallet()]);
      const t = cfg.tokens[token].address;
      const from = w.account.address;
      const allowance = await readAllowance(pc, t, from, cfg.settlement);
      if (allowance < amount) {
        const h = await approveToken(w, t, cfg.settlement, amount);
        await pc.waitForTransactionReceipt({ hash: h });
        onStep?.("approve", h);
      }
      const s = new EbbSettlementClient({ address: cfg.settlement, publicClient: pc, walletClient: w });
      const txHash = await s.deposit(t, amount, owner);
      const r = await pc.waitForTransactionReceipt({ hash: txHash });
      if (r.status !== "success") throw new Error(`Deposit reverted (tx ${txHash})`);
      onStep?.("deposit", txHash);
      return { data: "", txHash };
    },

    async mint(_owner, token, amount) {
      const [cfg, pc, w] = await Promise.all([getConfig(), publicClient(), wallet()]);
      const txHash = await mintTestToken(w, cfg.tokens[token].address, w.account.address, amount);
      await pc.waitForTransactionReceipt({ hash: txHash });
      return { data: "", txHash };
    },

    async cancel(maker, orderHashes, confirm) {
      const dom = await domain();
      await confirmOrThrow(confirm, cancelText(dom, maker, orderHashes), `Cancel ${orderHashes.length} order${orderHashes.length === 1 ? "" : "s"}`);
      const payload = await signCancel(signerFor(maker), dom, maker, orderHashes);
      const { txHash } = await post<{ txHash: Hex }>("/relay/cancel", payload);
      return { data: cancelText(dom, maker, orderHashes), txHash };
    },

    async bumpEpoch(maker, confirm) {
      const [dom, s] = await Promise.all([domain(), settlement()]);
      const epoch = (await s.makerEpoch(maker)) + 1;
      const data = epochText(dom, maker, epoch);
      await confirmOrThrow(confirm, data, "Cancel all orders");
      const payload = await signEpoch(signerFor(maker), dom, maker, epoch);
      const { txHash } = await post<{ txHash: Hex }>("/relay/epoch", payload);
      return { data, txHash, epoch };
    },

    async withdraw(maker, token, amount, to, confirm) {
      const [cfg, dom, s] = await Promise.all([getConfig(), domain(), settlement()]);
      const params = {
        maker: lc(maker),
        token: cfg.tokens[token].address,
        amount,
        to: lc(to),
        nonce: await s.withdrawNonce(maker),
        deadline: BigInt(Math.floor(Date.now() / 1000) + 900),
      };
      const data = withdrawText(dom, params);
      await confirmOrThrow(confirm, data, `Withdraw ${token}`);
      const payload = await signWithdraw(signerFor(maker), dom, params);
      const { txHash } = await post<{ txHash: Hex }>("/relay/withdraw", withdrawPayloadToJSON(payload));
      return { data, txHash };
    },

    async attackPlan(): Promise<AttackPlan> {
      const run = RECORDED_ATTACK;
      if (!run) {
        mockForAttacks ??= createMockClient();
        return mockForAttacks.attackPlan();
      }
      return {
        source: "recorded",
        network: run.network,
        settlement: run.settlement,
        attacker: run.attacker,
        victim: run.victim,
        scenarios: [
          ...run.scenarios.map((s) => ({ id: s.id, title: s.title, attempt: s.action, why: s.why, ...(s.expected ? { expect: s.expected } : {}) })),
          ...(run.honestFill
            ? [{ id: "honestFill", title: "Honest fill on the curve", attempt: "A solver fills a signed order at the decayed price", why: "Signed by the maker's registered ML-DSA-87 key and paid at or above the curve, so it settles.", honest: true }]
            : []),
        ],
      };
    },

    async runAttack(id): Promise<AttackResult> {
      const run = RECORDED_ATTACK;
      if (!run) {
        mockForAttacks ??= createMockClient();
        return mockForAttacks.runAttack(id);
      }
      await new Promise((r) => setTimeout(r, 650));
      if (id === "honestFill" && run.honestFill) {
        const h = run.honestFill.txHash;
        return {
          scenario: id,
          outcome: "succeeded",
          kind: "tx",
          hash: h,
          onChain: h !== null,
          trace: ["$ solver fill (recorded)", "  check   pqcKeyStatus(maker) → ML-DSA-87, possession proven", "  call    fill(order, sig, sellAmount)"],
          ...(run.honestFill.gasUsed !== null ? { gasUsed: run.honestFill.gasUsed } : {}),
          tokensMoved: 0n,
        };
      }
      const s = run.scenarios.find((x) => x.id === id);
      if (!s) throw new Error(`No recorded scenario ${id}`);
      return {
        scenario: id,
        outcome: s.result === "REFUSED" ? "refused" : "succeeded",
        ...(s.error ? { error: s.error } : {}),
        kind: s.mode === "tx" ? "tx" : "simulation",
        hash: s.txHash,
        onChain: s.mode === "tx" && s.txHash !== null,
        trace: [`$ attack ${id}  (recorded run)`, `  try     ${s.action}`, ...(s.expected ? [`  expect  ${s.expected}`] : [])],
        tokensMoved: 0n,
      };
    },
  };
}
