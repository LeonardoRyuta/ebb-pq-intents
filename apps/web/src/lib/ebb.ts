/**
 * Thin UI helpers on top of `@ebb/sdk`. All protocol math and message bytes come from the SDK; this file only
 * adds display conveniences (millisecond interpolation, text versions of the DATA).
 */
import {
  cancelData,
  dataToText,
  decayedBuyAmount,
  epochData,
  type Hex,
  MESSAGE_DOMAIN_PREFIX,
  type MessageDomain,
  orderData,
  type Order,
  withdrawData,
  type WithdrawParams,
} from "@ebb/sdk";

export { ZERO_ADDRESS } from "@ebb/sdk";

type DecayFields = Pick<Order, "startBuyAmount" | "endBuyAmount" | "startTime" | "endTime">;

/**
 * Display-only: the SDK decay formula with times scaled to milliseconds, so prices tick smoothly between
 * blocks. What a fill would actually owe is `decayedBuyAmount(order, floor(nowMs / 1000))`.
 */
export function decayedBuyAmountAtMs(o: DecayFields, nowMs: number): bigint {
  // The SDK takes number times; ms timestamps (~1.8e12) are safe integers.
  return decayedBuyAmount(
    { startBuyAmount: o.startBuyAmount, endBuyAmount: o.endBuyAmount, startTime: o.startTime * 1000, endTime: o.endTime * 1000 },
    Math.floor(nowMs),
  );
}

/** 0 at startTime, 1 at endTime (clamped). */
export function decayProgress(o: Pick<Order, "startTime" | "endTime">, nowMs: number): number {
  const s = o.startTime * 1000;
  const e = o.endTime * 1000;
  if (e <= s) return nowMs >= e ? 1 : 0;
  return Math.min(1, Math.max(0, (nowMs - s) / (e - s)));
}

/** "qorechain-msg-v1|<cosmos chain>|", the prefix QoreX adds itself; shown for transparency. */
export const signedPrefix = (cosmosChainId: string) => `${MESSAGE_DOMAIN_PREFIX}${cosmosChainId}|`;

/** SPEC §2 DATA as text, for showing what the wallet will display. */
export const orderText = (d: MessageDomain, orderHash: Hex) => dataToText(orderData(d, orderHash));
export const cancelText = (d: MessageDomain, maker: Hex, hashes: readonly Hex[]) => dataToText(cancelData(d, maker, hashes));
export const epochText = (d: MessageDomain, maker: Hex, newEpoch: number) => dataToText(epochData(d, maker, newEpoch));
export const withdrawText = (d: MessageDomain, p: WithdrawParams) => dataToText(withdrawData(d, p));

export const lc = <T extends string>(a: T) => a.toLowerCase() as T;

export function randomHash(): Hex {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  let s = "0x";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s as Hex;
}
