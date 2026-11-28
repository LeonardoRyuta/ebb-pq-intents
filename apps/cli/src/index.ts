#!/usr/bin/env node
// SPDX-License-Identifier: MIT
/** `ebb`: maker/operator CLI for Ebb on QoreChain testnet. */
import { Command } from "commander";
import { registerCommands } from "./commands.js";

const program = new Command()
  .name("ebb")
  .description("Ebb: post-quantum (ML-DSA-87) Dutch-auction intents on QoreChain testnet")
  .version("0.1.0")
  .option("--rpc <url>", "EVM JSON-RPC (default https://evm-testnet.qore.host)")
  .option("--deployments <file>", "deployments JSON (default: nearest deployments/9800.json)")
  .option("--settlement <addr>", "EbbSettlement address (overrides deployments / $EBB_SETTLEMENT)")
  .option("--json", "machine-readable output")
  .showHelpAfterError();

registerCommands(program);

program.parseAsync(process.argv).catch((err: unknown) => {
  // Errors never contain secrets: accounts only ever expose addresses.
  process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
