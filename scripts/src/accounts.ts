// SPDX-License-Identifier: MIT
/**
 * `pnpm --filter ebb-scripts accounts [--check]`: idempotent account setup on qorechain-diana.
 *  1. Deployer: use `~/.config/ebb/deployer.env` if it exists (whatever its address). Otherwise generate one,
 *     print its 0x and qor1 addresses and exit: fund the qor1 address from the faucet, then re-run.
 *  2. generateAccount for every actor that has no file yet.
 *  3. Fund the under-funded actors from the deployer in ONE hybrid-signed native tx (one MsgSend each).
 *  4. ensureRegistered (never a blind re-register), then check pqcKeyStatus.possessionProven on the EVM side.
 * Writes public data only to deployments/accounts.json.
 *
 * `--check` is read-only: it never creates files or sends a transaction, and only reports what a real run
 * would do.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readKeyStatus } from "@ebb/sdk";
import { accountPath, type EbbAccount, ensureRegistered, generateAccount, loadAccount, pqcAccountStatus } from "@ebb/sdk/node";
import {
  ACTOR_NAMES,
  ACTORS,
  DEPLOYER_RESERVE,
  ensureDeployerFile,
  FAUCET_URL,
  FUNDING_TOTAL,
  loadDeployer,
} from "./lib/accounts.js";
import { DEPLOYMENTS_DIR, explorer, log, publicClient, qor, sleep, step, writeJson } from "./lib/common.js";
import { bankBalance, bankMultiSend } from "./lib/native.js";

const CHECK = process.argv.includes("--check");

function fundMe(evm: string, cosmos: string, have: bigint): void {
  log(`\n  Fund the deployer before continuing:`);
  log(`    0x   ${evm}`);
  log(`    qor1 ${cosmos}`);
  log(`  Claim testnet QOR at ${FAUCET_URL} using the qor1 address (the faucet takes qor1 only).`);
  log(`  It needs at least ${qor(FUNDING_TOTAL + DEPLOYER_RESERVE)} (${qor(FUNDING_TOTAL)} for the actors + ${qor(DEPLOYER_RESERVE)} kept for deploys); it has ${qor(have)}.`);
  log(`  Then re-run: pnpm --filter ebb-scripts accounts`);
}

async function main(): Promise<void> {
  step(CHECK ? "deployer (read-only check)" : "deployer");
  if (CHECK && !existsSync(accountPath("deployer"))) {
    log("  no deployer.env yet: a real run would generate one and ask you to fund it");
    process.exitCode = 2;
    return;
  }
  const created = CHECK ? { created: false } : await ensureDeployerFile();
  const deployer = await loadDeployer();
  log(`  deployer.env ${created.created ? "CREATED" : "exists"}: ${deployer.evm} / ${deployer.cosmos}`);
  const depBal0 = await bankBalance(deployer.cosmos);
  log(`  balance ${qor(depBal0)}`);

  // Accounts that still need QOR from the deployer.
  const present = ACTOR_NAMES.filter((n) => existsSync(accountPath(n)));
  const missing = ACTOR_NAMES.filter((n) => !present.includes(n));
  const balances: Record<string, bigint> = {};
  for (const n of present) balances[n] = await bankBalance((await loadAccount(n)).cosmos);
  const needFunding = ACTOR_NAMES.filter((n) => (balances[n] ?? 0n) < ACTORS[n] / 2n);
  const fundingNeeded = needFunding.reduce((s, n) => s + ACTORS[n] - (balances[n] ?? 0n), 0n);

  if (depBal0 === 0n || (needFunding.length > 0 && depBal0 < fundingNeeded + DEPLOYER_RESERVE)) {
    fundMe(deployer.evm, deployer.cosmos, depBal0);
    if (CHECK) process.exitCode = 2;
    return;
  }

  if (CHECK) {
    step("read-only check");
    const problems: string[] = [];
    if (missing.length) problems.push(`missing account files: ${missing.join(", ")}`);
    if (needFunding.length) problems.push(`would fund: ${needFunding.join(", ")} (${qor(fundingNeeded)})`);
    const pc = publicClient();
    for (const n of ["deployer", ...present] as const) {
      const a = n === "deployer" ? deployer : await loadAccount(n);
      const rest = await pqcAccountStatus(a);
      const st = await readKeyStatus(pc, a.evm);
      const ok = rest.registered && rest.matchesLocalKey === true && st.usable;
      log(`  ${n.padEnd(9)} ${a.evm}  ${qor(n === "deployer" ? depBal0 : (balances[n] ?? 0n)).padEnd(12)} registered=${rest.registered} matchesLocalKey=${rest.matchesLocalKey} possessionProven=${st.possessionProven} usable=${st.usable}`);
      if (!ok) problems.push(`${n}: ${rest.registered ? (rest.matchesLocalKey === false ? "a DIFFERENT key is registered" : "key not usable") : "would register"}`);
    }
    if (problems.length === 0) log("\n  all accounts present/registered (nothing to do; no transaction sent)");
    else {
      log(`\n  a real run would act on: ${problems.join("; ")}`);
      process.exitCode = 1;
    }
    return;
  }

  // The deployer pays the actors' registrations indirectly (it funds them), so register it first.
  step("register the deployer's ML-DSA-87 key");
  await registerAndCheck("deployer", deployer);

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
    // Top up only accounts well below target (re-runs do not re-fund).
    if (bal < ACTORS[n] / 2n) sends.push({ to: a.cosmos, uqor: ACTORS[n] - bal, name: n });
    else log(`  ${n}: ${qor(bal)} (no top-up)`);
  }
  let fundTx: { hash: string; explorer: string | null; gasUsed?: string } | undefined;
  if (sends.length > 0) {
    const total = sends.reduce((s, x) => s + x.uqor, 0n);
    const depBal = await bankBalance(deployer.cosmos);
    if (depBal - total < DEPLOYER_RESERVE) {
      fundMe(deployer.evm, deployer.cosmos, depBal);
      return;
    }
    const r = await bankMultiSend(deployer, sends);
    fundTx = { hash: r.txHash, explorer: explorer(r.txHash), gasUsed: r.gasUsed?.toString() };
    log(`  funded ${sends.map((s) => `${s.name}=${qor(s.uqor)}`).join(", ")} in ${r.txHash} (gas ${r.gasUsed})`);
    await sleep(3000);
  }

  step("register ML-DSA-87 keys");
  const out: Record<string, unknown> = { deployer: await registerAndCheck("deployer", deployer) };
  for (const n of ACTOR_NAMES) out[n] = await registerAndCheck(n, accs[n]!);
  writeJson(join(DEPLOYMENTS_DIR, "accounts.json"), {
    network: "qorechain-diana",
    chainId: 9800,
    updatedAt: new Date().toISOString(),
    fundingTx: fundTx ?? null,
    accounts: out,
  });
  log("\nwrote deployments/accounts.json");
}

async function registerAndCheck(n: string, a: EbbAccount): Promise<Record<string, unknown>> {
  const pc = publicClient();
  const r = await ensureRegistered(a);
  let st = await readKeyStatus(pc, a.evm);
  for (let i = 0; !st.possessionProven && i < 10; i++) {
    await sleep(1500);
    st = await readKeyStatus(pc, a.evm);
  }
  const txHash = r.txHash;
  log(
    `  ${n}: ${r.alreadyRegistered ? "already registered" : `registered ${txHash ?? ""}`}; pqcKeyStatus registered=${st.registered} alg=${st.algorithmId} possessionProven=${st.possessionProven} usable=${st.usable}`,
  );
  if (!st.usable) throw new Error(`${n}: key not usable on chain`);
  return {
    evm: a.evm,
    cosmos: a.cosmos,
    pqcPubDigest: st.keyHash, // keccak256(registered ML-DSA-87 pubkey) = the contract's approval cache tag
    possessionProven: st.possessionProven,
    registration: r.alreadyRegistered ? "pre-existing" : { txHash, explorer: explorer(txHash) },
    balanceUqor: (await bankBalance(a.cosmos)).toString(),
  };
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
