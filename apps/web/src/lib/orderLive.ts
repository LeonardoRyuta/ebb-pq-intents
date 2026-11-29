import { formatUnits } from "viem";
import type { EbbConfig, FillEvent, OrderRow } from "../data/types";
import { symOf } from "./tokens";
import { decayedBuyAmountAtMs } from "./ebb";
import { fmtAmount, fmtDuration } from "./format";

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

export type BookStatus = "open" | "filling" | "filled" | "awaiting deposit" | "cancelled" | "expired";

/** The word in the book's status column. "filling" is a partly filled order that is still live. */
export function bookStatus(row: OrderRow): BookStatus {
  if (row.status === "partial") return row.funded ? "filling" : "awaiting deposit";
  if (row.status === "open") return row.funded ? "open" : "awaiting deposit";
  return row.status;
}

/** Order size: qUSD in whole units when round, qETH with up to four places. */
export function fmtSize(v: bigint, sym: "qUSD" | "qETH") {
  const s = fmtAmount(v, sym === "qETH" ? 18 : 6, sym === "qETH" ? 4 : 2);
  const [i, d = ""] = s.split(".");
  const t = d.replace(/0+$/, "");
  return sym === "qUSD" && !t ? i : `${i}.${t.padEnd(2, "0")}`;
}

/** qUSD per qETH actually paid by a fill. */
export function fillPrice(f: FillEvent, cfg: EbbConfig | undefined) {
  const sell = symOf(f.sellToken, cfg);
  const sd = sell === "qETH" ? 18 : 6;
  const bd = sell === "qETH" ? 6 : 18;
  const s = Number(formatUnits(f.sellFill, sd));
  const b = Number(formatUnits(f.buyAmount, bd));
  return sell === "qETH" ? b / s : s / b;
}

