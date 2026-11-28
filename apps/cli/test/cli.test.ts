import { decayedBuyAmount, hashOrder, ZERO_ADDRESS } from "@ebb/sdk";
import { describe, expect, it } from "vitest";
import { relayUrl } from "../src/context.js";
import { buildOrder, type OrderSpec } from "../src/orderspec.js";
import { parseAmount, parseDuration, parseTokenAmount, splitList, totalForPrice } from "../src/util.js";

describe("parsing", () => {
  it("durations", () => {
    expect(parseDuration("120")).toBe(120);
    expect(parseDuration("120s")).toBe(120);
    expect(parseDuration("5m")).toBe(300);
    expect(parseDuration("2h")).toBe(7200);
    expect(parseDuration("1d")).toBe(86400);
    for (const bad of ["", "-1s", "1.5m", "5x", "m"]) expect(() => parseDuration(bad)).toThrow();
  });

  it("amounts", () => {
    expect(parseAmount("1", 18)).toBe(10n ** 18n);
    expect(parseAmount("0.000001", 6)).toBe(1n);
    expect(parseAmount("3200.5", 6)).toBe(3_200_500_000n);
    for (const bad of ["", "-1", "1e3", "0.0000001", "1,5"]) expect(() => parseAmount(bad, 6)).toThrow();
  });

  it("token:amount", () => {
    expect(parseTokenAmount("qETH:1.5")).toEqual({ token: "qETH", amount: "1.5" });
    expect(() => parseTokenAmount("qETH")).toThrow();
    expect(() => parseTokenAmount(":1")).toThrow();
  });

  it("prices → totals, rounded up", () => {
    expect(totalForPrice("3200", 6, 10n ** 18n, 18)).toBe(3_200_000_000n);
    expect(totalForPrice("3200", 6, 5n * 10n ** 17n, 18)).toBe(1_600_000_000n);
    expect(totalForPrice("2900.123456", 6, 10n ** 18n, 18)).toBe(2_900_123_456n);
    expect(totalForPrice("1", 6, 1n, 18)).toBe(1n); // 1e-12 qUSD rounds up to 1 base unit
    expect(totalForPrice("0.0005", 18, 3200n * 10n ** 6n, 6)).toBe(16n * 10n ** 17n);
  });

  it("lists and relay urls", () => {
    expect(splitList("settlement, qUSD,qETH")).toEqual(["settlement", "qUSD", "qETH"]);
    expect(splitList(undefined)).toEqual([]);
    expect(relayUrl(true)).toBe("http://localhost:8787");
    expect(relayUrl("http://r:1/")).toBe("http://r:1");
    expect(relayUrl(undefined)).toBeUndefined();
  });
});

describe("buildOrder (ebb order options)", () => {
  const base: OrderSpec = {
    maker: "0x1000000000000000000000000000000000000001",
    sell: { address: "0x2000000000000000000000000000000000000002", decimals: 18 },
    buy: { address: "0x3000000000000000000000000000000000000003", decimals: 6 },
    sellAmount: "1",
    startPrice: "3200",
    endPrice: "2900",
    duration: "120s",
    epoch: 3,
    now: 1_800_000_000,
    salt: 9n,
  };

  it("builds the documented example", () => {
    const o = buildOrder(base);
    expect(o.sellAmount).toBe(10n ** 18n);
    expect(o.startBuyAmount).toBe(3_200_000_000n);
    expect(o.endBuyAmount).toBe(2_900_000_000n);
    expect(o.startTime).toBe(1_800_000_000);
    expect(o.endTime).toBe(1_800_000_120);
    expect(o.deadline).toBe(1_800_000_420);
    expect(o.epoch).toBe(3);
    expect(o.partiallyFillable).toBe(false);
    expect(o.exclusiveFiller).toBe(ZERO_ADDRESS);
    expect(decayedBuyAmount(o, 1_800_000_060)).toBe(3_050_000_000n);
    expect(hashOrder(o)).toBe(hashOrder(buildOrder(base)));
  });

  it("supports partial, exclusive, delay and recipient", () => {
    const o = buildOrder({
      ...base,
      partial: true,
      exclusive: "0x4000000000000000000000000000000000000004",
      exclusiveSecs: 15,
      delay: "1m",
      grace: "0",
      recipient: "0x5000000000000000000000000000000000000005",
    });
    expect(o.partiallyFillable).toBe(true);
    expect(o.startTime).toBe(1_800_000_060);
    expect(o.exclusivityEnd).toBe(1_800_000_075);
    expect(o.deadline).toBe(o.endTime);
    expect(o.recipient).toBe("0x5000000000000000000000000000000000000005");
  });

  it("rejects inverted or zero prices", () => {
    expect(() => buildOrder({ ...base, endPrice: "3300" })).toThrow(/Dutch auction/);
    expect(() => buildOrder({ ...base, endPrice: "0" })).toThrow(/zero/);
    expect(() => buildOrder({ ...base, sellAmount: "0" })).toThrow(/positive/);
    expect(() => buildOrder({ ...base, exclusiveSecs: 5 })).toThrow(/--exclusive/);
  });
});
