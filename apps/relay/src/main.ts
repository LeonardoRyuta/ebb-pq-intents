// SPDX-License-Identifier: MIT
/** Relay entry point: wires the real chain, store, indexer, submitter and HTTP server. */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  budgetFor,
  createEbbPublicClient,
  createEbbWalletClient,
  EBB_SETTLEMENT_ABI,
  type EbbNetwork,
  QORE_TESTNET,
} from "@ebb/sdk";
import { loadAccount, WindowManager } from "@ebb/sdk/node";
import { privateKeyToAccount } from "viem/accounts";
import { type ActionSubmitter, SettlementActions } from "./actions.js";
import { buildApp } from "./app.js";
import { ViemRelayChain } from "./chain.js";
import { loadConfig } from "./config.js";
import { Indexer } from "./indexer.js";
import { KeyCache } from "./keys.js";
import { WindowedSender } from "./sender.js";
import { SseHub } from "./sse.js";
import { RelayStore } from "./store.js";
import { ViemTxChain } from "./txchain.js";
import { Validator } from "./validate.js";

const GWEI = 1_000_000_000n;

async function main(): Promise<void> {
  const cfg = loadConfig();
  const network: EbbNetwork = { ...QORE_TESTNET, evmRpc: cfg.rpc, rest: cfg.rest };
  if (cfg.dbPath !== ":memory:") mkdirSync(dirname(cfg.dbPath), { recursive: true });
  const store = new RelayStore(cfg.dbPath);
  const hub = new SseHub();
  const publicClient = createEbbPublicClient({ network });
  const now = () => Math.floor(Date.now() / 1000);

  const logger = {
    level: cfg.logLevel,
    redact: { paths: ["req.headers.authorization", "headers.authorization"], censor: "[redacted]" },
  };

  let validator: Validator | undefined;
  let indexer: Indexer | undefined;
  let actions: ActionSubmitter | undefined;
  let sender: WindowedSender | undefined;
  const notes: string[] = [];

  if (cfg.settlement) {
    const chain = new ViemRelayChain(publicClient, cfg.settlement);
    const keys = new KeyCache(chain.keyStatus);
    validator = new Validator({
      chain,
      keys,
      domain: { chainId: network.chainId, settlement: cfg.settlement },
      cosmosChainId: network.cosmosChainId,
      now,
      isDuplicate: (h) => store.hasOrder(h),
    });
    indexer = new Indexer({
      chain,
      store,
      hub,
      now,
      ...(cfg.startBlock !== undefined ? { startBlock: cfg.startBlock } : {}),
      log: (msg, data) => process.stderr.write(`${JSON.stringify({ level: "warn", msg, ...data })}\n`),
    });

    try {
      const account = await loadAccount(cfg.relayAccount);
      const wallet = createEbbWalletClient(privateKeyToAccount(account.evmPrivateKey), { network });
      const maxFee = cfg.window.maxFeeGwei * GWEI;
      const wm = WindowManager.forAccount(account.unified, {
        publicClient,
        network,
        defaults: {
          blocks: cfg.window.blocks,
          maxTxs: cfg.window.maxTxs,
          maxValueUqor: budgetFor(cfg.window.maxGas, maxFee) * BigInt(cfg.window.maxTxs),
          allowedTargets: [cfg.settlement],
        },
      });
      sender = new WindowedSender({
        window: wm,
        chain: new ViemTxChain(publicClient, wallet),
        abi: EBB_SETTLEMENT_ABI,
        maxGas: cfg.window.maxGas,
        policy: { minBlocks: 100, minTxs: 2, valueMultiplier: 2n, targets: [cfg.settlement] },
        onEvent: (e) => {
          if (e.kind === "window" || e.kind === "error") {
            hub.broadcast("window", {
              source: "relay",
              ts: Date.now(),
              kind: e.kind,
              message: e.message,
              details: e.details,
            });
          }
        },
      });
      actions = new SettlementActions(sender, cfg.settlement);
      notes.push(`relaying actions from ${account.evm} (window scoped to [settlement])`);
    } catch (e) {
      notes.push(`/relay/* disabled: ${(e as Error).message}`);
    }
  } else {
    notes.push(
      "no settlement address (EBB_SETTLEMENT or deployments/9800.json): order intake and indexer disabled",
    );
  }

  const app = await buildApp({
    store,
    hub,
    config: {
      chainId: network.chainId,
      cosmosChainId: network.cosmosChainId,
      settlement: cfg.settlement ?? null,
      tokens: { qUSD: cfg.tokens.qUSD ?? null, qETH: cfg.tokens.qETH ?? null },
      amm: cfg.amm ?? null,
      rpc: cfg.rpc,
    },
    ...(validator ? { validator } : {}),
    ...(actions ? { actions } : {}),
    ...(cfg.solverToken ? { solverToken: cfg.solverToken } : {}),
    ...(indexer ? { indexerStatus: () => (indexer as Indexer).status() } : {}),
    lcdUpstream: cfg.rest,
    corsOrigins: cfg.corsOrigins,
    now,
    logger,
  });
  for (const n of notes) app.log.info(n);
  if (!cfg.solverToken) app.log.warn("EBB_SOLVER_TOKEN unset: POST /solver/log is disabled");

  indexer?.start();
  await app.listen({ host: cfg.host, port: cfg.port });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, "shutting down");
    indexer?.stop();
    hub.close();
    await app.close();
    await sender?.drain();
    store.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((e: unknown) => {
  process.stderr.write(`relay failed to start: ${(e as Error).message}\n`);
  process.exit(1);
});
