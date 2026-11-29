// SPDX-License-Identifier: MIT
/**
 * Pure fill maths: how much of an order the solver can take now, what it will owe, and whether that beats
 * the AMM by enough to cover gas and the configured margin. No I/O here, so every rule is table-tested.
 *
 * Two times matter (block timestamps are unix seconds, ~1.45 s apart):
 *  - `tEarliest = head.timestamp + 1`: the earliest block that can include our tx. The decayed price only
 *    falls over time, so this is the MOST we could owe. Inventory/allowance checks and the exclusivity rule
 *    use it: the tx must never fail for lack of funds or because exclusivity has not ended yet.
 *  - `tExpected = head.timestamp + inclusionDelay` (≈ 2 blocks): what we expect to owe. Profitability uses it.
 */
import { type Address, buyOwed, canFill, fillableAmount, type Order } from "@ebb/sdk";

export type SkipReason =
  | "expired"
  | "exclusive"
  | "filled"
  | "no-inventory"
  | "unprofitable"
  | "unknown-token"
  | "bad"
  | "pending"
  | "cancelled"
  | "unfunded";

export interface PlanInput {
  order: Order;
  filledSell: bigint;
  solver: Address;
  /** Latest block timestamp (unix seconds). */
  headTimestamp: number;
  /** Expected seconds until inclusion. */
  inclusionDelaySec: number;
  /** Buy-token the solver can pay right now: min(balance, allowance to settlement) minus reservations. */
  available: bigint;
  /**
   * The maker's internal `balanceOf(maker, sellToken)` in the settlement, minus what this tick already
   * reserved. The contract reverts `InsufficientBalance` above it. Omit to skip the check.
   */
  makerBalance?: bigint;
}

export type FillPlan =
  | {
      ok: true;
      sellFill: bigint;
      /** Owed at `tEarliest` (upper bound): what inventory must cover. */
      owedMax: bigint;
      /** Owed at `tExpected`: what profitability is judged on. */
      owedExpected: bigint;
      tEarliest: number;
      tExpected: number;
    }
  | { ok: false; reason: SkipReason };

/** The largest fill the solver may and can afford, or why there is none. */
export function planFill(p: PlanInput): FillPlan {
  const { order } = p;
  const tEarliest = p.headTimestamp + 1;
  const tExpected = Math.max(tEarliest, p.headTimestamp + p.inclusionDelaySec);
  if (tEarliest > order.deadline) return { ok: false, reason: "expired" };
  if (!canFill(order, p.solver, tEarliest)) return { ok: false, reason: "exclusive" };
  const remaining = fillableAmount(order, p.filledSell);
  if (remaining === 0n) return { ok: false, reason: "filled" };
  let sellFill = remaining;
  if (p.makerBalance !== undefined && p.makerBalance < sellFill) {
    // fill-or-kill needs the whole order funded; a partial fill takes at most what the maker holds
    if (!order.partiallyFillable || p.makerBalance <= 0n) return { ok: false, reason: "unfunded" };
    sellFill = p.makerBalance;
  }
  if (p.available <= 0n) return { ok: false, reason: "no-inventory" };

  if (order.partiallyFillable) {
    // owed(f) = ceil(f × decayed / sellAmount) <= available  ⇐  f <= floor(available × sellAmount / decayed)
    const owedFull = buyOwed(order, order.sellAmount, tEarliest);
    const affordable = owedFull === 0n ? remaining : (p.available * order.sellAmount) / owedFull;
    if (affordable < sellFill) sellFill = affordable;
    while (sellFill > 0n && buyOwed(order, sellFill, tEarliest) > p.available) sellFill--;
    if (sellFill === 0n) return { ok: false, reason: "no-inventory" };
  }
  const owedMax = buyOwed(order, sellFill, tEarliest);
  if (owedMax > p.available) return { ok: false, reason: "no-inventory" };
  return {
    ok: true,
    sellFill,
    owedMax,
    owedExpected: buyOwed(order, sellFill, tExpected),
    tEarliest,
    tExpected,
  };
}

export interface ProfitInput {
  /** What we owe the maker (buy token). */
  owed: bigint;
  /** What the AMM pays for the `sellFill` we receive (buy token). */
  ammOut: bigint;
  /** Gas cost converted to buy-token units. */
  gasCost: bigint;
  /** Minimum margin over `owed`, in basis points. */
  minProfitBps: number;
}

export interface ProfitAssessment {
  profit: bigint;
  /** profit / owed × 10,000 (floored; 0 if owed is 0). */
  profitBps: number;
  profitable: boolean;
}

/** profit = ammOut − owed − gasCost; fill only if profit > minProfitBps × owed / 10,000 (and > 0). */
export function assessProfit(p: ProfitInput): ProfitAssessment {
  const profit = p.ammOut - p.owed - p.gasCost;
  const profitBps = p.owed > 0n ? Number((profit * 10_000n) / p.owed) : 0;
  const profitable = profit > 0n && profit * 10_000n > BigInt(p.minProfitBps) * p.owed;
  return { profit, profitBps, profitable };
}

/** Gas cost in wei → qUSD base units at `qorPriceQusd` (qUSD base units per 1 QOR = 1e18 wei), rounded up. */
export function gasCostInQusd(gasWei: bigint, qorPriceQusd: bigint): bigint {
  const num = gasWei * qorPriceQusd;
  const den = 10n ** 18n;
  return num === 0n ? 0n : (num - 1n) / den + 1n;
}

/** Shrink `amount` by `bps` (for swap `minOut` slippage bounds). */
export function minusBps(amount: bigint, bps: number): bigint {
  return (amount * BigInt(10_000 - bps)) / 10_000n;
}
