// SPDX-License-Identifier: MIT
/**
 * Classify why an EVM send failed, on top of the SDK's `classifyWindowError`.
 *
 * The chain (and `classifyEvmWindowRejection`) reports a SCOPE refusal with the same code 27 as a genuine
 * exhaustion. They need opposite handling, so we split them by text (testnet spike, docs/research/R8):
 *   - "does not list 0x… as an allowed recipient" / "admits listed recipients only, not contract creation"
 *     → `scope`: a configuration bug (the target is not in allowed_targets). Re-opening the same window would
 *     not help, so never renew in a loop: log an error and skip.
 *   - "EVM authorisation window exhausted … remaining: …" → `exhausted`: renew.
 * A refused tx costs nothing and consumes no budget, but our local nonce counter has moved: always resync.
 */
import { classifyWindowError, type WindowErrorKind } from "@ebb/sdk";
import { type Abi, decodeErrorResult, type Hex, isHex } from "viem";

export type SendErrorKind = WindowErrorKind | "scope" | "revert" | "unknown";

const SCOPE_RES: readonly RegExp[] = [
  /does not list 0x[0-9a-f]{40} as an allowed recipient/i,
  /admits listed recipients only,? not contract creation/i,
];
const REVERT_RES: readonly RegExp[] = [/execution reverted/i, /reverted with/i, /\brevert(ed)?\b/i];

const TEXT_KEYS = ["message", "shortMessage", "details", "log", "rawLog", "reason"] as const;

/** Every message string along the `.cause` chain (bounded depth). */
export function errorTexts(err: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<unknown>();
  let cur: unknown = err;
  for (let depth = 0; depth < 8 && cur !== undefined && cur !== null && !seen.has(cur); depth++) {
    seen.add(cur);
    if (typeof cur === "string") {
      out.push(cur);
      break;
    }
    if (typeof cur !== "object") break;
    const o = cur as Record<string, unknown>;
    for (const k of TEXT_KEYS) if (typeof o[k] === "string") out.push(o[k] as string);
    cur = o.cause ?? o.error;
  }
  return out;
}

/** True for an allowed_targets refusal (see the module comment). */
export function isScopeError(err: unknown): boolean {
  return errorTexts(err).some((t) => SCOPE_RES.some((re) => re.test(t)));
}

export function classifySendError(err: unknown): SendErrorKind {
  if (isScopeError(err)) return "scope";
  const kind = classifyWindowError(err);
  if (kind) return kind;
  if (revertData(err) !== undefined || errorTexts(err).some((t) => REVERT_RES.some((re) => re.test(t)))) {
    return "revert";
  }
  return "unknown";
}

/** Raw revert data (`0x` + selector …) found along the cause chain, if any. */
export function revertData(err: unknown): Hex | undefined {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null && !seen.has(cur); depth++) {
    seen.add(cur);
    const o = cur as Record<string, unknown>;
    const d = o.data;
    if (typeof d === "string" && isHex(d) && d.length >= 10) return d as Hex;
    if (typeof d === "object" && d !== null && typeof (d as { data?: unknown }).data === "string") {
      const inner = (d as { data: string }).data;
      if (isHex(inner) && inner.length >= 10) return inner as Hex;
    }
    cur = o.cause ?? o.error;
  }
  return undefined;
}

/**
 * The custom-error name of a revert (e.g. `Overfill`), decoded against `abi`. Falls back to viem's own decoded
 * `data.errorName`, then to `undefined`.
 */
export function revertName(err: unknown, abi: Abi): string | undefined {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null && !seen.has(cur); depth++) {
    seen.add(cur);
    const o = cur as Record<string, unknown>;
    const d = o.data as { errorName?: unknown } | undefined;
    if (d && typeof d === "object" && typeof d.errorName === "string") return d.errorName;
    cur = o.cause ?? o.error;
  }
  const raw = revertData(err);
  if (!raw) return undefined;
  try {
    return decodeErrorResult({ abi, data: raw }).errorName;
  } catch {
    return undefined;
  }
}
