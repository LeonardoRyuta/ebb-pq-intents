// SPDX-License-Identifier: MIT
/**
 * Browser-safe pieces of EVM-window handling: budget maths, error classification and the status JSON parser.
 * The part that opens windows (needs `@qorechain/sdk`) is `@ebb/sdk/node`'s `WindowManager`.
 *
 * Window semantics (docs/research/R2-chain-evm.md §3, R3 §5): every admitted tx costs one tx slot plus
 * `value + gasLimit × maxFeePerGas` (wei → uqor, rounded up), even if it reverts. Re-opening REPLACES the window
 * and consumes one EVM nonce.
 */
import { WEI_PER_UQOR } from "./config.js";

/** Limits of `MsgOpenEVMWindow` (chain v3.2.8). */
export const MAX_WINDOW_BLOCKS = 17_280;
export const MAX_WINDOW_TXS = 1_000;
export const MAX_WINDOW_TARGETS = 16;

/** Upper bound (uqor) one tx can draw from a window: `ceil((value + gasLimit × maxFeePerGas) / 1e12)`. */
export function budgetFor(gasLimit: bigint, maxFeePerGas: bigint, value = 0n): bigint {
  if (gasLimit < 0n || maxFeePerGas < 0n || value < 0n) throw new RangeError("budgetFor: negative input");
  const wei = value + gasLimit * maxFeePerGas;
  return wei === 0n ? 0n : (wei - 1n) / WEI_PER_UQOR + 1n;
}

/** Why the chain refused an EVM tx, or why a send failed in a window-related way. */
export type WindowErrorKind =
  /** code 26: no window, or it expired. Open one. */
  | "no-window"
  /** code 27: a bound (blocks, txs or value) ran out. Renew. */
  | "exhausted"
  /**
   * Also code 27, but a SCOPE refusal: the recipient is not in `allowed_targets` ("does not list 0x… as an
   * allowed recipient"), or a scoped window was asked to create a contract. A configuration bug: re-opening the
   * same window does not help, so never renew in a loop.
   */
  | "scope"
  /** code 28: bad open parameters. Do not retry unchanged. */
  | "invalid"
  /** The account has no registered ML-DSA key. Register first. */
  | "no-pqc-key"
  /** code 62: an EIP-7702 delegated account has no window for this action. */
  | "delegated-no-window"
  /** The tx was signed with a nonce consumed by a window open. Re-read the nonce and re-sign. */
  | "nonce-too-low";

/**
 * Scope refusals (testnet spike, docs/research/R8). They share code 27 with genuine exhaustion, so they are
 * matched first, against every text in the cause chain.
 */
export const SCOPE_ERROR_PATTERNS: readonly RegExp[] = [
  /does not list 0x[0-9a-f]{40} as an allowed recipient/i,
  /admits listed recipients only,? not contract creation/i,
];

const TEXT_RULES: ReadonlyArray<readonly [RegExp, WindowErrorKind]> = [
  [/has no registered post-quantum key/i, "no-pqc-key"],
  [/does not admit this transaction/i, "exhausted"],
  [/EVM authori[sz]ation window exhausted/i, "exhausted"],
  [/no open EVM authori[sz]ation window/i, "no-window"],
  [/invalid EVM authori[sz]ation window/i, "invalid"],
  [/EVM sender is not established/i, "invalid"],
  [/delegated account has no window/i, "delegated-no-window"],
  [/nonce too low/i, "nonce-too-low"],
];

const CODE_RULES: Readonly<Record<number, WindowErrorKind>> = {
  26: "no-window",
  27: "exhausted",
  28: "invalid",
  62: "delegated-no-window",
};

const TEXT_KEYS = ["log", "rawLog", "message", "details", "shortMessage", "reason"] as const;

/**
 * Classify an error from a native broadcast, viem or a JSON-RPC response. Walks `.cause` (up to 8 levels) and
 * matches the documented message texts first, then `codespace: "pqc"` + `code` 26/27/28/62. Returns
 * `undefined` for anything else.
 */
export function classifyWindowError(err: unknown): WindowErrorKind | undefined {
  let cur: unknown = err;
  const seen = new Set<unknown>();
  const texts: string[] = [];
  const codes: { codespace?: unknown; code?: unknown }[] = [];
  for (let depth = 0; depth < 8 && cur !== undefined && cur !== null && !seen.has(cur); depth++) {
    seen.add(cur);
    if (typeof cur === "string") {
      texts.push(cur);
      break;
    }
    if (typeof cur !== "object") break;
    const o = cur as Record<string, unknown>;
    for (const k of TEXT_KEYS) if (typeof o[k] === "string") texts.push(o[k] as string);
    codes.push({ codespace: o.codespace, code: o.code });
    cur = o.cause ?? o.error ?? o.data;
  }
  if (texts.some((t) => SCOPE_ERROR_PATTERNS.some((re) => re.test(t)))) return "scope";
  for (const t of texts) for (const [re, kind] of TEXT_RULES) if (re.test(t)) return kind;
  for (const c of codes) {
    if (c.codespace === "pqc" && typeof c.code === "number" && CODE_RULES[c.code]) return CODE_RULES[c.code];
  }
  return undefined;
}

/** `GET /qorechain/pqc/v1/evm_window/{qor1}` decoded (numbers as bigint, uqor for values). */
export interface EvmWindowStatus {
  found: boolean;
  live: boolean;
  openedHeight: bigint;
  expiryHeight: bigint;
  maxTxs: bigint;
  usedTxs: bigint;
  maxValue: bigint;
  usedValue: bigint;
  remainingBlocks: bigint;
  remainingTxs: bigint;
  remainingValue: bigint;
  nativeOnly: boolean;
  /** Lowercase `0x` addresses. */
  allowedTargets: string[];
}

const big = (v: unknown): bigint => {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === "string" && /^[0-9]+$/.test(v)) return BigInt(v);
  return 0n;
};

/** Parse the REST answer (snake_case strings) or the SDK's camelCase `EvmWindow` (bigints). */
export function parseWindowStatus(json: unknown): EvmWindowStatus {
  const j = (typeof json === "object" && json !== null ? json : {}) as Record<string, unknown>;
  const pick = (camel: string, snake: string): unknown => j[camel] ?? j[snake];
  const found = j.found === true;
  const targets = pick("allowedTargets", "allowed_targets");
  return {
    found,
    live: found && j.live === true,
    openedHeight: big(pick("openedHeight", "opened_height")),
    expiryHeight: big(pick("expiryHeight", "expiry_height")),
    maxTxs: big(pick("maxTxs", "max_txs")),
    usedTxs: big(pick("usedTxs", "used_txs")),
    maxValue: big(pick("maxValue", "max_value")),
    usedValue: big(pick("usedValue", "used_value")),
    remainingBlocks: big(pick("remainingBlocks", "remaining_blocks")),
    remainingTxs: big(pick("remainingTxs", "remaining_txs")),
    remainingValue: big(pick("remainingValue", "remaining_value")),
    nativeOnly: pick("nativeOnly", "native_only") === true,
    allowedTargets: Array.isArray(targets)
      ? targets.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase())
      : [],
  };
}

/** What a caller needs from the current window. */
export interface WindowRequirement {
  minBlocks?: bigint | number;
  minTxs?: bigint | number;
  minValueUqor?: bigint;
  /**
   * Every one of these must be admitted (listed, or the window is unscoped). An empty list asks for nothing, so
   * a scoped window still satisfies `targets: []`; use `unscoped` to require an unscoped window.
   */
  targets?: readonly string[];
  /**
   * Require an UNSCOPED window (no `allowed_targets`), e.g. for contract creation, which a scoped window
   * refuses. `WindowManager.ensureWindow` then opens with no targets.
   */
  unscoped?: boolean;
}

/**
 * Whether `w` satisfies `req`. An unscoped window (no targets) admits every recipient AND contract creation
 * (R8 and the testnet deploys); a scoped window admits only its listed recipients and refuses creation.
 */
export function windowSatisfies(w: EvmWindowStatus, req: WindowRequirement): boolean {
  if (!w.found || !w.live || w.nativeOnly) return false;
  if (req.unscoped && w.allowedTargets.length > 0) return false;
  if (w.remainingBlocks < BigInt(req.minBlocks ?? 1)) return false;
  if (w.remainingTxs < BigInt(req.minTxs ?? 1)) return false;
  if (w.remainingValue < (req.minValueUqor ?? 0n)) return false;
  if (req.targets && w.allowedTargets.length > 0) {
    for (const t of req.targets) if (!w.allowedTargets.includes(t.toLowerCase())) return false;
  }
  return true;
}

/**
 * The subset of `@ebb/sdk/node`'s `WindowManager` that a sender needs. `WindowManager` implements it; tests can
 * mock it.
 */
export interface WindowLike {
  status(): Promise<EvmWindowStatus>;
  ensureWindow(
    req?: WindowRequirement,
  ): Promise<{ opened: boolean; window: EvmWindowStatus; txHash?: string }>;
  open(): Promise<{ txHash: string; window: EvmWindowStatus; nonce: number }>;
  takeNonce(): Promise<number>;
  resyncNonce(): Promise<number>;
}
