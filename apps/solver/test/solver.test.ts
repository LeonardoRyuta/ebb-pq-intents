import {
  type Address,
  EBB_SETTLEMENT_ABI,
  type Hex,
  hashOrder,
  ML_DSA_87_SIGNATURE_LENGTH,
  newOrder,
  type Order,
  type OrderState,
  ZERO_ADDRESS,
} from "@ebb/sdk";
import type { SendResult, TxRequest, WindowedSender } from "@ebb/sdk/node";
import { decodeFunctionData, keccak256 } from "viem";
import { describe, expect, it } from "vitest";
import {
  batchBodyBytes,
  type Candidate,
  DEFAULT_BATCH_LIMITS,
  fillCalldataBytes,
  planBatches,
} from "../src/batch.js";
import { formatUnitsGrouped, windowHeartbeatDetails } from "../src/heartbeat.js";
import type { Head, Market } from "../src/market.js";
import type { BookOrder, SolverLogEntry } from "../src/relay.js";
import { parseBook } from "../src/relay.js";
import { defaultConfig, Solver } from "../src/solver.js";

const ME: Address = "0x4000000000000000000000000000000000000004";
const RIVAL: Address = "0x5000000000000000000000000000000000000005";
const MAKER: Address = "0x1000000000000000000000000000000000000001";
const QETH: Address = "0x2000000000000000000000000000000000000002";
const QUSD: Address = "0x3000000000000000000000000000000000000003";
const SETTLEMENT: Address = "0xebb0000000000000000000000000000000000001";
const AMM: Address = "0xa000000000000000000000000000000000000000";
const T0 = 1_800_000_000;
const E18 = 10n ** 18n;
const SIG = `0x${"ab".repeat(ML_DSA_87_SIGNATURE_LENGTH)}` as Hex;
const KEY_HASH = keccak256("0x1234");

function order(over: Partial<Order> = {}): Order {
  return {
    ...newOrder({
      maker: MAKER,
      sellToken: QETH,
      buyToken: QUSD,
      sellAmount: E18,
      startBuyAmount: 3_300_000_000n,
      endBuyAmount: 3_000_000_000n,
      startTime: T0,
      endTime: T0 + 100,
      deadline: T0 + 1000,
      partiallyFillable: true,
    }),
    ...over,
  };
}

const book = (o: Order, filledSell = 0n): BookOrder => ({
  orderHash: hashOrder(o),
  order: o,
  signature: SIG,
  filledSell,
});

class FakeMarket implements Market {
  headTs = T0 + 200; // at reserve: owe 3000 qUSD per qETH
  states = new Map<Hex, OrderState>();
  cancelled = new Set<Hex>();
  ammRate = 3_200n; // qUSD per qETH
  balance = 100_000_000_000n;
  async head(): Promise<Head> {
    return { number: 1000n, timestamp: this.headTs };
  }
  async orderState(h: Hex): Promise<OrderState> {
    return this.states.get(h) ?? { filledSell: 0n, approvedKeyHash: `0x${"00".repeat(32)}` };
  }
  async isCancelled(_m: Address, h: Hex) {
    return this.cancelled.has(h);
  }
  async keyHash() {
    return KEY_HASH;
  }
  async tokenBalance() {
    return this.balance;
  }
  /** maker internal balances; default: plenty */
  makerBalances = new Map<string, bigint>();
  async makerBalance(maker: Address, token: Address) {
    return this.makerBalances.get(`${maker}:${token}`) ?? 100n * E18;
  }
  async allowance() {
    return 2n ** 255n;
  }
  async ammOut(tokenIn: Address, amountIn: bigint) {
    // qETH → qUSD at ammRate; qUSD → qETH (gas conversion) at the inverse
    return tokenIn === QETH
      ? (amountIn * this.ammRate * 10n ** 6n) / E18
      : (amountIn * E18) / (this.ammRate * 10n ** 6n);
  }
  async gasPrice() {
    return 112_500_000_000n;
  }
}

class FakeSender {
  sent: TxRequest[] = [];
  next: (req: TxRequest) => SendResult = () => ({
    ok: true,
    hash: `0x${"11".repeat(32)}`,
    gas: 500_000n,
    fees: { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n },
    receipt: Promise.resolve({ status: "success", blockNumber: 1001n, gasUsed: 1n }),
  });
  failEstimateFor = new Set<Hex>();
  async send(req: TxRequest): Promise<SendResult> {
    this.sent.push(req);
    return this.next(req);
  }
  async gasFor(req: { data: Hex }): Promise<bigint> {
    const d = decodeFunctionData({ abi: EBB_SETTLEMENT_ABI, data: req.data });
    const o = (d.args as unknown as [Order])[0];
    if (this.failEstimateFor.has(hashOrder(o))) throw new Error("execution reverted");
    return 300_000n;
  }
  async drain() {}
}

function setup(
  opts: { minProfitBps?: number; rebalance?: boolean; me?: Address; clock?: { t: number } } = {},
) {
  const market = new FakeMarket();
  const sender = new FakeSender();
  const logs: SolverLogEntry[] = [];
  let orders: BookOrder[] = [];
  const solver = new Solver(
    defaultConfig({
      name: "solver1",
      address: opts.me ?? ME,
      settlement: SETTLEMENT,
      amm: AMM,
      tokens: { qUSD: QUSD, qETH: QETH },
      minProfitBps: opts.minProfitBps ?? 20,
      rebalance: opts.rebalance ?? false,
    }),
    {
      market,
      book: async () => ({ orders, rejected: 0 }),
      sender: sender as unknown as WindowedSender,
      log: (e) => logs.push(e),
      now: () => opts.clock?.t ?? 0,
    },
  );
  return { market, sender, logs, solver, setOrders: (o: BookOrder[]) => (orders = o) };
}

const decode = (req: TxRequest) => decodeFunctionData({ abi: EBB_SETTLEMENT_ABI, data: req.data });

describe("solver tick", () => {
  it("fills a profitable order with a single fill() and logs quote + fill", async () => {
    const { solver, sender, logs, setOrders } = setup();
    setOrders([book(order())]);
    const r = await solver.tick();
    expect(r).toMatchObject({ profitable: 1, batches: 1, sent: 1 });
    expect(sender.sent).toHaveLength(1);
    const d = decode(sender.sent[0] as TxRequest);
    expect(d.functionName).toBe("fill");
    expect((d.args as unknown as unknown[])[2]).toBe(E18);
    expect(logs.map((l) => l.kind)).toEqual(expect.arrayContaining(["quote", "fill"]));
  });

  it("does not fill below the threshold (two solvers with different appetites)", async () => {
    const greedy = setup({ minProfitBps: 1000 });
    greedy.setOrders([book(order())]);
    expect((await greedy.solver.tick())?.profitable).toBe(0);
    expect(greedy.sender.sent).toHaveLength(0);
    const eager = setup({ minProfitBps: 20 });
    eager.setOrders([book(order())]);
    expect((await eager.solver.tick())?.profitable).toBe(1);
  });

  it("batches several profitable orders into one fillBatch", async () => {
    const { solver, sender, setOrders } = setup();
    setOrders([book(order()), book(order()), book(order())]);
    const r = await solver.tick();
    expect(r).toMatchObject({ profitable: 3, batches: 1, sent: 3 });
    const d = decode(sender.sent[0] as TxRequest);
    expect(d.functionName).toBe("fillBatch");
    expect((d.args as unknown as [unknown[]])[0]).toHaveLength(3);
  });

  it("sends an empty signature when the order's approval is cached for the maker's current key", async () => {
    const { solver, sender, market, setOrders } = setup();
    const o = order();
    market.states.set(hashOrder(o), { filledSell: E18 / 2n, approvedKeyHash: KEY_HASH });
    const stale = order();
    market.states.set(hashOrder(stale), { filledSell: E18 / 2n, approvedKeyHash: keccak256("0xdead") });
    setOrders([book(o, E18 / 2n), book(stale, E18 / 2n)]);
    await solver.tick();
    const fills = (
      decode(sender.sent[0] as TxRequest).args as unknown as [{ order: Order; sig: Hex; sellFill: bigint }[]]
    )[0];
    const byHash = new Map(fills.map((f) => [hashOrder(f.order), f]));
    expect(byHash.get(hashOrder(o))).toMatchObject({ sig: "0x", sellFill: E18 / 2n });
    expect(byHash.get(hashOrder(stale))?.sig).toBe(SIG); // key rotated: must re-send the signature
  });

  it("respects exclusivity for others and uses its own", async () => {
    const theirs = order({ exclusiveFiller: RIVAL, exclusivityEnd: T0 + 500 });
    const ours = order({ exclusiveFiller: ME, exclusivityEnd: T0 + 500 });
    const { solver, sender, setOrders } = setup();
    setOrders([book(theirs), book(ours)]);
    const r = await solver.tick();
    expect(r?.skipped.exclusive).toBe(1);
    expect(sender.sent).toHaveLength(1);
    expect(hashOrder((decode(sender.sent[0] as TxRequest).args as unknown as [Order])[0])).toBe(
      hashOrder(ours),
    );
  });

  it("limits fills to inventory; partial orders take what is affordable", async () => {
    const { solver, sender, market, setOrders } = setup();
    market.balance = 4_500_000_000n; // 4500 qUSD: one full 3000 fill + half of another
    const a = order({ partiallyFillable: false });
    const b = order();
    setOrders([book(a), book(b)]);
    await solver.tick();
    const fills = (
      decode(sender.sent[0] as TxRequest).args as unknown as [{ order: Order; sellFill: bigint }[]]
    )[0];
    const total = fills.reduce((s, f) => s + (f.sellFill * 3_000_000_000n) / E18, 0n);
    expect(total).toBeLessThanOrEqual(4_500_000_000n);
    expect(fills).toHaveLength(2);
  });

  it("skips cancelled orders (per maker) and orders in unknown tokens", async () => {
    const { solver, sender, market, setOrders } = setup();
    const c = order();
    market.cancelled.add(hashOrder(c));
    const weird = order({ buyToken: "0x7000000000000000000000000000000000000007" });
    setOrders([book(c), book(weird)]);
    const r = await solver.tick();
    expect(r?.skipped).toMatchObject({ cancelled: 1, "unknown-token": 1 });
    expect(sender.sent).toHaveLength(0);
  });

  it("a lost race (Overfill) is logged as a skip and the order is parked for N blocks", async () => {
    const { solver, sender, logs, setOrders } = setup();
    sender.next = () => ({
      ok: false,
      kind: "revert",
      stage: "estimate",
      reason: "Overfill",
      message: "reverted",
    });
    const o = order();
    setOrders([book(o)]);
    await solver.tick();
    expect(logs.some((l) => l.kind === "skip" && l.details?.reason === "lost-race")).toBe(true);
    expect(logs.some((l) => l.kind === "error")).toBe(false);
    expect(solver.isBad(hashOrder(o))).toBe(true);
    sender.sent = [];
    const r = await solver.tick();
    expect(r?.skipped.bad).toBe(1);
    expect(sender.sent).toHaveLength(0);
  });

  it("splits a batch that would revert, drops the culprit and resends the rest", async () => {
    const { solver, sender, setOrders } = setup();
    const good1 = order();
    const bad = order();
    const good2 = order();
    sender.failEstimateFor.add(hashOrder(bad));
    let first = true;
    sender.next = (req) => {
      if (first) {
        first = false;
        return { ok: false, kind: "revert", stage: "estimate", message: "reverted" };
      }
      return {
        ok: true,
        hash: `0x${"22".repeat(32)}`,
        gas: 1n,
        fees: { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n },
        receipt: Promise.resolve({ status: "success", blockNumber: 1n, gasUsed: 1n }),
        ...(req ? {} : {}),
      };
    };
    setOrders([book(good1), book(bad), book(good2)]);
    await solver.tick();
    expect(sender.sent).toHaveLength(2);
    const resent = (decode(sender.sent[1] as TxRequest).args as unknown as [{ order: Order }[]])[0];
    expect(resent.map((f) => hashOrder(f.order)).sort()).toEqual([hashOrder(good1), hashOrder(good2)].sort());
    expect(solver.isBad(hashOrder(bad))).toBe(true);
  });

  it("rebalances the proceeds on the AMM after a confirmed fill", async () => {
    const { solver, sender, setOrders } = setup({ rebalance: true });
    setOrders([book(order())]);
    await solver.tick();
    await new Promise((r) => setTimeout(r, 10));
    expect(sender.sent.map((s) => s.to)).toEqual([SETTLEMENT, AMM]);
    expect(sender.sent[1]?.label).toBe("rebalance swap");
  });
});

describe("maker funding", () => {
  it("skips an unfunded fill-or-kill order with a skip/unfunded log", async () => {
    const { solver, sender, market, logs, setOrders } = setup();
    const o = order({ partiallyFillable: false });
    market.makerBalances.set(`${MAKER}:${QETH}`, E18 - 1n);
    setOrders([book(o)]);
    const r = await solver.tick();
    expect(r?.skipped.unfunded).toBe(1);
    expect(sender.sent).toHaveLength(0);
    expect(logs.some((l) => l.kind === "skip" && l.details?.reason === "unfunded")).toBe(true);
  });

  it("caps a partial fill at the maker's balance, and shares that balance across the maker's orders", async () => {
    const { solver, sender, market, logs, setOrders } = setup();
    market.makerBalances.set(`${MAKER}:${QETH}`, (E18 * 3n) / 2n); // 1.5 qETH for two 1-qETH orders
    const a = order();
    const b = order();
    setOrders([book(a), book(b)]);
    await solver.tick();
    const fills = (
      decode(sender.sent[0] as TxRequest).args as unknown as [{ order: Order; sellFill: bigint }[]]
    )[0];
    expect(fills.map((f) => f.sellFill).sort()).toEqual([E18 / 2n, E18].sort());
    expect(fills.reduce((s, f) => s + f.sellFill, 0n)).toBe((E18 * 3n) / 2n);

    // nothing left for a third order of the same maker+token
    market.makerBalances.set(`${MAKER}:${QETH}`, 0n);
    sender.sent = [];
    const c = order();
    setOrders([book(c)]);
    const r = await solver.tick();
    expect(r?.skipped.unfunded).toBe(1);
    expect(sender.sent).toHaveLength(0);
    expect(logs.some((l) => l.orderHash === hashOrder(c) && l.details?.reason === "unfunded")).toBe(true);
  });
});

describe("status lines for the UI", () => {
  it("emits an idle line at most every 30 s while nothing is profitable, with the AMM price", async () => {
    const clock = { t: 1_000_000 };
    const { solver, logs, market, setOrders } = setup({ clock });
    market.ammRate = 3_177n;
    setOrders([]);
    await solver.tick();
    await solver.tick();
    const idle = logs.filter((l) => l.kind === "idle");
    expect(idle).toHaveLength(1);
    expect(idle[0]?.details?.message).toBe("watching 0 open orders · AMM 3,177.00");
    clock.t += 30_000;
    setOrders([book(order({ startBuyAmount: 9_000_000_000n, endBuyAmount: 9_000_000_000n }))]); // unprofitable
    await solver.tick();
    const all = logs.filter((l) => l.kind === "idle");
    expect(all).toHaveLength(2);
    expect(all[1]?.details).toMatchObject({ openOrders: 1, message: "watching 1 open order · AMM 3,177.00" });
  });

  it("formats window heartbeats and grouped amounts", () => {
    expect(formatUnitsGrouped(3_177_701_234n, 6, 2)).toBe("3,177.70");
    expect(formatUnitsGrouped(5n, 6, 2)).toBe("0.00");
    expect(formatUnitsGrouped(1_234_567_890_000n, 6, 0)).toBe("1,234,567");
    const d = windowHeartbeatDetails({
      found: true,
      live: true,
      openedHeight: 10n,
      expiryHeight: 3610n,
      maxTxs: 200n,
      usedTxs: 3n,
      maxValue: 45_000_000n,
      usedValue: 202_500n,
      remainingBlocks: 3412n,
      remainingTxs: 197n,
      remainingValue: 44_797_500n,
      nativeOnly: false,
      allowedTargets: [SETTLEMENT, AMM],
    });
    expect(d).toMatchObject({
      event: "heartbeat",
      live: true,
      remainingBlocks: "3412",
      remainingTxs: "197",
      remainingValueUqor: "44797500",
      message: "window live · 3412 blocks · 197 txs · 44.79 QOR left",
    });
  });
});

describe("batching decision", () => {
  const cand = (bps: number, sig: Hex = SIG, gas = 320_000n): Candidate => {
    const o = order({ salt: BigInt(bps) + 1n });
    return {
      orderHash: hashOrder(o),
      fill: { order: o, sig, sellFill: E18 },
      profit: BigInt(bps),
      profitBps: bps,
      gas,
    };
  };

  it("one batch for up to 10, sorted by profit", () => {
    const batches = planBatches([cand(5), cand(50), cand(20)]);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.map((c) => c.profitBps)).toEqual([50, 20, 5]);
  });

  it("splits at 10 fills per tx", () => {
    const batches = planBatches(Array.from({ length: 23 }, (_, i) => cand(i)));
    expect(batches.map((b) => b.length)).toEqual([10, 10, 3]);
  });

  it("respects the 128 KB body limit: signed fills are big, cached (empty-sig) fills are small", () => {
    expect(fillCalldataBytes(4627)).toBe(5248);
    expect(batchBodyBytes(Array(10).fill(4627))).toBeLessThanOrEqual(DEFAULT_BATCH_LIMITS.maxBodyBytes);
    expect(batchBodyBytes(Array(11).fill(4627))).toBeGreaterThan(DEFAULT_BATCH_LIMITS.maxBodyBytes);
    const tight = { ...DEFAULT_BATCH_LIMITS, maxPerTx: 50, maxBodyBytes: 40_000 };
    expect(
      planBatches(
        Array.from({ length: 8 }, (_, i) => cand(i)),
        tight,
      ).map((b) => b.length),
    ).toEqual([3, 3, 2]);
    const cached = Array.from({ length: 30 }, (_, i) => cand(i, "0x", 120_000n));
    expect(planBatches(cached, tight).map((b) => b.length)).toEqual([30]);
  });

  it("respects the gas cap", () => {
    const limits = { ...DEFAULT_BATCH_LIMITS, maxGasPerTx: 1_000_000n };
    expect(planBatches([cand(1), cand(2), cand(3), cand(4)], limits).map((b) => b.length)).toEqual([3, 1]); // 40k + 3 × 320k = 1.0M
  });
});

describe("relay book parsing", () => {
  it("drops rows whose hash does not match the order (never trust the relay)", () => {
    const o = order();
    const good = {
      orderHash: hashOrder(o),
      order: {
        ...o,
        sellAmount: o.sellAmount.toString(),
        startBuyAmount: o.startBuyAmount.toString(),
        endBuyAmount: o.endBuyAmount.toString(),
        salt: o.salt.toString(),
      },
      signature: SIG,
      filledSell: "5",
    };
    const { orders, rejected } = parseBook([
      good,
      { ...good, orderHash: `0x${"00".repeat(32)}` },
      { junk: true },
    ]);
    expect(orders).toHaveLength(1);
    expect(orders[0]?.filledSell).toBe(5n);
    expect(rejected).toBe(2);
    expect(ZERO_ADDRESS).toBe(o.recipient);
  });
});
