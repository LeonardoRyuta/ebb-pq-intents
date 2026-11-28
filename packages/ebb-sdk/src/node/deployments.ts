// SPDX-License-Identifier: MIT
/**
 * Read `deployments/<chainId>.json` (written by the Foundry deploy script). The file may not exist yet, and its
 * exact shape is the deploy script's; this accepts the likely spellings and ignores the rest.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { type Address, isAddressLike } from "../types.js";

export interface Deployments {
  chainId: number;
  settlement?: Address;
  amm?: Address;
  /** Symbol → address, e.g. `{ qUSD: "0x…", qETH: "0x…" }`. */
  tokens: Record<string, Address>;
  /** Where it was read from. */
  path: string;
}

/** Walk up from `start` to find `deployments/<chainId>.json`. */
export function findDeploymentsFile(chainId: number, start = process.cwd()): string | undefined {
  let dir = resolve(start);
  for (;;) {
    const p = join(dir, "deployments", `${chainId}.json`);
    if (existsSync(p)) return p;
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

const addr = (v: unknown): Address | undefined =>
  isAddressLike(v) ? (v.toLowerCase() as Address) : undefined;

/** Parse a deployments JSON object (exported for tests). */
export function parseDeployments(json: unknown, chainId: number, path: string): Deployments {
  const j = (typeof json === "object" && json !== null ? json : {}) as Record<string, unknown>;
  const contracts = (typeof j.contracts === "object" && j.contracts !== null ? j.contracts : {}) as Record<
    string,
    unknown
  >;
  const get = (...keys: string[]): Address | undefined => {
    for (const k of keys) {
      const v = addr(j[k]) ?? addr(contracts[k]);
      if (v) return v;
    }
    return undefined;
  };
  const tokens: Record<string, Address> = {};
  const rawTokens = j.tokens;
  if (typeof rawTokens === "object" && rawTokens !== null) {
    for (const [sym, v] of Object.entries(rawTokens as Record<string, unknown>)) {
      const a = addr(v) ?? addr((v as Record<string, unknown> | null)?.address);
      if (a) tokens[sym] = a;
    }
  }
  for (const sym of ["qUSD", "qETH"]) {
    const a = get(sym, `${sym}Token`);
    if (a && !tokens[sym]) tokens[sym] = a;
  }
  const out: Deployments = { chainId, tokens, path };
  const settlement = get("settlement", "EbbSettlement", "Settlement");
  const amm = get("amm", "MiniAMM", "AMM");
  if (settlement) out.settlement = settlement;
  if (amm) out.amm = amm;
  return out;
}

/** Load deployments for `chainId`, or `undefined` if the file does not exist. Throws on malformed JSON. */
export function loadDeployments(
  chainId: number,
  opts: { path?: string; cwd?: string } = {},
): Deployments | undefined {
  const path = opts.path ?? findDeploymentsFile(chainId, opts.cwd);
  if (!path || !existsSync(path)) return undefined;
  return parseDeployments(JSON.parse(readFileSync(path, "utf8")), chainId, path);
}
