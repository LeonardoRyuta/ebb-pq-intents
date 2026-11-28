import { newOrder, orderToJSON } from "@ebb/sdk";
import { describe, expect, it } from "vitest";
import { describeDetails, rowFromRaw } from "./relayClient";

const order = newOrder({
  maker: "0x00000000000000000000000000000000000000aa",
  sellToken: "0x00000000000000000000000000000000000000b1",
  buyToken: "0x00000000000000000000000000000000000000b2",
  sellAmount: 100n,
  startBuyAmount: 200n,
  endBuyAmount: 150n,
  startTime: 1_800_000_000,
  endTime: 1_800_000_100,
  partiallyFillable: true,
});

describe("relay wire parsing", () => {
  it("maps an open order with fills to partial", () => {
    const base = { orderHash: `0x${"11".repeat(32)}` as const, order: orderToJSON(order), signature: "0x" as const, createdAt: 1, updatedAt: 2 };
    expect(rowFromRaw({ ...base, status: "open", filledSell: "0" }).status).toBe("open");
    expect(rowFromRaw({ ...base, status: "open", filledSell: "40" })).toMatchObject({ status: "partial", filledSell: 40n });
    expect(rowFromRaw({ ...base, status: "filled", filledSell: "100" }).status).toBe("filled");
  });

  it("rejects malformed orders (strict SDK parse)", () => {
    const bad = { orderHash: `0x${"11".repeat(32)}` as const, order: { ...orderToJSON(order), extra: 1 }, signature: "0x" as const, createdAt: 1, status: "open" as const, filledSell: "0" };
    expect(() => rowFromRaw(bad)).toThrow();
  });

  it("summarises solver log details", () => {
    expect(describeDetails("quote", `0x${"ab".repeat(32)}`, { decision: "wait", profitBps: -12 })).toBe("0xabababab… · wait · -12 bps");
    expect(describeDetails("window", undefined, { message: "window opened" })).toBe("window opened");
    expect(describeDetails("skip", undefined, null)).toBe("skip");
  });
});
