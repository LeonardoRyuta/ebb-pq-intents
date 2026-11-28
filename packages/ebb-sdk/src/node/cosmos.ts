// SPDX-License-Identifier: MIT
/** Native-lane (Cosmos) helpers shared by the window manager and registration. Node only. */
import { DEFAULT_USER_AGENT } from "../chain.js";

/** A generous fee for hybrid txs (they carry a 4.6 KB ML-DSA signature). Pattern from the workshop window.ts. */
export const NATIVE_FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" } as const;

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** `fetch` with a browser-like User-Agent (the public endpoints sit behind Cloudflare). */
export const uaFetch: FetchFn = (input, init) => {
  const headers = new Headers(init?.headers);
  if (!headers.has("User-Agent")) headers.set("User-Agent", DEFAULT_USER_AGENT);
  return fetch(input, { ...init, headers });
};

/** `account_number` and `sequence` over REST. Throws if the account does not exist on chain yet. */
export async function accountSequence(
  rest: string,
  qorAddress: string,
  fetchFn: FetchFn = uaFetch,
): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetchFn(`${rest.replace(/\/$/, "")}/cosmos/auth/v1beta1/accounts/${qorAddress}`);
  if (res.status === 404)
    throw new Error(`${qorAddress} does not exist on chain yet: fund it with QOR first`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, unknown>;
  const num = (v: unknown): bigint => (typeof v === "string" && /^[0-9]+$/.test(v) ? BigInt(v) : 0n);
  return { accountNumber: num(acc.account_number), sequence: num(acc.sequence) };
}

/** A native tx was included with a non-zero code. `code`/`codespace`/`rawLog` feed `classifyWindowError`. */
export class NativeTxError extends Error {
  override readonly name = "NativeTxError";
  constructor(
    message: string,
    readonly code: number,
    readonly txHash: string,
    readonly rawLog?: string,
    readonly codespace?: string,
  ) {
    super(message);
  }
}
