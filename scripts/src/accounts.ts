// SPDX-License-Identifier: MIT
/**
 * `pnpm --filter ebb-scripts accounts`: idempotent account setup on qorechain-diana.
 *  1. deployer.env from the R8 spike account (copied file-to-file, never printed); check the derived addresses.
 *  2. generateAccount for every actor that has no file yet.
 *  3. fund the under-funded actors from the deployer in ONE hybrid-signed native tx (one MsgSend each).
 *  4. ensureRegistered (never a blind re-register), then check pqcKeyStatus.possessionProven on the EVM side.
 * Writes public data only to deployments/accounts.json.
 */
import { readKeyStatus } from "@ebb/sdk";
import { accountPath, ensureRegistered, generateAccount, loadAccount } from "@ebb/sdk/node";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ACTOR_NAMES, ACTORS, importDeployerFromSpike, loadDeployer } from "./lib/accounts.js";
import { DEPLOYMENTS_DIR, explorer, log, publicClient, qor, sleep, step, writeJson } from "./lib/common.js";
import { bankBalance, bankMultiSend } from "./lib/native.js";

async function main(): Promise<void> {
  step("deployer");
  const imp = importDeployerFromSpike();
  const deployer = await loadDeployer();
  log(`  deployer.env ${imp}; derives ${deployer.evm} / ${deployer.cosmos} (matches R8)`);
  const depBal0 = await bankBalance(deployer.cosmos);
  log(`  balance ${qor(depBal0)}`);

  step("generate accounts");
  for (const n of ACTOR_NAMES) {
    if (existsSync(accountPath(n))) {
      log(`  ${n}: exists`);
      continue;
    }
    const g = await generateAccount(n);
    log(`  ${n}: created ${g.evm} / ${g.cosmos}`);
  }
  const accs = Object.fromEntries(await Promise.all(ACTOR_NAMES.map(async (n) => [n, await loadAccount(n)] as const)));

  step("fund");
  const sends: { to: string; uqor: bigint; name: string }[] = [];
  for (const n of ACTOR_NAMES) {
    const a = accs[n]!;
    const bal = await bankBalance(a.cosmos);
    const target = ACTORS[n];
    // Top up only accounts well below target (re-runs do not re-fund).
    if (bal < target / 2n) sends.push({ to: a.cosmos, uqor: target - bal, name: n });
    else log(`  ${n}: ${qor(bal)} (no top-up)`);
  }
  let fundTx: { hash: string; explorer: string | null; gasUsed?: string } | undefined;
  if (sends.length > 0) {
    const total = sends.reduce((s, x) => s + x.uqor, 0n);
    if (depBal0 - total < 40_000_000n) throw new Error(`funding ${qor(total)} would leave the deployer under 40 QOR`);
    const r = await bankMultiSend(deployer, sends);
    fundTx = { hash: r.txHash, explorer: explorer(r.txHash), gasUsed: r.gasUsed?.toString() };
    log(`  funded ${sends.map((s) => `${s.name}=${qor(s.uqor)}`).join(", ")} in ${r.txHash} (gas ${r.gasUsed})`);
    await sleep(3000);
  }

  step("register ML-DSA-87 keys");
  const pc = publicClient();
  const out: Record<string, unknown> = {};
  for (const n of ["deployer", ...ACTOR_NAMES] as const) {
    const a = n === "deployer" ? deployer : accs[n]!;
    const r = await ensureRegistered(a);
    let st = await readKeyStatus(pc, a.evm);
    for (let i = 0; !st.possessionProven && i < 10; i++) {
      await sleep(1500);
      st = await readKeyStatus(pc, a.evm);
    }
    const reg = r as { alreadyRegistered?: boolean; txHash?: string; transactionHash?: string };
    const txHash = reg.txHash ?? reg.transactionHash;
    log(
      `  ${n}: ${reg.alreadyRegistered ? "already registered" : `registered ${txHash ?? ""}`}; pqcKeyStatus registered=${st.registered} alg=${st.algorithmId} possessionProven=${st.possessionProven} usable=${st.usable}`,
    );
    if (!st.usable) throw new Error(`${n}: key not usable on chain`);
    out[n] = {
      evm: a.evm,
      cosmos: a.cosmos,
      pqcPubDigest: st.keyHash, // keccak256(registered ML-DSA-87 pubkey) = the contract's approval cache tag
      possessionProven: st.possessionProven,
      registration: reg.alreadyRegistered ? "pre-existing" : { txHash, explorer: explorer(txHash) },
      balanceUqor: (await bankBalance(a.cosmos)).toString(),
    };
  }
  writeJson(join(DEPLOYMENTS_DIR, "accounts.json"), {
    network: "qorechain-diana",
    chainId: 9800,
    updatedAt: new Date().toISOString(),
    fundingTx: fundTx ?? null,
    accounts: out,
  });
  log(`\nwrote deployments/accounts.json`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
