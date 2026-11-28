// SPDX-License-Identifier: MIT
/** `pnpm --filter solver start --account solver1`: the long-running solver bot. */
import {
  budgetFor,
  createEbbPublicClient,
  createEbbWalletClient,
  EBB_SETTLEMENT_ABI,
  type EbbNetwork,
  QORE_TESTNET,
} from "@ebb/sdk";
import { loadAccount, WindowManager } from "@ebb/sdk/node";
import pino from "pino";
import { privateKeyToAccount } from "viem/accounts";
import { HelpRequested, parseConfig, USAGE } from "./config.js";
import { HEARTBEAT_INTERVAL_MS, windowHeartbeatDetails } from "./heartbeat.js";
import { ViemMarket } from "./market.js";
import { RelayClient, type SolverLogEntry } from "./relay.js";
import { WindowedSender } from "./sender.js";
import { defaultConfig, Solver } from "./solver.js";
import { ViemTxChain } from "./txchain.js";

const GWEI = 1_000_000_000n;
const bigintSafe = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x)));

async function main(): Promise<void> {
  const argv = process.argv.slice(2).filter((a) => a !== "--");
  let cfg: ReturnType<typeof parseConfig>;
  try {
    cfg = parseConfig(argv);
  } catch (e) {
    if (e instanceof HelpRequested) {
      process.stdout.write(USAGE);
      return;
    }
    throw e;
  }
  const log = pino({ level: cfg.logLevel, base: { solver: cfg.account } });
  if (!cfg.settlement || !cfg.tokens.qUSD || !cfg.tokens.qETH) {
    throw new Error(
      "settlement/qUSD/qETH addresses unknown: deploy first (deployments/9800.json) or set EBB_SETTLEMENT, EBB_TOKEN_QUSD, EBB_TOKEN_QETH",
    );
  }
  if (!cfg.amm) log.warn("no MiniAMM address (EBB_AMM): cannot price fills, nothing will be filled");

  const network: EbbNetwork = { ...QORE_TESTNET, evmRpc: cfg.rpc, rest: cfg.rest };
  const publicClient = createEbbPublicClient({ network });
  const account = await loadAccount(cfg.account);
  log.info(
    { address: account.evm, relay: cfg.relay, minProfitBps: cfg.minProfitBps, dryRun: cfg.dryRun },
    "starting",
  );

  const relay = new RelayClient(cfg.relay, cfg.solverToken ? { token: cfg.solverToken } : {});
  if (!cfg.solverToken) log.warn("EBB_SOLVER_TOKEN unset: log lines are not pushed to the relay");
  const sink = (e: SolverLogEntry) => {
    log.info(bigintSafe(e) as object, e.kind);
    void relay.log(e);
  };

  const solverCfg = defaultConfig({
    name: cfg.account,
    address: account.evm,
    settlement: cfg.settlement,
    amm: cfg.amm,
    tokens: cfg.tokens,
    minProfitBps: cfg.minProfitBps,
    inclusionDelaySec: cfg.inclusionDelaySec,
    qorPriceQusd: cfg.qorPriceQusd,
    rebalance: cfg.rebalance && cfg.amm !== undefined,
    badBlocks: cfg.badBlocks,
    dryRun: cfg.dryRun,
    batch: { maxPerTx: cfg.maxBatch, maxGasPerTx: 20_000_000n, maxBodyBytes: 110_000 },
  });
  const targets = [cfg.settlement, cfg.amm, cfg.tokens.qUSD, cfg.tokens.qETH].filter(
    (t): t is `0x${string}` => t !== undefined,
  );

  const maxFee = cfg.window.maxFeeGwei * GWEI;
  // Built in dry-run too, but then only its read-only status() is used (heartbeats).
  const wm = WindowManager.forAccount(account.unified, {
    publicClient,
    network,
    defaults: {
      blocks: cfg.window.blocks,
      maxTxs: cfg.window.maxTxs,
      maxValueUqor: budgetFor(cfg.window.avgGasPerTx, maxFee) * BigInt(cfg.window.maxTxs),
      allowedTargets: targets,
    },
    log: (event, data) =>
      sink({ ts: Date.now(), solver: cfg.account, kind: "window", details: { event, ...data } }),
  });
  const heartbeat = async () => {
    try {
      const w = await wm.status();
      sink({ ts: Date.now(), solver: cfg.account, kind: "window", details: windowHeartbeatDetails(w) });
    } catch (e) {
      log.warn({ err: (e as Error).message }, "window status unavailable");
    }
  };
  let sender: WindowedSender | undefined;
  if (!cfg.dryRun) {
    const wallet = createEbbWalletClient(privateKeyToAccount(account.evmPrivateKey), { network });
    sender = new WindowedSender({
      window: wm,
      chain: new ViemTxChain(publicClient, wallet),
      abi: EBB_SETTLEMENT_ABI,
      policy: { minBlocks: 200, minTxs: 5, valueMultiplier: 3n, targets },
      onEvent: (e) =>
        sink({
          ts: Date.now(),
          solver: cfg.account,
          kind: e.kind === "error" ? "error" : "window",
          details: { message: e.message, ...e.details },
        }),
    });
  }

  const solver = new Solver(solverCfg, {
    market: new ViemMarket(publicClient, cfg.settlement, cfg.amm),
    book: () => relay.openOrders(),
    ...(sender ? { sender } : {}),
    log: sink,
  });

  const stop = new AbortController();
  void heartbeat();
  const heartbeatTimer = setInterval(() => void heartbeat(), HEARTBEAT_INTERVAL_MS);
  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, "stopping: finishing in-flight txs");
    stop.abort();
    clearInterval(heartbeatTimer);
    await solver.drain();
    log.info("stopped");
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await solver.ensureApprovals();
  void relay.subscribe((name) => {
    if (name === "order" || name === "fill" || name === "cancel" || name === "epoch") solver.poke();
  }, stop.signal);

  while (!stop.signal.aborted) {
    const started = Date.now();
    await solver.tick();
    while (!stop.signal.aborted && Date.now() - started < cfg.intervalMs && !solver.takeWake()) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

main().catch((e: unknown) => {
  process.stderr.write(`solver: ${(e as Error).message}\n`);
  process.exit(1);
});
