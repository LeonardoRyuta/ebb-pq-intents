// SPDX-License-Identifier: MIT
/**
 * Order hashing, validation and Dutch-auction maths (docs/SPEC.md §1). All arithmetic is `bigint`.
 */
import { encodeAbiParameters, keccak256, stringToBytes } from "viem";
import { type Address, type Hex, normalizeOrder, type Order, ZERO_ADDRESS } from "./types.js";

export const ORDER_TYPE_STRING =
  "EbbOrder(address maker,address sellToken,address buyToken,address recipient,uint128 sellAmount," +
  "uint128 startBuyAmount,uint128 endBuyAmount,uint40 startTime,uint40 endTime,uint40 deadline," +
  "address exclusiveFiller,uint40 exclusivityEnd,uint32 epoch,bool partiallyFillable,uint256 salt)";

export const ORDER_TYPEHASH: Hex = keccak256(stringToBytes(ORDER_TYPE_STRING));

/** ABI parameter list of the `Order` tuple's components, in struct order. */
export const ORDER_COMPONENTS = [
  { name: "maker", type: "address" },
  { name: "sellToken", type: "address" },
  { name: "buyToken", type: "address" },
  { name: "recipient", type: "address" },
  { name: "sellAmount", type: "uint128" },
  { name: "startBuyAmount", type: "uint128" },
  { name: "endBuyAmount", type: "uint128" },
  { name: "startTime", type: "uint40" },
  { name: "endTime", type: "uint40" },
  { name: "deadline", type: "uint40" },
  { name: "exclusiveFiller", type: "address" },
  { name: "exclusivityEnd", type: "uint40" },
  { name: "epoch", type: "uint32" },
  { name: "partiallyFillable", type: "bool" },
  { name: "salt", type: "uint256" },
] as const;

const HASH_PARAMS = [{ type: "bytes32" }, ...ORDER_COMPONENTS] as const;

/**
 * `keccak256(abi.encode(ORDER_TYPEHASH, maker, …, salt))`: every field padded to 32 bytes (SPEC §1).
 * Throws `EbbEncodingError` if a field is out of its Solidity type's range.
 */
export function hashOrder(order: Order): Hex {
  const o = normalizeOrder(order);
  return keccak256(
    encodeAbiParameters(HASH_PARAMS, [
      ORDER_TYPEHASH,
      o.maker,
      o.sellToken,
      o.buyToken,
      o.recipient,
      o.sellAmount,
      o.startBuyAmount,
      o.endBuyAmount,
      o.startTime,
      o.endTime,
      o.deadline,
      o.exclusiveFiller,
      o.exclusivityEnd,
      o.epoch,
      o.partiallyFillable,
      o.salt,
    ]),
  );
}

/** `abi.encode(order)` of the struct as a single tuple (what `abi.decode(data, (Order))` reads). */
export function encodeOrder(order: Order): Hex {
  const o = normalizeOrder(order);
  return encodeAbiParameters([{ type: "tuple", components: ORDER_COMPONENTS }], [o]);
}

/** Thrown by {@link validateOrder}; `issues` lists every rule the order breaks. */
export class InvalidOrderError extends Error {
  override readonly name = "InvalidOrderError";
  constructor(readonly issues: readonly string[]) {
    super(`invalid order: ${issues.join("; ")}`);
  }
}

/**
 * The rules of SPEC §1 that the contract checks at fill time, as human-readable strings. An empty list means
 * the order is well-formed. Type/range errors throw `EbbEncodingError` instead.
 */
export function orderIssues(order: Order): string[] {
  const o = normalizeOrder(order);
  const issues: string[] = [];
  if (o.maker === ZERO_ADDRESS) issues.push("maker is the zero address");
  if (o.sellToken === o.buyToken) issues.push("sellToken equals buyToken");
  if (o.sellAmount === 0n) issues.push("sellAmount is zero");
  if (o.endBuyAmount === 0n) issues.push("endBuyAmount is zero");
  if (o.endBuyAmount > o.startBuyAmount) issues.push("endBuyAmount exceeds startBuyAmount");
  if (o.startTime > o.endTime) issues.push("startTime is after endTime");
  if (o.endTime > o.deadline) issues.push("endTime is after deadline");
  return issues;
}

/** Throw {@link InvalidOrderError} unless the order satisfies SPEC §1. */
export function validateOrder(order: Order): void {
  const issues = orderIssues(order);
  if (issues.length > 0) throw new InvalidOrderError(issues);
}

const toBig = (t: bigint | number): bigint => {
  if (typeof t === "bigint") return t;
  if (!Number.isSafeInteger(t)) throw new RangeError("timestamp must be an integer");
  return BigInt(t);
};

/**
 * The buy amount owed for the FULL `sellAmount` at unix time `t` (SPEC §1). The `t >= endTime` branch is
 * checked first so `startTime == endTime` is safe; only the subtracted part is floored, so the result rounds
 * up in the maker's favour.
 */
export function decayedBuyAmount(
  order: Pick<Order, "startBuyAmount" | "endBuyAmount" | "startTime" | "endTime">,
  t: bigint | number,
): bigint {
  const now = toBig(t);
  const start = BigInt(order.startTime);
  const end = BigInt(order.endTime);
  if (now >= end) return order.endBuyAmount;
  if (now <= start) return order.startBuyAmount;
  const drop = ((order.startBuyAmount - order.endBuyAmount) * (now - start)) / (end - start);
  return order.startBuyAmount - drop;
}

/** `ceil(a / b)` for `a >= 0`, `b > 0`. */
export function ceilDiv(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new RangeError("ceilDiv: divisor must be positive");
  if (a < 0n) throw new RangeError("ceilDiv: dividend must be non-negative");
  return a === 0n ? 0n : (a - 1n) / b + 1n;
}

/**
 * What a filler owes for `sellFill` at time `t`: `ceil(sellFill * decayed / sellAmount)` (maker-favourable).
 * Throws a `RangeError` unless `0 < sellFill <= sellAmount`; the partial-fill and remaining-amount rules are
 * the caller's (see {@link fillableAmount}).
 */
export function buyOwed(order: Order, sellFill: bigint, t: bigint | number): bigint {
  if (order.sellAmount <= 0n) throw new RangeError("order.sellAmount must be positive");
  if (sellFill <= 0n || sellFill > order.sellAmount) {
    throw new RangeError("sellFill must be in (0, sellAmount]");
  }
  return ceilDiv(sellFill * decayedBuyAmount(order, t), order.sellAmount);
}

/**
 * The largest `sellFill` the contract would accept given the amount already filled: the whole remainder for a
 * partially fillable order, else `sellAmount` if untouched and 0 otherwise.
 */
export function fillableAmount(order: Order, filledSell: bigint): bigint {
  if (filledSell < 0n || filledSell > order.sellAmount) throw new RangeError("filledSell out of range");
  if (!order.partiallyFillable) return filledSell === 0n ? order.sellAmount : 0n;
  return order.sellAmount - filledSell;
}

/** True if `filler` may fill at time `t` under the exclusivity rule (SPEC §1). */
export function canFill(order: Order, filler: Address, t: bigint | number): boolean {
  if (order.exclusiveFiller.toLowerCase() === ZERO_ADDRESS) return true;
  if (toBig(t) >= BigInt(order.exclusivityEnd)) return true;
  return filler.toLowerCase() === order.exclusiveFiller.toLowerCase();
}

/** A uniformly random 256-bit salt from the platform CSPRNG (WebCrypto; Node ≥ 20 and browsers). */
export function newSalt(): bigint {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}

/** Input to {@link newOrder}: the required fields plus optional overrides of the defaults. */
export interface NewOrderInput {
  maker: Address;
  sellToken: Address;
  buyToken: Address;
  sellAmount: bigint;
  startBuyAmount: bigint;
  endBuyAmount: bigint;
  startTime: number;
  endTime: number;
  /** Default `endTime`. */
  deadline?: number;
  /** Default the zero address (credit the maker). */
  recipient?: Address;
  /** Default the zero address (anyone). */
  exclusiveFiller?: Address;
  /** Default 0. */
  exclusivityEnd?: number;
  /** Default 0; must equal the on-chain `makerEpoch[maker]`. */
  epoch?: number;
  /** Default false. */
  partiallyFillable?: boolean;
  /** Default {@link newSalt}(). */
  salt?: bigint;
}

/** Build an order with defaults, normalise it and check it against SPEC §1. */
export function newOrder(input: NewOrderInput): Order {
  const order: Order = normalizeOrder({
    maker: input.maker,
    sellToken: input.sellToken,
    buyToken: input.buyToken,
    recipient: input.recipient ?? ZERO_ADDRESS,
    sellAmount: input.sellAmount,
    startBuyAmount: input.startBuyAmount,
    endBuyAmount: input.endBuyAmount,
    startTime: input.startTime,
    endTime: input.endTime,
    deadline: input.deadline ?? input.endTime,
    exclusiveFiller: input.exclusiveFiller ?? ZERO_ADDRESS,
    exclusivityEnd: input.exclusivityEnd ?? 0,
    epoch: input.epoch ?? 0,
    partiallyFillable: input.partiallyFillable ?? false,
    salt: input.salt ?? newSalt(),
  });
  validateOrder(order);
  return order;
}
