import { concatHex, keccak256, numberToHex, padHex, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import {
  buyOwed,
  canFill,
  ceilDiv,
  decayedBuyAmount,
  EbbEncodingError,
  fillableAmount,
  hashOrder,
  InvalidOrderError,
  MAX_UINT128,
  newOrder,
  newSalt,
  ORDER_TYPEHASH,
  type Order,
  orderIssues,
  validateOrder,
  ZERO_ADDRESS,
} from "../src/index.js";

const order: Order = {
  maker: "0x1000000000000000000000000000000000000001",
  sellToken: "0x2000000000000000000000000000000000000002",
  buyToken: "0x3000000000000000000000000000000000000003",
  recipient: ZERO_ADDRESS,
  sellAmount: 10n ** 18n,
  startBuyAmount: 3200n,
  endBuyAmount: 2900n,
  startTime: 1000,
  endTime: 1120,
  deadline: 1420,
  exclusiveFiller: ZERO_ADDRESS,
  exclusivityEnd: 0,
  epoch: 0,
  partiallyFillable: false,
  salt: 1n,
};

/** An independent abi.encode: every field as one left-padded 32-byte word. */
function manualHash(o: Order): string {
  const word = (v: bigint | number | boolean | string) =>
    typeof v === "string"
      ? padHex(v as `0x${string}`, { size: 32 })
      : numberToHex(typeof v === "boolean" ? (v ? 1 : 0) : v, { size: 32 });
  return keccak256(
    concatHex([
      ORDER_TYPEHASH,
      word(o.maker),
      word(o.sellToken),
      word(o.buyToken),
      word(o.recipient),
      word(o.sellAmount),
      word(o.startBuyAmount),
      word(o.endBuyAmount),
      word(o.startTime),
      word(o.endTime),
      word(o.deadline),
      word(o.exclusiveFiller),
      word(o.exclusivityEnd),
      word(o.epoch),
      word(o.partiallyFillable),
      word(o.salt),
    ]),
  );
}

describe("ORDER_TYPEHASH", () => {
  it("is keccak256 of the canonical type string", () => {
    expect(ORDER_TYPEHASH).toBe(
      keccak256(
        stringToHex(
          "EbbOrder(address maker,address sellToken,address buyToken,address recipient,uint128 sellAmount,uint128 startBuyAmount,uint128 endBuyAmount,uint40 startTime,uint40 endTime,uint40 deadline,address exclusiveFiller,uint40 exclusivityEnd,uint32 epoch,bool partiallyFillable,uint256 salt)",
        ),
      ),
    );
  });
});

describe("hashOrder", () => {
  it("is deterministic and equals an independent abi.encode", () => {
    expect(hashOrder(order)).toBe(hashOrder({ ...order }));
    expect(hashOrder(order)).toBe(manualHash(order));
    const edge = {
      ...order,
      sellAmount: MAX_UINT128,
      startBuyAmount: MAX_UINT128,
      partiallyFillable: true,
      salt: (1n << 256n) - 1n,
    };
    expect(hashOrder(edge)).toBe(manualHash(edge));
  });

  it("does not depend on address case", () => {
    expect(hashOrder({ ...order, maker: "0xABCDEF0000000000000000000000000000000001" })).toBe(
      hashOrder({ ...order, maker: "0xabcdef0000000000000000000000000000000001" }),
    );
  });

  it("changes when any field changes", () => {
    const h = hashOrder(order);
    const variants: Partial<Order>[] = [
      { maker: "0x1000000000000000000000000000000000000002" },
      { recipient: order.maker },
      { sellAmount: order.sellAmount + 1n },
      { endBuyAmount: 2899n },
      { deadline: 1421 },
      { exclusivityEnd: 1 },
      { epoch: 1 },
      { partiallyFillable: true },
      { salt: 2n },
    ];
    for (const v of variants) expect(hashOrder({ ...order, ...v })).not.toBe(h);
  });

  it("rejects out-of-range fields", () => {
    expect(() => hashOrder({ ...order, sellAmount: MAX_UINT128 + 1n })).toThrow(EbbEncodingError);
    expect(() => hashOrder({ ...order, epoch: 2 ** 32 })).toThrow(EbbEncodingError);
    expect(() => hashOrder({ ...order, startTime: 2 ** 40 })).toThrow(EbbEncodingError);
    expect(() => hashOrder({ ...order, salt: -1n })).toThrow(EbbEncodingError);
    expect(() => hashOrder({ ...order, maker: "0x1234" })).toThrow(EbbEncodingError);
  });
});

describe("validateOrder", () => {
  it("accepts a good order", () => {
    expect(orderIssues(order)).toEqual([]);
    expect(() => validateOrder(order)).not.toThrow();
  });

  it("lists every broken rule", () => {
    const bad = {
      ...order,
      maker: ZERO_ADDRESS,
      buyToken: order.sellToken,
      sellAmount: 0n,
      endBuyAmount: 0n,
    };
    expect(orderIssues(bad)).toHaveLength(4);
    expect(() => validateOrder(bad)).toThrow(InvalidOrderError);
    expect(orderIssues({ ...order, endBuyAmount: 3201n })).toEqual(["endBuyAmount exceeds startBuyAmount"]);
    expect(orderIssues({ ...order, startTime: 1121 })).toEqual(["startTime is after endTime"]);
    expect(orderIssues({ ...order, deadline: 1119 })).toEqual(["endTime is after deadline"]);
    expect(orderIssues({ ...order, startTime: 5, endTime: 5, deadline: 5 })).toEqual([]);
  });
});

describe("decayedBuyAmount", () => {
  // start 3200, end 2900, over [1000, 1120]: drop = floor(300 * dt / 120)
  const table: [number, bigint][] = [
    [0, 3200n],
    [999, 3200n],
    [1000, 3200n],
    [1001, 3198n], // 300/120 = 2.5 → 2
    [1002, 3195n], // 5
    [1059, 3053n], // 147.5 → 147
    [1060, 3050n],
    [1119, 2903n], // 297.5 → 297
    [1120, 2900n],
    [1121, 2900n],
    [99999, 2900n],
  ];
  it.each(table)("t=%i → %s", (t, expected) => {
    expect(decayedBuyAmount(order, t)).toBe(expected);
    expect(decayedBuyAmount(order, BigInt(t))).toBe(expected);
  });

  it("handles startTime == endTime (end branch first)", () => {
    const flat = { ...order, startTime: 1000, endTime: 1000 };
    expect(decayedBuyAmount(flat, 999)).toBe(3200n);
    expect(decayedBuyAmount(flat, 1000)).toBe(2900n);
    expect(decayedBuyAmount(flat, 1001)).toBe(2900n);
  });

  it("is monotonically non-increasing", () => {
    let prev = decayedBuyAmount(order, 990);
    for (let t = 991; t < 1130; t++) {
      const cur = decayedBuyAmount(order, t);
      expect(cur <= prev).toBe(true);
      prev = cur;
    }
  });
});

describe("buyOwed", () => {
  const small = {
    ...order,
    sellAmount: 3n,
    startBuyAmount: 10n,
    endBuyAmount: 7n,
    startTime: 0,
    endTime: 7,
    deadline: 7,
  };
  it("rounds up in the maker's favour", () => {
    // t=0: decayed 10. sellFill 1 → ceil(10/3)=4; 2 → ceil(20/3)=7; 3 → 10
    expect(buyOwed(small, 1n, 0)).toBe(4n);
    expect(buyOwed(small, 2n, 0)).toBe(7n);
    expect(buyOwed(small, 3n, 0)).toBe(10n);
    // t=1: drop floor(3*1/7)=0 → 10; t=3: floor(9/7)=1 → 9; sellFill 1 → ceil(9/3)=3; 2 → 6
    expect(decayedBuyAmount(small, 1)).toBe(10n);
    expect(decayedBuyAmount(small, 3)).toBe(9n);
    expect(buyOwed(small, 1n, 3)).toBe(3n);
    expect(buyOwed(small, 2n, 3)).toBe(6n);
    // t=5: floor(15/7)=2 → 8; sellFill 1 → ceil(8/3)=3; 2 → ceil(16/3)=6
    expect(buyOwed(small, 1n, 5)).toBe(3n);
    expect(buyOwed(small, 2n, 5)).toBe(6n);
    // after end: 7; 1 → ceil(7/3)=3
    expect(buyOwed(small, 1n, 100)).toBe(3n);
  });

  it("is exact for a full fill and never below the proportional amount", () => {
    expect(buyOwed(order, order.sellAmount, 1060)).toBe(3050n);
    for (const f of [1n, 7n, 10n ** 17n, 333333333333333333n]) {
      const owed = buyOwed(order, f, 1060);
      expect(owed * order.sellAmount >= f * 3050n).toBe(true);
      expect((owed - 1n) * order.sellAmount < f * 3050n).toBe(true);
    }
  });

  it("rejects fills outside (0, sellAmount]", () => {
    expect(() => buyOwed(order, 0n, 1000)).toThrow(RangeError);
    expect(() => buyOwed(order, order.sellAmount + 1n, 1000)).toThrow(RangeError);
  });

  it("ceilDiv", () => {
    expect(ceilDiv(0n, 5n)).toBe(0n);
    expect(ceilDiv(1n, 5n)).toBe(1n);
    expect(ceilDiv(5n, 5n)).toBe(1n);
    expect(ceilDiv(6n, 5n)).toBe(2n);
    expect(() => ceilDiv(1n, 0n)).toThrow(RangeError);
  });
});

describe("fill rules", () => {
  it("fillableAmount", () => {
    expect(fillableAmount(order, 0n)).toBe(order.sellAmount);
    expect(fillableAmount(order, 1n)).toBe(0n);
    const p = { ...order, partiallyFillable: true };
    expect(fillableAmount(p, 10n ** 17n)).toBe(9n * 10n ** 17n);
  });

  it("canFill honours exclusivity", () => {
    const solver = "0x4000000000000000000000000000000000000004";
    const other = "0x5000000000000000000000000000000000000005";
    const ex = { ...order, exclusiveFiller: solver, exclusivityEnd: 1030 } as Order;
    expect(canFill(ex, other, 1029)).toBe(false);
    expect(canFill(ex, solver, 1029)).toBe(true);
    expect(canFill(ex, other, 1030)).toBe(true);
    expect(canFill(order, other, 0)).toBe(true);
  });
});

describe("newSalt / newOrder", () => {
  it("salts are 256-bit and distinct", () => {
    const a = newSalt();
    const b = newSalt();
    expect(a).not.toBe(b);
    expect(a < 1n << 256n && a >= 0n).toBe(true);
  });

  it("newOrder fills defaults and validates", () => {
    const o = newOrder({
      maker: "0xAA00000000000000000000000000000000000001",
      sellToken: order.sellToken,
      buyToken: order.buyToken,
      sellAmount: 1n,
      startBuyAmount: 2n,
      endBuyAmount: 1n,
      startTime: 10,
      endTime: 20,
    });
    expect(o.maker).toBe("0xaa00000000000000000000000000000000000001");
    expect(o.deadline).toBe(20);
    expect(o.recipient).toBe(ZERO_ADDRESS);
    expect(o.partiallyFillable).toBe(false);
    expect(() => newOrder({ ...o, endBuyAmount: 3n })).toThrow(InvalidOrderError);
  });
});
