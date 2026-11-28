import { describe, expect, it } from "vitest";
import {
  EbbEncodingError,
  MAX_UINT128,
  type Order,
  orderFromJSON,
  orderToJSON,
  ZERO_ADDRESS,
} from "../src/index.js";

const order: Order = {
  maker: "0xAbCd000000000000000000000000000000000001",
  sellToken: "0x2000000000000000000000000000000000000002",
  buyToken: "0x3000000000000000000000000000000000000003",
  recipient: ZERO_ADDRESS,
  sellAmount: MAX_UINT128,
  startBuyAmount: 3200n,
  endBuyAmount: 0n,
  startTime: 0,
  endTime: 2 ** 40 - 1,
  deadline: 2 ** 40 - 1,
  exclusiveFiller: ZERO_ADDRESS,
  exclusivityEnd: 0,
  epoch: 2 ** 32 - 1,
  partiallyFillable: true,
  salt: (1n << 256n) - 1n,
};

describe("OrderJSON", () => {
  it("follows SPEC §5 (decimal strings, numbers, lowercase addresses)", () => {
    const j = orderToJSON(order);
    expect(j.maker).toBe("0xabcd000000000000000000000000000000000001");
    expect(j.sellAmount).toBe("340282366920938463463374607431768211455");
    expect(j.endBuyAmount).toBe("0");
    expect(j.endTime).toBe(1099511627775);
    expect(typeof j.epoch).toBe("number");
    expect(j.salt).toBe(((1n << 256n) - 1n).toString());
  });

  it("round-trips exactly, including through JSON text", () => {
    const back = orderFromJSON(JSON.parse(JSON.stringify(orderToJSON(order))));
    expect(back).toEqual({ ...order, maker: order.maker.toLowerCase() });
  });

  it("parses strictly", () => {
    const j = orderToJSON(order) as unknown as Record<string, unknown>;
    const bad: Record<string, unknown>[] = [
      { ...j, sellAmount: 5 },
      { ...j, sellAmount: "05" },
      { ...j, sellAmount: "-1" },
      { ...j, sellAmount: "1e3" },
      { ...j, sellAmount: (MAX_UINT128 + 1n).toString() },
      { ...j, startTime: "0" },
      { ...j, startTime: 1.5 },
      { ...j, epoch: 2 ** 32 },
      { ...j, maker: "0x123" },
      { ...j, partiallyFillable: "true" },
      { ...j, extra: 1 },
    ];
    for (const b of bad) expect(() => orderFromJSON(b)).toThrow(EbbEncodingError);
    const { salt: _s, ...missing } = j;
    expect(() => orderFromJSON(missing)).toThrow(EbbEncodingError);
    expect(() => orderFromJSON(null)).toThrow(EbbEncodingError);
    expect(() => orderFromJSON([])).toThrow(EbbEncodingError);
  });
});
