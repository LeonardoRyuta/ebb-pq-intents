// SPDX-License-Identifier: MIT
/**
 * `pnpm --filter ebb-scripts status`: public state of every actor: QOR balance, EOA token balances, internal
 * settlement balances and window. Also checks that the SDK's `loadDeployments(9800)` reads deployments/9800.json.
 */
import { readTokenBalance } from "@ebb/sdk";
import { loadDeployments } from "@ebb/sdk/node";
import { loadActors } from "./lib/accounts.js";
import { DEPLOYMENTS_FILE, fmt, loadDeploymentFile, log, publicClient, qor } from "./lib/common.js";
import { Actor } from "./lib/evm.js";
import { bankBalance } from "./lib/native.js";
import { EbbSettlementClient } from "@ebb/sdk";

async function main(): Promise<void> {
  const d = loadDeploymentFile();
  const sdk = loadDeployments(9800, { path: DEPLOYMENTS_FILE });
  if (!sdk || sdk.settlement !== d.settlement || sdk.amm !== d.amm || sdk.tokens.qUSD !== d.qUSD || sdk.tokens.qETH !== d.qETH)
    throw new Error("loadDeployments(9800) does not match deployments/9800.json");
  log(`loadDeployments(9800) OK: settlement ${sdk.settlement}, qUSD ${sdk.tokens.qUSD}, qETH ${sdk.tokens.qETH}, amm ${sdk.amm}`);
  const pc = publicClient();
  const s = new EbbSettlementClient({ address: d.settlement, publicClient: pc });
  const actors = await loadActors();
  log("\nactor     QOR          EOA qUSD     EOA qETH   int qUSD     int qETH   window");
  for (const [name, acc] of Object.entries(actors)) {
    const w = await Actor.fromAccount(acc).wm!.status();
    const row = [
      name.padEnd(9),
      qor(await bankBalance(acc.cosmos)).padEnd(12),
      fmt(await readTokenBalance(pc, d.qUSD, acc.evm), 6, 2).padStart(12),
      fmt(await readTokenBalance(pc, d.qETH, acc.evm), 18, 4).padStart(12),
      fmt(await s.balanceOf(acc.evm, d.qUSD), 6, 2).padStart(10),
      fmt(await s.balanceOf(acc.evm, d.qETH), 18, 4).padStart(12),
      w.live ? `live ${w.remainingTxs} txs ${w.allowedTargets.length ? `[${w.allowedTargets.length} targets]` : "unscoped"}` : "none",
    ];
    log(row.join(" "));
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
