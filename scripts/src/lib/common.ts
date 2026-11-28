// SPDX-License-Identifier: MIT
/**
 * Shared bits for the Ebb testnet scripts: paths, network, clients, JSON output, explorer links and logging.
 * Nothing here ever handles a secret in printable form.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createEbbPublicClient, QORE_TESTNET, type Address } from "@ebb/sdk";
import type { Chain, PublicClient, Transport } from "viem";

export const NETWORK = QORE_TESTNET;
export const EXPLORER_TX = "https://dashboard.qorechain.io/explorer/tx/";

/** Repo root (scripts/src/lib → ../../..). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const DEPLOYMENTS_DIR = join(REPO_ROOT, "deployments");
export const DEPLOYMENTS_FILE = join(DEPLOYMENTS_DIR, `${NETWORK.chainId}.json`);
export const CONTRACTS_DIR = join(REPO_ROOT, "contracts");

/** Explicit EIP-1559 fees: the window charges gasLimit × maxFeePerGas, so keep both tight. Base fee is 100 gwei. */
export const GWEI = 1_000_000_000n;
export const MAX_FEE_PER_GAS = 115n * GWEI;
export const MAX_PRIORITY_FEE_PER_GAS = 1n * GWEI;

/** Hybrid native tx fee (~190k gas measured for a window open; 0.1 uqor/gas floor). */
export const NATIVE_FEE_SMALL = { amount: [{ denom: "uqor", amount: "40000" }], gas: "400000" };

export function explorer(hash: string | null | undefined): string | null {
  if (!hash) return null;
  return EXPLORER_TX + (hash.startsWith("0x") ? hash : hash.toUpperCase());
}

let _pc: PublicClient<Transport, Chain> | undefined;
export function publicClient(): PublicClient<Transport, Chain> {
  _pc ??= createEbbPublicClient({ network: NETWORK, timeoutMs: 30_000, retryCount: 3 });
  return _pc;
}

/** JSON with bigints as decimal strings. */
export function toJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
}

export function writeJson(path: string, v: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${toJson(v)}\n`);
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

/** The deployments file this package writes (`deployments/9800.json`). */
export interface DeploymentFile {
  chainId: number;
  cosmosChainId: string;
  settlement: Address;
  settlement2: Address;
  qUSD: Address;
  qETH: Address;
  amm: Address;
  tokens: { qUSD: Address; qETH: Address };
  deployer: Address;
  deployedAt: string;
  block?: number;
  method: string;
  commit: string;
  txs: Record<string, { hash: string; explorer: string | null; gasUsed?: string; contract?: Address }>;
}

export function loadDeploymentFile(): DeploymentFile {
  if (!existsSync(DEPLOYMENTS_FILE)) throw new Error(`no ${DEPLOYMENTS_FILE}: run pnpm --filter ebb-scripts deploy`);
  const d = readJson<DeploymentFile>(DEPLOYMENTS_FILE);
  if (!d.settlement || !d.settlement2 || !d.qUSD || !d.qETH || !d.amm)
    throw new Error(`${DEPLOYMENTS_FILE} is incomplete`);
  return d;
}

export function gitCommit(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

export function timestampTag(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, "-").replace(/-\d{3}Z$/, "Z");
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function log(line = ""): void {
  console.log(line);
}

export function step(title: string): void {
  console.log(`\n== ${title}`);
}

/** Format a base-unit amount with `decimals` (trailing zeros trimmed). */
export function fmt(v: bigint, decimals: number, maxFrac = 6): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = a / base;
  let frac = (a % base).toString().padStart(decimals, "0").slice(0, maxFrac).replace(/0+$/, "");
  if (frac === "") frac = "0";
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${frac === "0" ? "" : `.${frac}`}`;
}

export const qor = (uqor: bigint) => `${fmt(uqor, 6, 4)} QOR`;
