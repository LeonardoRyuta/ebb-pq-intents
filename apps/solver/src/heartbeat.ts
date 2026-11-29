// SPDX-License-Identifier: MIT
/**
 * Periodic status lines for the UI's solver panels: a `window` heartbeat (the live EVM window's remaining
 * blocks, txs and budget) and an `idle` line while nothing is being filled. The relay replays the latest ones
 * to late-joining browsers.
 */
import type { EvmWindowStatus } from "@ebb/sdk";

export const HEARTBEAT_INTERVAL_MS = 30_000;

/** The `details` of a `window` heartbeat (bigints as decimal strings; values in uqor). */
export function windowHeartbeatDetails(w: EvmWindowStatus): Record<string, unknown> {
  return {
    event: "heartbeat",
    message: w.live
      ? `window live · ${w.remainingBlocks} blocks · ${w.remainingTxs} txs · ${formatUnitsGrouped(w.remainingValue, 6, 2)} QOR left`
      : "no live window (opens on the first send)",
    found: w.found,
    live: w.live,
    remainingBlocks: w.remainingBlocks.toString(),
    remainingTxs: w.remainingTxs.toString(),
    remainingValueUqor: w.remainingValue.toString(),
    maxTxs: w.maxTxs.toString(),
    maxValueUqor: w.maxValue.toString(),
    usedTxs: w.usedTxs.toString(),
    usedValueUqor: w.usedValue.toString(),
    expiryHeight: w.expiryHeight.toString(),
    allowedTargets: w.allowedTargets,
  };
}

/** `3177701234n, 6, 2` → `"3,177.70"` (truncated, thousands-grouped). */
export function formatUnitsGrouped(value: bigint, decimals: number, places: number): string {
  const neg = value < 0n;
  const v = neg ? -value : value;
  const scale = 10n ** BigInt(decimals);
  const whole = (v / scale).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (places <= 0) return `${neg ? "-" : ""}${whole}`;
  const frac = (v % scale).toString().padStart(decimals, "0").slice(0, places).padEnd(places, "0");
  return `${neg ? "-" : ""}${whole}.${frac}`;
}
