import type { OrderRow } from "../data/types";
import { decayProgress } from "../lib/decay";

/** The ebbing level of one order: how much of the start→floor gap is still above water. */
export function TideBar({ row, nowMs, className = "" }: { row: OrderRow; nowMs: number; className?: string }) {
  const o = row.order;
  const p = decayProgress(o, nowMs);
  const live = row.status === "open" || row.status === "partial";
  const filled = o.sellAmount > 0n ? Number((row.filledSell * 1000n) / o.sellAmount) / 10 : 0;
  const level = live ? (1 - p) * 100 : row.status === "filled" ? 0 : (1 - p) * 100;
  return (
    <div className={`relative h-2 overflow-hidden rounded-full bg-reef ${className}`} role="presentation">
      <div
        className={`absolute inset-y-0 left-0 rounded-full ${live ? "bg-gradient-to-r from-tide-deep via-tide to-tide-bright" : "bg-line-strong"}`}
        style={{ width: `${Math.max(live ? 2 : 0, level)}%` }}
      />
      {filled > 0 && (
        <div className="absolute inset-y-0 left-0 border-r-2 border-abyss bg-ok/90" style={{ width: `${filled}%` }} title={`${filled.toFixed(0)}% filled`} />
      )}
    </div>
  );
}
