import { formatUnits, parseUnits } from "viem";
import type { Hex } from "../data/types";

export const EXPLORER_TX = (hash: string) => `https://dashboard.qorechain.io/explorer/tx/${hash}`;

/** Fixed-fraction formatting of a token amount with grouping. Truncates (never rounds up). */
export function fmtAmount(value: bigint, decimals: number, frac = 2): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const s = formatUnits(abs, decimals);
  const [int = "0", dec = ""] = s.split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const d = frac > 0 ? "." + (dec + "0".repeat(frac)).slice(0, frac) : "";
  return (neg ? "−" : "") + grouped + d;
}

/** Sensible fraction digits per token. */
export const fracFor = (symbol: string) => (symbol === "qETH" ? 4 : 2);

export function safeParseUnits(input: string, decimals: number): bigint | null {
  const t = input.trim().replace(/,/g, "");
  if (!/^\d*\.?\d*$/.test(t) || t === "" || t === ".") return null;
  try {
    return parseUnits(t, decimals);
  } catch {
    return null;
  }
}

export function shortHex(h: string, head = 6, tail = 4): string {
  if (h.length <= head + tail + 2) return h;
  return `${h.slice(0, head)}…${h.slice(-tail)}`;
}

export function fmtDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? `${m}m ${r}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function fmtClock(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function fmtInt(n: number | bigint): string {
  return n.toLocaleString("en-US");
}

/** Price of 1 sell token in buy tokens, as a float for charts only. */
export function ratio(buy: bigint, buyDecimals: number, sell: bigint, sellDecimals: number): number {
  if (sell === 0n) return 0;
  return Number(formatUnits(buy, buyDecimals)) / Number(formatUnits(sell, sellDecimals));
}

export const isHex = (s: string): s is Hex => /^0x[0-9a-fA-F]*$/.test(s);
