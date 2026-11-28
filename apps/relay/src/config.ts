// SPDX-License-Identifier: MIT
/** Relay configuration from the environment. Secrets (the solver token) are never logged. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Address, canonicalAddress, QORE_TESTNET } from "@ebb/sdk";
import { loadDeployments } from "@ebb/sdk/node";

export interface RelayConfig {
  host: string;
  port: number;
  rpc: string;
  rest: string;
  dbPath: string;
  corsOrigins: string[];
  solverToken: string | undefined;
  /** Name of the submitter account in ~/.config/ebb (`<name>.env`). */
  relayAccount: string;
  settlement: Address | undefined;
  amm: Address | undefined;
  tokens: { qUSD: Address | undefined; qETH: Address | undefined };
  startBlock: bigint | undefined;
  logLevel: string;
  window: { blocks: number; maxTxs: number; maxGas: bigint; maxFeeGwei: bigint };
}

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");

function int(env: NodeJS.ProcessEnv, key: string, def: number, min: number, max: number): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return def;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new Error(`${key} must be an integer in [${min}, ${max}]`);
  return n;
}

function optAddress(v: string | undefined, key: string): Address | undefined {
  return v ? canonicalAddress(v, key) : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig {
  const deployments = loadDeployments(
    QORE_TESTNET.chainId,
    env.EBB_DEPLOYMENTS ? { path: env.EBB_DEPLOYMENTS } : {},
  );
  const token = env.EBB_SOLVER_TOKEN?.trim();
  if (token !== undefined && token !== "" && token.length < 16) {
    throw new Error("EBB_SOLVER_TOKEN must be at least 16 characters");
  }
  const start = env.EBB_START_BLOCK?.trim();
  return {
    host: env.EBB_RELAY_HOST?.trim() || "127.0.0.1",
    port: int(env, "EBB_RELAY_PORT", 8787, 0, 65535),
    rpc: env.EBB_RPC?.trim() || QORE_TESTNET.evmRpc,
    rest: env.EBB_REST?.trim() || QORE_TESTNET.rest,
    dbPath: env.EBB_RELAY_DB?.trim() || join(PKG_DIR, "data", "relay.sqlite"),
    corsOrigins: (env.EBB_CORS_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    solverToken: token || undefined,
    relayAccount: env.EBB_RELAY_ACCOUNT?.trim() || "relay",
    settlement: optAddress(env.EBB_SETTLEMENT, "EBB_SETTLEMENT") ?? deployments?.settlement,
    amm: optAddress(env.EBB_AMM, "EBB_AMM") ?? deployments?.amm,
    tokens: {
      qUSD: optAddress(env.EBB_TOKEN_QUSD, "EBB_TOKEN_QUSD") ?? deployments?.tokens.qUSD,
      qETH: optAddress(env.EBB_TOKEN_QETH, "EBB_TOKEN_QETH") ?? deployments?.tokens.qETH,
    },
    startBlock: start && /^[0-9]+$/.test(start) ? BigInt(start) : undefined,
    logLevel: env.EBB_LOG_LEVEL?.trim() || "info",
    window: {
      blocks: int(env, "EBB_RELAY_WINDOW_BLOCKS", 3600, 200, 17_280),
      maxTxs: int(env, "EBB_RELAY_WINDOW_TXS", 100, 5, 1000),
      maxGas: 1_500_000n,
      maxFeeGwei: BigInt(int(env, "EBB_MAX_FEE_GWEI", 150, 1, 10_000)),
    },
  };
}
