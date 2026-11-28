// SPDX-License-Identifier: MIT
/** Solver configuration: CLI flags override environment variables override defaults. */
import { parseArgs } from "node:util";
import { type Address, canonicalAddress, QORE_TESTNET } from "@ebb/sdk";
import { loadDeployments } from "@ebb/sdk/node";
import { parseUnits } from "viem";

export interface CliConfig {
  account: string;
  relay: string;
  rpc: string;
  rest: string;
  solverToken: string | undefined;
  settlement: Address | undefined;
  amm: Address | undefined;
  tokens: { qUSD: Address | undefined; qETH: Address | undefined };
  minProfitBps: number;
  inclusionDelaySec: number;
  intervalMs: number;
  rebalance: boolean;
  dryRun: boolean;
  qorPriceQusd: bigint;
  maxBatch: number;
  badBlocks: number;
  window: { blocks: number; maxTxs: number; avgGasPerTx: bigint; maxFeeGwei: bigint };
  logLevel: string;
}

/** Default margins per demo account, so two instances race with different appetites. */
export const DEFAULT_THRESHOLDS: Readonly<Record<string, number>> = { solver1: 20, solver2: 60 };

export const USAGE = `usage: pnpm --filter solver start --account <name> [options]

  --account <name>        account file ~/.config/ebb/<name>.env (default solver1)
  --relay <url>           relay base URL (env EBB_RELAY, default http://localhost:8787)
  --min-profit-bps <n>    fill only above this margin over what is owed (solver1: 20, solver2: 60, else 30)
  --inclusion-delay <s>   expected seconds until inclusion (default 3 ≈ 2 blocks)
  --interval-ms <ms>      tick interval (default 1500 ≈ 1 block)
  --qor-price <qUSD>      QOR price in qUSD, to price gas (default 1)
  --max-batch <n>         fills per fillBatch tx, 1..10 (default 10)
  --bad-blocks <n>        ignore an order this many blocks after a revert (default 20)
  --window-blocks <n>     blocks per EVM window (default 3600 ≈ 87 min)
  --window-txs <n>        txs per EVM window (default 200)
  --max-fee-gwei <n>      fee cap used to size the window budget (default 150)
  --no-rebalance          do not swap fill proceeds back on the AMM
  --dry-run               quote and log only; never sends a tx or opens a window
`;

function num(v: string | undefined, def: number, min: number, max: number, name: string): number {
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new Error(`${name} must be an integer in [${min}, ${max}]`);
  return n;
}

const optAddr = (v: string | undefined, name: string): Address | undefined =>
  v ? canonicalAddress(v, name) : undefined;

export function parseConfig(argv: string[], env: NodeJS.ProcessEnv = process.env): CliConfig {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      account: { type: "string" },
      relay: { type: "string" },
      "min-profit-bps": { type: "string" },
      "inclusion-delay": { type: "string" },
      "interval-ms": { type: "string" },
      "qor-price": { type: "string" },
      "max-batch": { type: "string" },
      "bad-blocks": { type: "string" },
      "window-blocks": { type: "string" },
      "window-txs": { type: "string" },
      "max-fee-gwei": { type: "string" },
      "no-rebalance": { type: "boolean" },
      "dry-run": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) throw new HelpRequested();
  const account = values.account ?? env.EBB_SOLVER_ACCOUNT ?? "solver1";
  const deployments = loadDeployments(
    QORE_TESTNET.chainId,
    env.EBB_DEPLOYMENTS ? { path: env.EBB_DEPLOYMENTS } : {},
  );
  const price = values["qor-price"] ?? env.EBB_QOR_PRICE_QUSD ?? "1";
  if (!/^[0-9]+(\.[0-9]{1,6})?$/.test(price))
    throw new Error("--qor-price must be a decimal with ≤ 6 places");
  return {
    account,
    relay: (values.relay ?? env.EBB_RELAY ?? "http://localhost:8787").replace(/\/$/, ""),
    rpc: env.EBB_RPC?.trim() || QORE_TESTNET.evmRpc,
    rest: env.EBB_REST?.trim() || QORE_TESTNET.rest,
    solverToken: env.EBB_SOLVER_TOKEN?.trim() || undefined,
    settlement: optAddr(env.EBB_SETTLEMENT, "EBB_SETTLEMENT") ?? deployments?.settlement,
    amm: optAddr(env.EBB_AMM, "EBB_AMM") ?? deployments?.amm,
    tokens: {
      qUSD: optAddr(env.EBB_TOKEN_QUSD, "EBB_TOKEN_QUSD") ?? deployments?.tokens.qUSD,
      qETH: optAddr(env.EBB_TOKEN_QETH, "EBB_TOKEN_QETH") ?? deployments?.tokens.qETH,
    },
    minProfitBps: num(
      values["min-profit-bps"],
      DEFAULT_THRESHOLDS[account] ?? 30,
      0,
      10_000,
      "--min-profit-bps",
    ),
    inclusionDelaySec: num(values["inclusion-delay"], 3, 0, 120, "--inclusion-delay"),
    intervalMs: num(values["interval-ms"], 1500, 200, 60_000, "--interval-ms"),
    rebalance: values["no-rebalance"] !== true,
    dryRun: values["dry-run"] === true,
    qorPriceQusd: parseUnits(price, 6),
    maxBatch: num(values["max-batch"], 10, 1, 10, "--max-batch"),
    badBlocks: num(values["bad-blocks"], 20, 1, 10_000, "--bad-blocks"),
    window: {
      blocks: num(values["window-blocks"], 3600, 300, 17_280, "--window-blocks"),
      maxTxs: num(values["window-txs"], 200, 10, 1000, "--window-txs"),
      avgGasPerTx: 1_500_000n,
      maxFeeGwei: BigInt(num(values["max-fee-gwei"], 150, 1, 10_000, "--max-fee-gwei")),
    },
    logLevel: env.EBB_LOG_LEVEL?.trim() || "info",
  };
}

export class HelpRequested extends Error {
  override readonly name = "HelpRequested";
}
