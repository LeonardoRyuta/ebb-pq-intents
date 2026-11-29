/**
 * A rich in-memory stand-in for the relay, the chain and the solver. Prices decay with the real
 * SPEC §1 math (`@ebb/sdk` decayedBuyAmount/buyOwed); a simulated solver fills when the MiniAMM reference price crosses
 * the curve; windows drain and renew; attacks are refused with the reverts the contract raises.
 * Nothing here touches a network.
 */
import { keccak256, toHex } from "viem";
import { MOCK_SCENARIOS } from "./attacks";
import { UserRejected, type ConfirmSign, type EbbClient, type ListOrdersQuery } from "./EbbClient";
import type {
  Address,
  AttackResult,
  AttackPlan,
  Balances,
  EbbConfig,
  EbbEvent,
  FillEvent,
  Hex,
  Order,
  OrderDraft,
  OrderRow,
  PqcKeyStatus,
  PreparedOrder,
  SolverLogEvent,
  SolverLogLevel,
  TokenSymbol,
  WindowEvent,
} from "./types";
import { buyOwed, decayedBuyAmount, hashOrder, newSalt } from "@ebb/sdk";
import { fmtAmount, shortHex } from "../lib/format";
import { ZERO_ADDRESS, cancelText, epochText, lc, orderText, randomHash, signedPrefix, withdrawText } from "../lib/ebb";

/** The demo maker used when no wallet is connected in mock mode. */
export const DEMO_MAKER: Address = "0x5eb1a0c0de0f7e3d2a9c4b8e6f1d0a7b3c5e9f21";

/** Stand-in for keccak256(pubkey) of the demo maker's ML-DSA-87 key. */
const DEMO_KEY_HASH = keccak256(toHex("ebb demo maker ml-dsa-87 public key"));
const SETTLEMENT: Address = "0xebb5e771e3e000000000000000000000000000a1";
const SETTLEMENT_2: Address = "0xebb5e771e3e000000000000000000000000000b2";
const AMM: Address = "0xa3330000000000000000000000000000000000a3";
const QUSD: Address = "0x0005d0000000000000000000000000000000c0de";
const QETH: Address = "0x000e7e0000000000000000000000000000000e7e";
const ATTACKER: Address = "0xbad0bad0bad0bad0bad0bad0bad0bad0bad0bad0";

const SOLVERS: { name: string; address: Address }[] = [
  { name: "solver-a", address: "0x50a1e7000000000000000000000000000000000a" },
  { name: "solver-b", address: "0x50a1e7000000000000000000000000000000000b" },
];

const DEC: Record<TokenSymbol, number> = { qUSD: 6, qETH: 18 };
const ADDR: Record<TokenSymbol, Address> = { qUSD: QUSD, qETH: QETH };
const SYMBOL_OF = (a: Address): TokenSymbol => (lc(a) === QUSD ? "qUSD" : "qETH");

const BLOCK_MS = 2000;
const E18 = 10n ** 18n;
const E6 = 10n ** 6n;

const CONFIG: EbbConfig = {
  chainId: 9800,
  cosmosChainId: "qorechain-diana",
  settlement: SETTLEMENT,
  tokens: {
    qUSD: { symbol: "qUSD", address: QUSD, decimals: 6 },
    qETH: { symbol: "qETH", address: QETH, decimals: 18 },
  },
  amm: AMM,
  rpc: "https://evm-testnet.qore.host",
  mock: true,
};

const CTX = { chainId: CONFIG.chainId, settlement: CONFIG.settlement };

// ---------------------------------------------------------------- helpers

const nowS = () => Math.floor(Date.now() / 1000);
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)] as T;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const randomAddress = (): Address => {
  const b = new Uint8Array(20);
  crypto.getRandomValues(b);
  return toHex(b) as Address;
};
/** Fraction (float) -> bigint basis points multiply, to keep amounts bigint. */
const mulF = (x: bigint, f: number) => (x * BigInt(Math.round(f * 1_000_000))) / 1_000_000n;

let fakeSigCache: Hex | null = null;
/** A 4627-byte ML-DSA-87-sized signature. Shared bytes with a unique tail, to keep memory flat. */
function fakeMlDsaSig(): Hex {
  if (!fakeSigCache) {
    const b = new Uint8Array(4627 - 32);
    crypto.getRandomValues(b);
    fakeSigCache = toHex(b);
  }
  return (fakeSigCache + randomHash().slice(2)) as Hex;
}

// ---------------------------------------------------------------- state

/** The mock always knows its window meters. */
type MockWindow = Omit<WindowEvent, "blocksRemaining" | "blocksTotal" | "txsRemaining" | "txsTotal" | "budgetRemaining" | "budgetTotal" | "currentBlock"> & {
  blocksRemaining: number;
  blocksTotal: number;
  txsRemaining: number;
  txsTotal: number;
  budgetRemaining: bigint;
  budgetTotal: bigint;
  currentBlock: number;
};

interface Wallet {
  wallet: Record<TokenSymbol, bigint>;
  internal: Record<TokenSymbol, bigint>;
  allowance: Record<TokenSymbol, bigint>;
  epoch: number;
  withdrawNonce: bigint;
}

class MockChain {
  block = 1_284_000 + Math.floor(Math.random() * 4000);
  /** qUSD per qETH, 6 decimals */
  price = 3_412_500_000n;
  anchor = 3_412_500_000n;
  orders = new Map<Hex, OrderRow>();
  wallets = new Map<Address, Wallet>();
  listeners = new Set<(e: EbbEvent) => void>();
  window: MockWindow = {
    solver: "solver-a",
    status: "open",
    allowedTargets: [SETTLEMENT],
    blocksRemaining: 512,
    blocksTotal: 600,
    txsRemaining: 34,
    txsTotal: 40,
    budgetRemaining: 4_200_000_000_000_000_000n,
    budgetTotal: 5n * E18,
    renewals: 3,
    currentBlock: 0,
  };
  renewTicks = 0;
  logSeq = 0;
  timer: ReturnType<typeof setInterval> | null = null;
  tick = 0;

  constructor() {
    this.window.currentBlock = this.block;
    this.seed();
  }

  emit(e: EbbEvent) {
    for (const l of this.listeners) l(e);
  }

  log(level: SolverLogLevel, msg: string, solver = "solver-a", txHash?: Hex) {
    const ev: SolverLogEvent = { id: `l${++this.logSeq}`, ts: Date.now(), solver, level, msg, txHash };
    this.recentLogs.push(ev);
    if (this.recentLogs.length > 40) this.recentLogs.shift();
    this.emit({ type: "solver", data: ev });
  }

  walletOf(a: Address): Wallet {
    const k = lc(a);
    let w = this.wallets.get(k);
    if (!w) {
      w = {
        wallet: { qUSD: 25_000n * E6, qETH: 10n * E18 },
        internal: { qUSD: 12_000n * E6, qETH: 6n * E18 },
        allowance: { qUSD: 0n, qETH: 0n },
        epoch: 0,
        withdrawNonce: 0n,
      };
      this.wallets.set(k, w);
    }
    return w;
  }

  // ---------------------------------------------- order generation

  /** Build a realistic order around the current market. `ageS` backdates its start. */
  makeOrder(maker: Address, opts: { ageS?: number; sell?: TokenSymbol } = {}): Order {
    const sell: TokenSymbol = opts.sell ?? (Math.random() < 0.7 ? "qETH" : "qUSD");
    const buy: TokenSymbol = sell === "qETH" ? "qUSD" : "qETH";
    const premium = rand(0.025, 0.055);
    const discount = rand(0.015, 0.035);
    const decay = Math.round(rand(70, 200));
    const ext = Math.round(rand(60, 240));
    const start = nowS() - (opts.ageS ?? 0);
    let sellAmount: bigint;
    let fairBuy: bigint;
    if (sell === "qETH") {
      sellAmount = mulF(E18, Number(rand(0.25, 4).toFixed(2)));
      fairBuy = (sellAmount * this.price) / E18;
    } else {
      sellAmount = BigInt(Math.round(rand(500, 12_000))) * E6;
      fairBuy = (sellAmount * E18) / this.price;
    }
    const partial = Math.random() < 0.45;
    const exclusive = Math.random() < 0.15;
    return {
      maker: lc(maker),
      sellToken: ADDR[sell],
      buyToken: ADDR[buy],
      recipient: ZERO_ADDRESS,
      sellAmount,
      startBuyAmount: mulF(fairBuy, 1 + premium),
      endBuyAmount: mulF(fairBuy, 1 - discount),
      startTime: start,
      endTime: start + decay,
      deadline: start + decay + ext,
      exclusiveFiller: exclusive ? SOLVERS[1]!.address : ZERO_ADDRESS,
      exclusivityEnd: exclusive ? start + Math.round(decay * 0.25) : 0,
      epoch: this.walletOf(maker).epoch,
      partiallyFillable: partial,
      salt: newSalt(),
    };
  }

  addOrder(order: Order, signature: Hex = fakeMlDsaSig()): OrderRow {
    const orderHash = hashOrder(order);
    const row: OrderRow = {
      orderHash,
      order,
      signature,
      status: "open",
      filledSell: 0n,
      createdAt: order.startTime,
      funded: true,
    };
    this.orders.set(orderHash, row);
    this.emit({ type: "order", data: { ...row } });
    return row;
  }

  seed() {
    const makers = [DEMO_MAKER, randomAddress(), randomAddress(), randomAddress(), randomAddress()];
    // A short history: a few settled, one cancelled, one expired.
    for (let i = 0; i < 5; i++) {
      const o = this.makeOrder(pick(makers.slice(1)), { ageS: Math.round(rand(150, 290)) });
      const row = this.addOrderSilent(o);
      const fillAt = o.startTime + Math.round((o.endTime - o.startTime) * rand(0.35, 0.8));
      row.filledSell = o.sellAmount;
      row.status = "filled";
      this.recentFills.push(this.fillEvent(row, o.sellAmount, buyOwed(o, o.sellAmount, fillAt), pick(SOLVERS), fillAt, false));
    }
    const c = this.addOrderSilent(this.makeOrder(makers[2]!, { ageS: 160 }));
    c.status = "cancelled";
    const x = this.addOrderSilent(this.makeOrder(makers[3]!, { ageS: 900 }));
    x.status = "expired";
    // Live book: staggered ages so prices sit at different points on their curves.
    const ages = [8, 22, 35, 48, 64, 80];
    ages.forEach((age, i) => {
      const maker = i === 1 || i === 4 ? DEMO_MAKER : pick(makers.slice(1));
      this.addOrderSilent(this.makeOrder(maker, { ageS: age }));
    });
    // One of the maker's orders partly filled already.
    const own = [...this.orders.values()].filter((r) => r.order.maker === DEMO_MAKER && r.status === "open");
    const p = own[0];
    if (p) {
      p.order = { ...p.order, partiallyFillable: true };
      // re-key: the partial flag is inside the hash
      this.orders.delete(p.orderHash);
      p.orderHash = hashOrder(p.order);
      p.filledSell = p.order.sellAmount / 3n;
      p.status = "partial";
      this.orders.set(p.orderHash, p);
    }
    this.recentFills.sort((a, b) => b.timestamp - a.timestamp);
  }

  recentFills: FillEvent[] = [];
  recentLogs: SolverLogEvent[] = [];

  addOrderSilent(o: Order): OrderRow {
    const orderHash = hashOrder(o);
    const row: OrderRow = { orderHash, order: o, signature: fakeMlDsaSig(), status: "open", filledSell: 0n, createdAt: o.startTime, funded: true };
    this.orders.set(orderHash, row);
    return row;
  }

  fillEvent(row: OrderRow, sellFill: bigint, buyAmount: bigint, solver: { name: string; address: Address }, ts: number, cached: boolean): FillEvent {
    const o = row.order;
    return {
      orderHash: row.orderHash,
      maker: o.maker,
      filler: solver.address,
      solverName: solver.name,
      sellToken: o.sellToken,
      buyToken: o.buyToken,
      sellFill,
      buyAmount,
      recipient: o.recipient === ZERO_ADDRESS ? o.maker : o.recipient,
      floorBuyAmount: buyOwed(o, sellFill, o.endTime),
      txHash: randomHash(),
      blockNumber: this.block - Math.max(0, Math.round((nowS() - ts) / (BLOCK_MS / 1000))),
      timestamp: ts,
      cachedApproval: cached,
    };
  }

  // ---------------------------------------------- simulation loop

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.step(), BLOCK_MS);
    this.log("info", `connected to relay · ${this.openCount()} open orders`);
    this.log("window", `window open · allowed_targets=[${shortHex(SETTLEMENT)}] · ${this.window.blocksRemaining} blocks left`);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  openCount() {
    let n = 0;
    for (const r of this.orders.values()) if (r.status === "open" || r.status === "partial") n++;
    return n;
  }

  step() {
    this.block += 1;
    this.tick += 1;
    const t = nowS();

    // Reference market: mean-reverting random walk.
    const drift = Number(this.anchor - this.price) / Number(this.anchor);
    const move = rand(-0.0011, 0.0011) + drift * 0.05;
    this.price = mulF(this.price, 1 + move);
    this.emit({ type: "market", data: { price: this.price, block: this.block, ts: Date.now() } });

    // Expiry.
    for (const r of this.orders.values()) {
      if ((r.status === "open" || r.status === "partial") && t > r.order.deadline) {
        r.status = "expired";
        this.emit({ type: "order", data: { ...r } });
        this.log("info", `order ${shortHex(r.orderHash)} expired unfilled at its floor`);
      }
    }

    // Window bookkeeping.
    this.stepWindow();

    // Solver pass.
    if (this.window.status === "open") this.solverPass(t);
    if (this.tick % 8 === 0) this.log("idle", `watching ${this.openCount()} open orders · AMM ${fmtAmount(this.price, 6, 2)}`, pick(SOLVERS).name);

    // Fresh flow: a new maker order every few blocks, and keep the book populated.
    const open = this.openCount();
    if ((this.tick % 4 === 0 && open < 12) || open < 4) {
      const maker = Math.random() < 0.18 ? DEMO_MAKER : randomAddress();
      const row = this.addOrder(this.makeOrder(maker));
      this.log("info", `new order ${shortHex(row.orderHash)} · ML-DSA-87 verified by relay`, "relay");
    }
  }

  stepWindow() {
    const w = this.window;
    w.currentBlock = this.block;
    if (w.status === "renewing") {
      this.renewTicks += 1;
      if (this.renewTicks === 1) this.log("window", "drained pending txs · closing window", w.solver);
      if (this.renewTicks === 2) this.log("window", "MsgOpenEVMWindow signed (ML-DSA-87) · waiting for inclusion", w.solver);
      if (this.renewTicks >= 3) {
        w.status = "open";
        w.blocksRemaining = w.blocksTotal;
        w.txsRemaining = w.txsTotal;
        w.budgetRemaining = w.budgetTotal;
        w.renewals += 1;
        this.renewTicks = 0;
        this.log("window", `window #${w.renewals} open · nonce re-read · resuming`, w.solver);
      }
    } else {
      // Demo pacing: windows tick down faster than real time so renewals show up on camera.
      w.blocksRemaining = Math.max(0, w.blocksRemaining - 6);
      const low =
        w.blocksRemaining < w.blocksTotal * 0.2 ||
        w.txsRemaining < w.txsTotal * 0.2 ||
        w.budgetRemaining < w.budgetTotal / 5n;
      if (low) {
        w.status = "renewing";
        this.renewTicks = 0;
        this.log("warn", `window below 20% (${w.blocksRemaining} blocks, ${w.txsRemaining} txs) · pausing fills to renew`, w.solver);
      }
    }
    this.emit({ type: "window", data: { ...w, allowedTargets: [...w.allowedTargets] } });
  }

  solverPass(t: number) {
    const rows = [...this.orders.values()].filter((r) => r.status === "open" || r.status === "partial");
    let quoted = false;
    for (const r of rows) {
      const o = r.order;
      if (t < o.startTime) continue;
      const remaining = o.sellAmount - r.filledSell;
      if (remaining <= 0n) continue;
      const decayed = decayedBuyAmount(o, t);
      const sellSym = SYMBOL_OF(o.sellToken);
      const buySym = SYMBOL_OF(o.buyToken);
      // MiniAMM quote for the full sellAmount, 0.3% fee, small price impact.
      const impact = sellSym === "qETH" ? Number(o.sellAmount) / Number(E18) / 900 : Number(o.sellAmount) / Number(E6) / 3_000_000;
      const gross = sellSym === "qETH" ? (o.sellAmount * this.price) / E18 : (o.sellAmount * E18) / this.price;
      const quote = mulF(gross, 0.997 * (1 - impact));
      const gas = sellSym === "qETH" ? 600_000n : 180_000_000_000_000n; // ~0.6 qUSD / 0.00018 qETH
      const exclusiveFor = o.exclusiveFiller !== ZERO_ADDRESS && t < o.exclusivityEnd ? o.exclusiveFiller : null;
      if (decayed + gas <= quote) {
        const solver = exclusiveFor ? SOLVERS.find((s) => s.address === exclusiveFor) ?? SOLVERS[1]! : pick(SOLVERS);
        // Partial fills when liquidity is thin: fill about half of big orders first.
        let sellFill = remaining;
        if (o.partiallyFillable && r.filledSell === 0n && Math.random() < 0.6) sellFill = (remaining * BigInt(Math.round(rand(35, 65)))) / 100n;
        const owed = buyOwed(o, sellFill, t);
        const cached = r.filledSell > 0n;
        r.filledSell += sellFill;
        r.status = r.filledSell >= o.sellAmount ? "filled" : "partial";
        // Internal accounting (only the maker's wallet record is tracked here).
        const mw = this.walletOf(o.maker);
        mw.internal[sellSym] = mw.internal[sellSym] - sellFill < 0n ? 0n : mw.internal[sellSym] - sellFill;
        mw.internal[buySym] += owed;
        const fe = this.fillEvent(r, sellFill, owed, solver, t, cached);
        fe.blockNumber = this.block;
        this.window.txsRemaining = Math.max(0, this.window.txsRemaining - 1);
        const gasCost = cached ? 61_000n : 198_000n;
        this.window.budgetRemaining -= gasCost * 1_000_000_000n * 110n; // ~110 gwei-equivalent
        if (this.window.budgetRemaining < 0n) this.window.budgetRemaining = 0n;
        this.emit({ type: "fill", data: fe });
        this.emit({ type: "order", data: { ...r } });
        const edge = quote - decayed;
        this.log(
          "fill",
          `fill ${shortHex(r.orderHash)} · ${fmtAmount(sellFill, DEC[sellSym], sellSym === "qETH" ? 3 : 0)} ${sellSym} → ${fmtAmount(owed, DEC[buySym], buySym === "qETH" ? 4 : 2)} ${buySym} · edge ${fmtAmount(edge, DEC[buySym], buySym === "qETH" ? 5 : 2)} · ${cached ? "cached approval, verify skipped" : "pqcVerify ok"}`,
          solver.name,
          fe.txHash,
        );
        return; // one fill per block keeps the feed readable
      }
      if (!quoted && Math.random() < 0.35) {
        quoted = true;
        const wait = decayed - quote;
        this.log(
          "quote",
          `${shortHex(r.orderHash)} owes ${fmtAmount(decayed, DEC[buySym], buySym === "qETH" ? 4 : 2)} ${buySym} · AMM ${fmtAmount(quote, DEC[buySym], buySym === "qETH" ? 4 : 2)} · wait (${fmtAmount(wait > 0n ? wait : 0n, DEC[buySym], buySym === "qETH" ? 5 : 2)} above)`,
          pick(SOLVERS).name,
        );
      }
    }
  }
}

// ---------------------------------------------------------------- client

function keyFor(addr: Address): PqcKeyStatus {
  // `?key=missing` or `?key=unproven` in the URL demos the warning badge.
  const mode = typeof location !== "undefined" ? new URLSearchParams(location.search).get("key") : null;
  if (mode === "missing") return { address: lc(addr), registered: false, algorithmId: 0, pubkeyLength: 0, possessionProven: false };
  return {
    address: lc(addr),
    registered: true,
    algorithmId: 1,
    pubkeyLength: 2592,
    possessionProven: mode !== "unproven",
    keyHash: DEMO_KEY_HASH,
  };
}

async function confirmOrThrow(confirm: ConfirmSign | undefined, data: string, title: string) {
  if (confirm && !(await confirm(data, title))) throw new UserRejected();
}

export function createMockClient(): EbbClient {
  const chain = new MockChain();

  const attackTrace = (id: string, victimOrder: OrderRow | undefined): string[] => {
    const m = shortHex(DEMO_MAKER, 6, 4);
    const oh = victimOrder ? shortHex(victimOrder.orderHash, 10, 4) : "0x…";
    switch (id) {
      case "withdraw":
        return [
          `$ attack withdraw --maker ${m} --token qUSD --amount 12000 --to ${shortHex(ATTACKER)}`,
          "  signer  secp256k1 (stolen) · window open, allowed_targets=[Settlement]",
          "  sig     65 bytes  ECDSA over the WITHDRAW message",
          "  send    withdraw(maker, qUSD, 12000000000, attacker, nonce=0, deadline=+900s, sig)",
        ];
      case "forge":
        return [
          `$ attack forge --maker ${m} --sell 6 qETH --for 1 qUSD`,
          "  keygen  fresh ML-DSA-87 keypair (attacker's own)",
          "  sig     4627 bytes over 'Ebb order v1 … order:0x91c4…'",
          "  call    fill(order, sig, 6e18) from a funded solver",
          "  check   pqcKeyStatus(maker) → registered key 0x7c1f…8f7e ≠ signer",
        ];
      case "replayFilled":
        return [
          `$ attack replay --order ${oh}`,
          "  source  relay /orders?status=filled · original maker signature",
          "  state   filledSell == sellAmount",
          "  call    fill(order, sig, sellAmount)",
        ];
      case "tamperPrice":
        return [
          `$ attack tamper --order ${oh} --field endBuyAmount --value 1`,
          "  reuse   maker's 4627-byte signature",
          "  hash    orderHash changed 0x3b9e… → 0xd210…",
          "  call    fill(tamperedOrder, sig, sellAmount)",
        ];
      case "tamperRecipient":
        return [
          `$ attack tamper --order ${oh} --field recipient --value ${shortHex(ATTACKER)}`,
          "  reuse   maker's signature",
          "  call    fill(tamperedOrder, sig, sellAmount)",
        ];
      case "cancel":
        return [
          `$ attack cancel --maker ${m} --orders 3`,
          "  sender  maker's EOA (stolen key), window open",
          "  sig     65 bytes ECDSA, padded to 4627",
          "  send    cancel(maker, [0x1a…, 0x7f…, 0xc2…], sig)",
        ];
      case "bumpEpoch":
        return [
          `$ attack epoch --maker ${m} --epoch 7`,
          "  sender  maker's EOA (stolen key)",
          "  send    bumpEpoch(maker, 7, sig)",
        ];
      case "crossDeployment":
        return [
          `$ attack replay --order ${oh} --settlement ${shortHex(SETTLEMENT_2)}`,
          `  signed  settlement:${shortHex(SETTLEMENT, 8, 4)} (deployment #1)`,
          `  target  settlement:${shortHex(SETTLEMENT_2, 8, 4)} (deployment #2)`,
          "  call    fill(order, sig, sellAmount) on #2",
        ];
      case "solverBelowCurve":
        return [
          `$ attack solver --key solver-b (stolen) --order ${oh} --price 2900`,
          "  curve   owes 3,385.10 qUSD/qETH at block now",
          "  build   order' with startBuy=endBuy=2900 · reuse maker sig",
          "  call    fill(order', sig, sellAmount) via solver-b's scoped window",
        ];
      case "honestFill":
        return [
          `$ solver fill --order ${oh}`,
          "  quote   AMM 3,401.20 ≥ curve 3,385.10 + gas",
          "  check   pqcKeyStatus(maker) → ML-DSA-87, possession proven",
          "  call    fill(order, sig, sellAmount) via solver-a's scoped window",
        ];
      default: {
        const s = MOCK_SCENARIOS.find((x) => x.id === id);
        return [`$ attack ${id}`, `  try     ${s?.attempt ?? id}`, ...(s?.expect ? [`  expect  ${s.expect}`] : [])];
      }
    }
  };

  const client: EbbClient = {
    kind: "mock",

    async getConfig() {
      return CONFIG;
    },

    async listOrders(q?: ListOrdersQuery) {
      chain.start();
      let rows = [...chain.orders.values()];
      if (q?.status) rows = rows.filter((r) => (q.status === "open" ? r.status === "open" || r.status === "partial" : r.status === q.status));
      if (q?.maker) rows = rows.filter((r) => r.order.maker === lc(q.maker!));
      return rows.map((r) => ({ ...r }));
    },

    subscribe(onEvent) {
      chain.listeners.add(onEvent);
      chain.start();
      // Replay recent history so the feeds aren't empty on load.
      queueMicrotask(() => {
        for (const f of [...chain.recentFills].reverse()) onEvent({ type: "fill", data: f });
        for (const l of chain.recentLogs) onEvent({ type: "solver", data: l });
        onEvent({ type: "window", data: { ...chain.window } });
        onEvent({ type: "market", data: { price: chain.price, block: chain.block, ts: Date.now() } });
      });
      return () => {
        chain.listeners.delete(onEvent);
      };
    },

    async balances(owner): Promise<Balances> {
      const w = chain.walletOf(owner);
      return {
        owner: lc(owner),
        epoch: w.epoch,
        withdrawNonce: w.withdrawNonce,
        tokens: {
          qUSD: { wallet: w.wallet.qUSD, internal: w.internal.qUSD, allowance: w.allowance.qUSD },
          qETH: { wallet: w.wallet.qETH, internal: w.internal.qETH, allowance: w.allowance.qETH },
        },
      };
    },

    async keyStatus(addr) {
      await sleep(250);
      return keyFor(addr);
    },

    async prepareOrder(maker, d: OrderDraft): Promise<PreparedOrder> {
      const start = nowS();
      const endTime = start + d.decaySeconds;
      const order: Order = {
        maker: lc(maker),
        sellToken: ADDR[d.sell],
        buyToken: ADDR[d.buy],
        recipient: d.recipient ? lc(d.recipient) : ZERO_ADDRESS,
        sellAmount: d.sellAmount,
        startBuyAmount: d.startBuyAmount,
        endBuyAmount: d.endBuyAmount,
        startTime: start,
        endTime,
        deadline: endTime + d.deadlineExtensionSeconds,
        exclusiveFiller: d.exclusiveFiller ? lc(d.exclusiveFiller) : ZERO_ADDRESS,
        exclusivityEnd: d.exclusiveFiller ? start + (d.exclusivitySeconds ?? 0) : 0,
        epoch: chain.walletOf(maker).epoch,
        partiallyFillable: d.partiallyFillable,
        salt: newSalt(),
      };
      const orderHash = hashOrder(order);
      return { order, orderHash, data: orderText(CTX, orderHash), prefix: signedPrefix(CONFIG.cosmosChainId) };
    },

    async signAndPostOrder(_maker, p) {
      await sleep(1100); // QoreX approval + ML-DSA-87 sign
      const sig = fakeMlDsaSig();
      // Restamp so the auction starts when it reaches the book.
      const row = chain.addOrder(p.order, sig);
      chain.log("info", `new order ${shortHex(row.orderHash)} · ML-DSA-87 verified by relay`, "relay");
      return { orderHash: row.orderHash, signature: sig, data: p.data };
    },

    async deposit(owner, token, amount, onStep) {
      const w = chain.walletOf(owner);
      if (w.wallet[token] < amount) throw new Error(`Wallet holds only ${fmtAmount(w.wallet[token], DEC[token], 2)} ${token}`);
      if (w.allowance[token] < amount) {
        await sleep(900);
        w.allowance[token] = amount;
        onStep?.("approve", randomHash());
      }
      await sleep(1100);
      w.allowance[token] -= amount;
      w.wallet[token] -= amount;
      w.internal[token] += amount;
      const txHash = randomHash();
      onStep?.("deposit", txHash);
      return { data: "", txHash };
    },

    async mint(owner, token, amount) {
      await sleep(800);
      chain.walletOf(owner).wallet[token] += amount;
      return { data: "", txHash: randomHash() };
    },

    async cancel(maker, orderHashes, confirm) {
      const data = cancelText(CTX, maker, orderHashes);
      await confirmOrThrow(confirm, data, `Cancel ${orderHashes.length} order${orderHashes.length === 1 ? "" : "s"}`);
      await sleep(1000);
      const txHash = randomHash();
      for (const h of orderHashes) {
        const r = chain.orders.get(h);
        if (r && (r.status === "open" || r.status === "partial")) {
          r.status = "cancelled";
          chain.emit({ type: "order", data: { ...r } });
        }
      }
      chain.emit({ type: "cancel", data: { maker: lc(maker), orderHashes, txHash } });
      chain.log("info", `cancel ×${orderHashes.length} relayed for ${shortHex(maker)} · 1 ML-DSA signature`, "relay", txHash);
      return { data, txHash };
    },

    async bumpEpoch(maker, confirm) {
      const w = chain.walletOf(maker);
      const next = w.epoch + 1;
      const data = epochText(CTX, maker, next);
      await confirmOrThrow(confirm, data, "Cancel all orders");
      await sleep(1000);
      w.epoch = next;
      const txHash = randomHash();
      for (const r of chain.orders.values()) {
        if (r.order.maker === lc(maker) && (r.status === "open" || r.status === "partial")) {
          r.status = "cancelled";
          chain.emit({ type: "order", data: { ...r } });
        }
      }
      chain.emit({ type: "epoch", data: { maker: lc(maker), epoch: next, txHash } });
      chain.log("warn", `epoch bumped to ${next} for ${shortHex(maker)} · all older orders dead`, "relay", txHash);
      return { data, txHash, epoch: next };
    },

    async withdraw(maker, token, amount, to, confirm) {
      const w = chain.walletOf(maker);
      if (w.internal[token] < amount) throw new Error(`Vault holds only ${fmtAmount(w.internal[token], DEC[token], 2)} ${token}`);
      const deadline = BigInt(nowS() + 900);
      const data = withdrawText(CTX, { maker, token: ADDR[token], amount, to, nonce: w.withdrawNonce, deadline });
      await confirmOrThrow(confirm, data, `Withdraw ${token}`);
      await sleep(1100);
      w.internal[token] -= amount;
      if (lc(to) === lc(maker)) w.wallet[token] += amount;
      const nonce = w.withdrawNonce;
      w.withdrawNonce += 1n;
      const txHash = randomHash();
      chain.emit({ type: "withdraw", data: { maker: lc(maker), token: ADDR[token], to: lc(to), amount, nonce, txHash } });
      return { data, txHash };
    },

    async attackPlan(): Promise<AttackPlan> {
      return { source: "mock", network: "mock (in-browser simulation)", settlement: SETTLEMENT, attacker: ATTACKER, victim: DEMO_MAKER, scenarios: MOCK_SCENARIOS };
    },

    async runAttack(scenarioId) {
      const scenario = MOCK_SCENARIOS.find((s) => s.id === scenarioId);
      if (!scenario) throw new Error(`Unknown scenario ${scenarioId}`);
      const id = scenario.id;

      const victim =
        [...chain.orders.values()].find((r) => r.status === (id === "replayFilled" ? "filled" : "open")) ??
        [...chain.orders.values()][0];
      const trace = attackTrace(id, victim);
      await sleep(id === "honestFill" ? 1500 : rand(650, 1100));
      // Like the recorded run: every attack is a mined, reverted tx, except the window attempt, which the chain
      // refuses at admission (no tx at all). Mock hashes are random and never linked.
      const admission = !!scenario.admission;
      const result: AttackResult = {
        scenario: id,
        outcome: id === "honestFill" ? "succeeded" : "refused",
        ...(scenario.expect ? { error: scenario.expect } : {}),
        kind: "tx",
        hash: admission ? null : randomHash(),
        onChain: false,
        trace,
        ...(admission ? {} : { gasUsed: id === "honestFill" ? 323_917 : Math.round(rand(29_000, 128_000)) }),
        tokensMoved: 0n,
      };
      if (id === "honestFill") {
        chain.log("fill", `honest fill settled on the curve · pqcVerify ok`, "solver-a", result.hash ?? undefined);
      } else {
        chain.log("error", `refused ${scenario.expect} · ${scenario.title.toLowerCase()}`, "attacker", result.hash ?? undefined);
      }
      return result;
    },
  };
  return client;
}
