/**
 * Dutch-auction decay, exactly as SPEC §1 defines it (bigint, maker-favourable rounding).
 * INTEGRATE(@ebb/sdk): swap for the SDK's decay calculator once it lands; the tests there pin the same table.
 */

export interface DecayParams {
  startBuyAmount: bigint;
  endBuyAmount: bigint;
  startTime: number | bigint;
  endTime: number | bigint;
}

/**
 * Buy amount owed for the FULL sellAmount at time `t` (unix seconds).
 *
 *   t >= endTime   -> endBuyAmount        (checked first, so startTime == endTime is safe)
 *   t <= startTime -> startBuyAmount
 *   else           -> startBuyAmount - floor((startBuyAmount - endBuyAmount) * (t - startTime) / (endTime - startTime))
 */
export function decayedBuyAmount(o: DecayParams, t: number | bigint): bigint {
  const now = BigInt(t);
  const start = BigInt(o.startTime);
  const end = BigInt(o.endTime);
  if (now >= end) return o.endBuyAmount;
  if (now <= start) return o.startBuyAmount;
  // bigint division truncates toward zero; all operands are non-negative here, so this is floor.
  const drop = ((o.startBuyAmount - o.endBuyAmount) * (now - start)) / (end - start);
  return o.startBuyAmount - drop;
}

/** buyOwed = ceil(sellFill * decayed / sellAmount), rounded up in the maker's favour. */
export function buyOwed(sellFill: bigint, decayed: bigint, sellAmount: bigint): bigint {
  if (sellAmount === 0n) throw new Error("sellAmount must be > 0");
  const num = sellFill * decayed;
  return (num + sellAmount - 1n) / sellAmount;
}

/**
 * Display-only interpolation at millisecond precision, so prices tick smoothly between blocks.
 * Same formula with times scaled by 1000. The value a fill would actually owe is
 * `decayedBuyAmount(order, floor(nowMs / 1000))`.
 */
export function decayedBuyAmountAtMs(o: DecayParams, nowMs: number): bigint {
  return decayedBuyAmount(
    {
      startBuyAmount: o.startBuyAmount,
      endBuyAmount: o.endBuyAmount,
      startTime: BigInt(o.startTime) * 1000n,
      endTime: BigInt(o.endTime) * 1000n,
    },
    BigInt(Math.floor(nowMs)),
  );
}

/** 0 at startTime, 1 at endTime (clamped). */
export function decayProgress(o: Pick<DecayParams, "startTime" | "endTime">, nowMs: number): number {
  const s = Number(o.startTime) * 1000;
  const e = Number(o.endTime) * 1000;
  if (e <= s) return nowMs >= e ? 1 : 0;
  return Math.min(1, Math.max(0, (nowMs - s) / (e - s)));
}
