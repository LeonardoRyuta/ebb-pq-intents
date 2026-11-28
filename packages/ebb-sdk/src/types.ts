// SPDX-License-Identifier: MIT
/**
 * Order types and their JSON form (docs/SPEC.md §1 and §5).
 *
 * In memory an {@link Order} uses `bigint` for uint128/uint256, `number` for uint40/uint32 (all fit in a JS
 * number exactly) and lowercase `0x` addresses. {@link OrderJSON} is the wire form used by the relay:
 * uint128/uint256 as decimal strings, uint40/uint32 as numbers, lowercase addresses.
 */

/** A `0x`-prefixed hex string. */
export type Hex = `0x${string}`;
/** A `0x`-prefixed 20-byte address. The SDK always emits lowercase. */
export type Address = `0x${string}`;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as const satisfies Address;

export const MAX_UINT32 = 0xffff_ffff;
export const MAX_UINT40 = 0xff_ffff_ffff;
export const MAX_UINT128 = (1n << 128n) - 1n;
export const MAX_UINT256 = (1n << 256n) - 1n;

/** The Solidity `Order` struct (SPEC §1), field order preserved. */
export interface Order {
  maker: Address;
  sellToken: Address;
  buyToken: Address;
  /** Credited internally with `buyToken`; the zero address means the maker. */
  recipient: Address;
  sellAmount: bigint;
  startBuyAmount: bigint;
  endBuyAmount: bigint;
  startTime: number;
  endTime: number;
  deadline: number;
  /** The zero address means anyone may fill. */
  exclusiveFiller: Address;
  exclusivityEnd: number;
  epoch: number;
  partiallyFillable: boolean;
  salt: bigint;
}

/** Wire form of {@link Order} (SPEC §5). */
export interface OrderJSON {
  maker: string;
  sellToken: string;
  buyToken: string;
  recipient: string;
  sellAmount: string;
  startBuyAmount: string;
  endBuyAmount: string;
  startTime: number;
  endTime: number;
  deadline: number;
  exclusiveFiller: string;
  exclusivityEnd: number;
  epoch: number;
  partiallyFillable: boolean;
  salt: string;
}

/** Field names in struct order. */
export const ORDER_FIELDS = [
  "maker",
  "sellToken",
  "buyToken",
  "recipient",
  "sellAmount",
  "startBuyAmount",
  "endBuyAmount",
  "startTime",
  "endTime",
  "deadline",
  "exclusiveFiller",
  "exclusivityEnd",
  "epoch",
  "partiallyFillable",
  "salt",
] as const satisfies readonly (keyof Order)[];

const ADDRESS_FIELDS = ["maker", "sellToken", "buyToken", "recipient", "exclusiveFiller"] as const;
const U128_FIELDS = ["sellAmount", "startBuyAmount", "endBuyAmount"] as const;
const U40_FIELDS = ["startTime", "endTime", "deadline", "exclusivityEnd"] as const;

/** Thrown when a value cannot be represented as the Solidity type it stands for. */
export class EbbEncodingError extends Error {
  override readonly name = "EbbEncodingError";
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HASH_RE = /^0x[0-9a-fA-F]{64}$/;
const DECIMAL_RE = /^(0|[1-9][0-9]*)$/;

/** True for a `0x` + 40 hex digit string (any case; the checksum is not enforced). */
export function isAddressLike(value: unknown): value is Address {
  return typeof value === "string" && ADDRESS_RE.test(value);
}

/** Validate an address and return it lowercased (the canonical SDK form). */
export function canonicalAddress(value: string, field = "address"): Address {
  if (!ADDRESS_RE.test(value)) throw new EbbEncodingError(`${field}: not a 0x-prefixed 20-byte address`);
  return value.toLowerCase() as Address;
}

/** Validate a 32-byte hash and return it lowercased. */
export function canonicalHash(value: string, field = "hash"): Hex {
  if (!HASH_RE.test(value)) throw new EbbEncodingError(`${field}: not a 0x-prefixed 32-byte hash`);
  return value.toLowerCase() as Hex;
}

/** Check that `value` is an integer in `[0, max]`. */
export function checkUint(value: bigint, max: bigint, field: string): bigint {
  if (typeof value !== "bigint") throw new EbbEncodingError(`${field}: expected a bigint`);
  if (value < 0n || value > max) throw new EbbEncodingError(`${field}: out of range`);
  return value;
}

/** Check that `value` is a safe integer in `[0, max]`. */
export function checkSmallUint(value: number, max: number, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new EbbEncodingError(`${field}: expected an integer in [0, ${max}]`);
  }
  return value;
}

/** Parse a canonical base-10 string (no sign, no leading zeros) into a bigint in `[0, max]`. */
export function parseDecimal(value: unknown, max: bigint, field: string): bigint {
  if (typeof value !== "string" || !DECIMAL_RE.test(value)) {
    throw new EbbEncodingError(`${field}: expected a base-10 integer string without leading zeros`);
  }
  return checkUint(BigInt(value), max, field);
}

/**
 * Check every field's type and range and return a copy with lowercase addresses. Does not check the
 * order's business rules (see `validateOrder`).
 */
export function normalizeOrder(order: Order): Order {
  if (typeof order !== "object" || order === null) throw new EbbEncodingError("order: expected an object");
  const out = { ...order };
  for (const f of ADDRESS_FIELDS) out[f] = canonicalAddress(order[f], f);
  for (const f of U128_FIELDS) checkUint(order[f], MAX_UINT128, f);
  for (const f of U40_FIELDS) checkSmallUint(order[f], MAX_UINT40, f);
  checkSmallUint(order.epoch, MAX_UINT32, "epoch");
  checkUint(order.salt, MAX_UINT256, "salt");
  if (typeof order.partiallyFillable !== "boolean") {
    throw new EbbEncodingError("partiallyFillable: expected a boolean");
  }
  return out;
}

/** Convert an {@link Order} to its wire form (SPEC §5). */
export function orderToJSON(order: Order): OrderJSON {
  const o = normalizeOrder(order);
  return {
    maker: o.maker,
    sellToken: o.sellToken,
    buyToken: o.buyToken,
    recipient: o.recipient,
    sellAmount: o.sellAmount.toString(),
    startBuyAmount: o.startBuyAmount.toString(),
    endBuyAmount: o.endBuyAmount.toString(),
    startTime: o.startTime,
    endTime: o.endTime,
    deadline: o.deadline,
    exclusiveFiller: o.exclusiveFiller,
    exclusivityEnd: o.exclusivityEnd,
    epoch: o.epoch,
    partiallyFillable: o.partiallyFillable,
    salt: o.salt.toString(),
  };
}

/**
 * Parse the wire form strictly: every field must be present with the right JSON type, integers must be in
 * range, decimal strings must be canonical. Unknown fields are rejected. Addresses may be in any case and are
 * returned lowercase.
 */
export function orderFromJSON(json: unknown): Order {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    throw new EbbEncodingError("order: expected a JSON object");
  }
  const j = json as Record<string, unknown>;
  for (const k of Object.keys(j)) {
    if (!(ORDER_FIELDS as readonly string[]).includes(k))
      throw new EbbEncodingError(`order: unknown field ${k}`);
  }
  const addr = (f: (typeof ADDRESS_FIELDS)[number]): Address => {
    const v = j[f];
    if (typeof v !== "string") throw new EbbEncodingError(`${f}: expected a string`);
    return canonicalAddress(v, f);
  };
  const small = (f: string, max: number): number => {
    const v = j[f];
    if (typeof v !== "number") throw new EbbEncodingError(`${f}: expected a JSON number`);
    return checkSmallUint(v, max, f);
  };
  if (typeof j.partiallyFillable !== "boolean") {
    throw new EbbEncodingError("partiallyFillable: expected a boolean");
  }
  return {
    maker: addr("maker"),
    sellToken: addr("sellToken"),
    buyToken: addr("buyToken"),
    recipient: addr("recipient"),
    sellAmount: parseDecimal(j.sellAmount, MAX_UINT128, "sellAmount"),
    startBuyAmount: parseDecimal(j.startBuyAmount, MAX_UINT128, "startBuyAmount"),
    endBuyAmount: parseDecimal(j.endBuyAmount, MAX_UINT128, "endBuyAmount"),
    startTime: small("startTime", MAX_UINT40),
    endTime: small("endTime", MAX_UINT40),
    deadline: small("deadline", MAX_UINT40),
    exclusiveFiller: addr("exclusiveFiller"),
    exclusivityEnd: small("exclusivityEnd", MAX_UINT40),
    epoch: small("epoch", MAX_UINT32),
    partiallyFillable: j.partiallyFillable,
    salt: parseDecimal(j.salt, MAX_UINT256, "salt"),
  };
}

/** A signed order as posted to the relay (`POST /orders`). */
export interface SignedOrderJSON {
  order: OrderJSON;
  /** The 4627-byte ML-DSA-87 signature, `0x` hex. */
  signature: Hex;
}
