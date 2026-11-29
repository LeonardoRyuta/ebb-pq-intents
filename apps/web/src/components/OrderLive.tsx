import type { OrderRow } from "../data/types";
import { decayProgress } from "../lib/ebb";

/**
 * A tide staff for one order, laid on its side: the track runs from the start price (left) to the floor
 * (right), ticked in quarters. The shoal fill is the gap still above the floor; the magenta mark is now.
 * A filled share is drawn as a green bar under the track.
 */
export function TideBar({ row, nowMs, className = "" }: { row: OrderRow; nowMs: number; className?: string }) {
  const o = row.order;
  const p = decayProgress(o, nowMs);
  const live = row.status === "open" || row.status === "partial";
  const filled = o.sellAmount > 0n ? Number((row.filledSell * 1000n) / o.sellAmount) / 10 : 0;
  const at = live ? p * 100 : row.status === "filled" ? 100 : p * 100;
  return (
    <div className={`relative h-[14px] ${className}`} role="presentation">
      <div className="absolute inset-x-0 top-[3px] h-[6px] border border-ink-3 bg-sheet">
        <div className="absolute inset-y-0 right-0 bg-shoal" style={{ width: `${100 - at}%` }} />
        {[25, 50, 75].map((q) => (
          <span key={q} className="absolute -top-px h-[3px] w-px bg-ink-3" style={{ left: `${q}%` }} />
        ))}
      </div>
      {live && <span className="absolute top-0 h-[12px] w-[2px] -translate-x-1/2 bg-magenta" style={{ left: `${at}%` }} />}
      {filled > 0 && <div className="absolute bottom-0 left-0 h-[2px] bg-fix" style={{ width: `${filled}%` }} title={`${filled.toFixed(0)}% filled`} />}
    </div>
  );
}
