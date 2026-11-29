import { type Address, buyOwed, newOrder, type Order, ZERO_ADDRESS } from "@ebb/sdk";
import { describe, expect, it } from "vitest";
import { assessProfit, gasCostInQusd, minusBps, planFill } from "../src/pricing.js";

const ME: Address = "0x4000000000000000000000000000000000000004";
const OTHER: Address = "0x5000000000000000000000000000000000000005";
const T0 = 1_800_000_000;
const E18 = 10n ** 18n;

function order(over: Partial<Order> = {}): Order {
  return {
    ...newOrder({
      maker: "0x1000000000000000000000000000000000000001",
      sellToken: "0x2000000000000000000000000000000000000002", // qETH
      buyToken: "0x3000000000000000000000000000000000000003", // qUSD
      sellAmount: E18,
      startBuyAmount: 3_300_000_000n, // 3300 qUSD
      endBuyAmount: 3_000_000_000n, // 3000 qUSD
      startTime: T0,
      endTime: T0 + 100,
      deadline: T0 + 200,
      partiallyFillable: false,
    }),
    ...over,
  };
}

const base = { filledSell: 0n, solver: ME, inclusionDelaySec: 3, available: 10_000_000_000n };

describe("profitability table", () => {
  // owed is judged at head + 3 s, AMM pays ammOut for the full 1 qETH, gas priced in qUSD
  const rows: {
    name: string;
    head: number;
    ammOut: bigint;
    gas: bigint;
    bps: number;
    owed: bigint;
    profit: bigint;
    fill: boolean;
  }[] = [
    {
      name: "before start: owes 3300, AMM 3200",
      head: T0 - 10,
      ammOut: 3_200_000_000n,
      gas: 0n,
      bps: 0,
      owed: 3_300_000_000n,
      profit: -100_000_000n,
      fill: false,
    },
    {
      name: "mid-decay t=50: owes 3150, AMM 3200, 20 bps",
      head: T0 + 47,
      ammOut: 3_200_000_000n,
      gas: 1_000_000n,
      bps: 20,
      owed: 3_150_000_000n,
      profit: 49_000_000n,
      fill: true,
    },
    {
      name: "mid-decay but margin below 200 bps",
      head: T0 + 47,
      ammOut: 3_200_000_000n,
      gas: 1_000_000n,
      bps: 200,
      owed: 3_150_000_000n,
      profit: 49_000_000n,
      fill: false,
    },
    {
      name: "gas eats the edge",
      head: T0 + 47,
      ammOut: 3_200_000_000n,
      gas: 50_000_000n,
      bps: 0,
      owed: 3_150_000_000n,
      profit: 0n,
      fill: false,
    },
    {
      name: "at reserve, AMM 3100",
      head: T0 + 150,
      ammOut: 3_100_000_000n,
      gas: 2_000_000n,
      bps: 30,
      owed: 3_000_000_000n,
      profit: 98_000_000n,
      fill: true,
    },
    {
      name: "rounding: maker-favourable ceil",
      head: T0 + 0,
      ammOut: 3_291_000_001n,
      gas: 0n,
      bps: 0,
      owed: 3_291_000_000n,
      profit: 1n,
      fill: true,
    },
  ];
  for (const r of rows) {
    it(r.name, () => {
      const p = planFill({ ...base, order: order(), headTimestamp: r.head });
      expect(p.ok).toBe(true);
      if (!p.ok) return;
      expect(p.owedExpected).toBe(r.owed);
      const a = assessProfit({ owed: p.owedExpected, ammOut: r.ammOut, gasCost: r.gas, minProfitBps: r.bps });
      expect(a.profit).toBe(r.profit);
      expect(a.profitable).toBe(r.fill);
    });
  }

  it("profitBps and strictness", () => {
    expect(assessProfit({ owed: 10_000n, ammOut: 10_030n, gasCost: 0n, minProfitBps: 30 })).toEqual({
      profit: 30n,
      profitBps: 30,
      profitable: false, // must be strictly above the threshold
    });
    expect(assessProfit({ owed: 10_000n, ammOut: 10_031n, gasCost: 0n, minProfitBps: 30 }).profitable).toBe(
      true,
    );
  });
});

describe("planFill", () => {
  it("uses the earliest inclusion time for what inventory must cover", () => {
    const p = planFill({ ...base, order: order(), headTimestamp: T0 + 47 });
    if (!p.ok) throw new Error("expected a plan");
    expect(p.tEarliest).toBe(T0 + 48);
    expect(p.tExpected).toBe(T0 + 50);
    expect(p.owedMax).toBe(3_156_000_000n);
    expect(p.owedMax).toBeGreaterThanOrEqual(p.owedExpected);
  });

  it("fill-or-kill needs the whole amount in inventory", () => {
    expect(planFill({ ...base, order: order(), headTimestamp: T0 + 150, available: 2_999_999_999n })).toEqual(
      {
        ok: false,
        reason: "no-inventory",
      },
    );
    expect(planFill({ ...base, order: order(), headTimestamp: T0 + 150, filledSell: E18 })).toEqual({
      ok: false,
      reason: "filled",
    });
  });

  it("partially fillable: takes the max affordable, never owing more than available", () => {
    const o = order({ partiallyFillable: true });
    for (const avail of [1n, 999_999n, 1_000_000_000n, 1_234_567_891n, 2_999_999_999n]) {
      const p = planFill({ ...base, order: o, headTimestamp: T0 + 150, available: avail });
      if (!p.ok) {
        expect(avail).toBeLessThan(3n); // dust: not even 1 wei of sell token is affordable
        continue;
      }
      expect(p.owedMax).toBeLessThanOrEqual(avail);
      // one more wei of sell token would not be affordable
      if (p.sellFill < o.sellAmount) expect(buyOwed(o, p.sellFill + 1n, p.tEarliest)).toBeGreaterThan(avail);
    }
    const rest = planFill({ ...base, order: o, headTimestamp: T0 + 150, filledSell: E18 / 4n });
    if (!rest.ok) throw new Error("expected a plan");
    expect(rest.sellFill).toBe((E18 * 3n) / 4n);
  });

  it("expired orders are skipped", () => {
    expect(planFill({ ...base, order: order(), headTimestamp: T0 + 200 })).toEqual({
      ok: false,
      reason: "expired",
    });
  });
});

describe("maker balance", () => {
  it("fill-or-kill needs the whole remainder funded; partial fills are capped at the balance", () => {
    const head = T0 + 150;
    expect(planFill({ ...base, order: order(), headTimestamp: head, makerBalance: E18 - 1n })).toEqual({
      ok: false,
      reason: "unfunded",
    });
    expect(planFill({ ...base, order: order(), headTimestamp: head, makerBalance: E18 }).ok).toBe(true);
    const partial = order({ partiallyFillable: true });
    expect(planFill({ ...base, order: partial, headTimestamp: head, makerBalance: 0n })).toEqual({
      ok: false,
      reason: "unfunded",
    });
    const capped = planFill({ ...base, order: partial, headTimestamp: head, makerBalance: E18 / 3n });
    expect(capped.ok && capped.sellFill).toBe(E18 / 3n);
    // inventory can still be the tighter bound
    const both = planFill({
      ...base,
      order: partial,
      headTimestamp: head,
      makerBalance: E18 / 2n,
      available: 300_000_000n,
    });
    expect(both.ok && both.sellFill).toBe(E18 / 10n);
  });
});

describe("exclusivity", () => {
  const excl = (filler: Address) => order({ exclusiveFiller: filler, exclusivityEnd: T0 + 30 });

  it("another solver's exclusive window: skip until it has ended at the earliest inclusion time", () => {
    expect(planFill({ ...base, order: excl(OTHER), headTimestamp: T0 + 10 })).toEqual({
      ok: false,
      reason: "exclusive",
    });
    // head = end - 1 → earliest inclusion = end: open to all
    expect(planFill({ ...base, order: excl(OTHER), headTimestamp: T0 + 29 }).ok).toBe(true);
    // head = end - 2 → earliest inclusion = end - 1: still exclusive
    expect(planFill({ ...base, order: excl(OTHER), headTimestamp: T0 + 28 }).ok).toBe(false);
  });

  it("our own exclusive window, and no exclusivity", () => {
    expect(planFill({ ...base, order: excl(ME), headTimestamp: T0 + 10 }).ok).toBe(true);
    expect(planFill({ ...base, order: excl(ZERO_ADDRESS), headTimestamp: T0 + 10 }).ok).toBe(true);
  });
});

describe("helpers", () => {
  it("prices gas in qUSD, rounding up", () => {
    // 300k gas × 112.5 gwei = 0.03375 QOR; at 2 qUSD/QOR = 0.0675 qUSD = 67,500 base units
    expect(gasCostInQusd(300_000n * 112_500_000_000n, 2_000_000n)).toBe(67_500n);
    expect(gasCostInQusd(1n, 1_000_000n)).toBe(1n);
    expect(gasCostInQusd(0n, 1_000_000n)).toBe(0n);
    expect(minusBps(10_000n, 100)).toBe(9_900n);
  });
});
