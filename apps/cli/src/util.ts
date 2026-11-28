// SPDX-License-Identifier: MIT
/** Pure parsing helpers for the CLI (unit-tested). */
import { parseUnits } from "viem";

/** Parse `120`, `120s`, `5m`, `2h`, `1d` into seconds. */
export function parseDuration(text: string): number {
  const m = /^(\d+)\s*(s|m|h|d)?$/i.exec(text.trim());
  if (!m) throw new Error(`invalid duration "${text}" (use e.g. 120s, 5m, 2h)`);
  const n = Number(m[1]);
  const unit = (m[2] ?? "s").toLowerCase();
  const mult = unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : 86400;
  const secs = n * mult;
  if (!Number.isSafeInteger(secs)) throw new Error(`duration "${text}" is too large`);
  return secs;
}

/** Parse a non-negative decimal amount into base units. Rejects more fractional digits than `decimals`. */
export function parseAmount(text: string, decimals: number): bigint {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(`invalid amount "${text}"`);
  const frac = t.split(".")[1] ?? "";
  if (frac.length > decimals) throw new Error(`amount "${text}" has more than ${decimals} decimals`);
  return parseUnits(t, decimals);
}

/** `qETH:1.5` → `{ token: "qETH", amount: "1.5" }`. */
export function parseTokenAmount(spec: string): { token: string; amount: string } {
  const i = spec.lastIndexOf(":");
  if (i <= 0 || i === spec.length - 1) throw new Error(`expected TOKEN:AMOUNT, got "${spec}"`);
  return { token: spec.slice(0, i), amount: spec.slice(i + 1) };
}

/**
 * Total buy amount for `sellAmount` base units at `price` buy-tokens per 1 whole sell-token, in buy base units,
 * rounded UP (maker-favourable): `ceil(price × 10^buyDec × sellAmount / 10^sellDec)`.
 */
export function totalForPrice(
  price: string,
  buyDecimals: number,
  sellAmount: bigint,
  sellDecimals: number,
): bigint {
  const t = price.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(`invalid price "${price}"`);
  const [whole = "0", frac = ""] = t.split(".");
  const scale = 10n ** BigInt(frac.length);
  const priceScaled = BigInt(whole + frac); // price × scale
  const num = priceScaled * 10n ** BigInt(buyDecimals) * sellAmount;
  const den = scale * 10n ** BigInt(sellDecimals);
  return num === 0n ? 0n : (num - 1n) / den + 1n;
}

/** Split a comma/space separated list. */
export function splitList(v: string | undefined): string[] {
  return (v ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** JSON.stringify that renders bigints as decimal strings. */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);
}
