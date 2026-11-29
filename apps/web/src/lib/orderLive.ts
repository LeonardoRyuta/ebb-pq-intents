import type { OrderRow } from "../data/types";
import { decayedBuyAmountAtMs } from "./ebb";
import { fmtDuration } from "./format";

/** Live numbers for one order at `nowMs`. */
export function orderNumbers(row: OrderRow, nowMs: number) {
  const o = row.order;
  const owed = decayedBuyAmountAtMs(o, nowMs);
  const nowS = nowMs / 1000;
  const left = o.deadline - nowS;
  const toFloor = o.endTime - nowS;
  const phase =
    row.status !== "open" && row.status !== "partial"
      ? "done"
      : nowS < o.startTime
        ? "pending"
        : nowS < o.endTime
          ? "ebbing"
          : "floor";
  return { owed, left, toFloor, phase } as const;
}

export function timeLeftLabel(phase: string, toFloor: number, left: number, datum: "floor" | "ceiling" = "floor") {
  if (phase === "done") return "–";
  if (phase === "ebbing") return `${datum} in ${fmtDuration(toFloor)}`;
  if (phase === "floor") return `at ${datum}, ${fmtDuration(left)} left`;
  return "not started";
}
