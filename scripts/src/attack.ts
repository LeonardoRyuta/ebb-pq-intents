// SPDX-License-Identifier: MIT
/**
 * `pnpm --filter ebb-scripts attack`: the Q-Day drill on qorechain-diana, against deployments/9800.json.
 *
 * Setup (before the "theft"): the victim opens an UNSCOPED window (the realistic worst case: a window is live
 * when the key leaks), deposits, and signs orders with its ML-DSA key; solver1 fills one of them.
 * Theft: the attacker gets the victim's secp256k1 private key ONLY. It cannot open a window (scenario 0), so it
 * rides the victim's open one. It also holds solver2's ECDSA key (scenario 9).
 * Every scenario is a real tx that reverts on chain (or an eth_call if a broadcast is impossible or would move
 * the victim's funds). The victim's internal balances must be unchanged afterwards. Then an honest fill settles.
 *
 * Output: deployments/attack-<timestamp>.json and deployments/attack-latest.json (rendered by the web console).
 */
import { type Address, newOrder, type SignedOrder, signOrder } from "@ebb/sdk";
import { loadAccount } from "@ebb/sdk/node";
import { join } from "node:path";
import { type AttackContext, freshUnregisteredAddress, runScenario, SCENARIO_ORDER, type ScenarioResult } from "./attack-lib.js";
import { DEPLOYMENTS_DIR, explorer, loadDeploymentFile, log, MAX_FEE_PER_GAS, publicClient, qor, sleep, step, timestampTag, writeJson } from "./lib/common.js";
import { allowance, balancesOf, enc, latestTimestamp, QETH, QUSD, settlementReader } from "./lib/ebb.js";
import { Actor } from "./lib/evm.js";
import { bankBalance } from "./lib/native.js";
import { budgetFor, EBB_TEST_TOKEN_ABI } from "@ebb/sdk";

async function main(): Promise<void> {
  const d = loadDeploymentFile();
  const S = settlementReader(d.settlement);
  const S2 = settlementReader(d.settlement2);
  const [vA, s1A, s2A, atkA] = await Promise.all(["victim", "solver1", "solver2", "attacker"].map((n) => loadAccount(n)));
  const victim = Actor.fromAccount(vA!);
  const solver1 = Actor.fromAccount(s1A!);
  const solver2 = Actor.fromAccount(s2A!);
  const qor0 = { victim: await bankBalance(vA!.cosmos), solver1: await bankBalance(s1A!.cosmos), solver2: await bankBalance(s2A!.cosmos) };
  const setupTxs: { step: string; hash: string; explorer: string | null; gasUsed?: string }[] = [];
  const note = (stepName: string, hash: string, gasUsed?: string) => setupTxs.push({ step: stepName, hash, explorer: explorer(hash), ...(gasUsed ? { gasUsed } : {}) });

  // ── setup, before the theft ───────────────────────────────────────────────
  step("setup: the victim opens an UNSCOPED window (the worst case the attacker will ride)");
  const VICTIM_TXS = 24;
  const per = budgetFor(600_000n, MAX_FEE_PER_GAS);
  const w = await victim.wm!.status();
  if (!(w.live && w.allowedTargets.length === 0 && !w.nativeOnly && w.remainingTxs >= BigInt(VICTIM_TXS) && w.remainingValue >= per * BigInt(VICTIM_TXS) && w.remainingBlocks > 300n)) {
    const o = await victim.wm!.open({ blocks: 1200, maxTxs: VICTIM_TXS + 2, maxValueUqor: per * BigInt(VICTIM_TXS + 2), allowedTargets: [] });
    note("victim window open (unscoped)", o.txHash);
    log(`  opened ${o.txHash}`);
  } else log("  reusing the live unscoped window");

  step("setup: victim approves and deposits 3 qETH + 2,000 qUSD");
  for (const tok of [d.qETH, d.qUSD]) {
    if ((await allowance(tok, victim.address, d.settlement)) < 10n ** 30n) {
      const r = await victim.send(`approve ${tok === d.qETH ? "qETH" : "qUSD"}`, { to: tok, data: enc.approve(d.settlement) });
      note("victim approve", r.hash, r.gasUsed);
    }
  }
  const r1 = await victim.send("deposit 3 qETH", { to: d.settlement, data: enc.deposit(d.qETH, 3n * QETH, victim.address) });
  note("victim deposit qETH", r1.hash, r1.gasUsed);
  const r2 = await victim.send("deposit 2,000 qUSD", { to: d.settlement, data: enc.deposit(d.qUSD, 2_000n * QUSD, victim.address) });
  note("victim deposit qUSD", r2.hash, r2.gasUsed);

  step("setup: victim signs orders with its ML-DSA-87 key");
  const signer = vA!.pqcSigner();
  const domain = { chainId: d.chainId, settlement: d.settlement };
  const epoch = await S.makerEpoch(victim.address);
  const now = await latestTimestamp();
  const unregistered = freshUnregisteredAddress();
  const base = { maker: victim.address, sellToken: d.qETH, buyToken: d.qUSD, epoch } as const;
  const orders = {
    filled: await signOrder(signer, domain, newOrder({ ...base, sellAmount: QETH / 2n, startBuyAmount: 1_550n * QUSD, endBuyAmount: 1_550n * QUSD, startTime: now, endTime: now, deadline: now + 3600 })),
    open: await signOrder(signer, domain, newOrder({ ...base, sellAmount: QETH, startBuyAmount: 3_300n * QUSD, endBuyAmount: 3_000n * QUSD, startTime: now, endTime: now + 1800, deadline: now + 3600 })),
    exclusive: await signOrder(signer, domain, newOrder({ ...base, sellAmount: QETH, startBuyAmount: 3_250n * QUSD, endBuyAmount: 3_000n * QUSD, startTime: now, endTime: now + 1800, deadline: now + 3600, exclusiveFiller: solver1.address, exclusivityEnd: now + 3600 })),
    unregisteredRecipient: await signOrder(signer, domain, newOrder({ ...base, sellAmount: QETH / 10n, startBuyAmount: 300n * QUSD, endBuyAmount: 300n * QUSD, startTime: now, endTime: now, deadline: now + 3600, recipient: unregistered })),
  } satisfies Record<string, SignedOrder>;
  for (const [k, o] of Object.entries(orders)) log(`  ${k}: ${o.orderHash}`);

  step("setup: solver1 fills the 'filled' order; solver2 gets its own scoped window");
  const targets: Address[] = [d.settlement, d.qUSD, d.qETH, d.amm];
  const ws1 = await solver1.ensureWindow({ targets, txs: 4, maxGas: 700_000n });
  if (ws1.txHash) note("solver1 window open", ws1.txHash);
  if ((await allowance(d.qUSD, solver1.address, d.settlement)) < 10n ** 30n) {
    const r = await solver1.send("solver1 approve qUSD", { to: d.qUSD, data: enc.approve(d.settlement) });
    note("solver1 approve qUSD", r.hash, r.gasUsed);
  }
  const rf = await solver1.send("fill victim order 'filled'", { to: d.settlement, data: enc.fill(orders.filled.order, orders.filled.signature, orders.filled.order.sellAmount) });
  note("solver1 fills the victim's 'filled' order", rf.hash, rf.gasUsed);
  const ws2 = await solver2.ensureWindow({ targets, txs: 3, maxGas: 700_000n });
  if (ws2.txHash) note("solver2 window open", ws2.txHash);
  if ((await allowance(d.qUSD, solver2.address, d.settlement)) < 10n ** 30n) {
    const r = await solver2.send("solver2 approve qUSD", { to: d.qUSD, data: enc.approve(d.settlement) });
    note("solver2 approve qUSD", r.hash, r.gasUsed);
  }

  await sleep(2000);
  const snap = async () => ({
    internal: await balancesOf(d, victim.address),
    internal2: await balancesOf(d, victim.address, d.settlement2),
    nonce: (await S.withdrawNonce(victim.address)).toString(),
    epoch: await S.makerEpoch(victim.address),
    cancelled: [await S.isCancelled(victim.address, orders.open.orderHash), await S.isCancelled(victim.address, orders.exclusive.orderHash)],
    settlementHolds: {
      qETH: (await publicClient().readContract({ address: d.qETH, abi: EBB_TEST_TOKEN_ABI, functionName: "balanceOf", args: [d.settlement] })).toString(),
      qUSD: (await publicClient().readContract({ address: d.qUSD, abi: EBB_TEST_TOKEN_ABI, functionName: "balanceOf", args: [d.settlement] })).toString(),
    },
    unregisteredCredit: (await S.balanceOf(unregistered, d.qUSD)).toString(),
  });
  const before = await snap();
  log(`  victim internal before the attacks: ${JSON.stringify(before.internal.internal)}`);

  // ── the theft ─────────────────────────────────────────────────────────────
  step("THEFT: the attacker now holds the victim's secp256k1 key (and solver2's), nothing else");
  const ctx: AttackContext = {
    d,
    victim: victim.address,
    victimEcdsaKey: vA!.evmPrivateKey,
    attackerTx: Actor.fromStolenKey("attacker(victim ECDSA)", vA!.evmPrivateKey),
    attackerOwn: atkA!,
    stolenSolver: Actor.fromStolenKey("attacker(solver2 ECDSA)", s2A!.evmPrivateKey),
    honestSolverActor: solver1,
    orders,
    unregistered,
  };

  const scenarios: ScenarioResult[] = [];
  for (const id of SCENARIO_ORDER) {
    log(`\n-- scenario ${id}`);
    let r: ScenarioResult | undefined;
    for (let attemptNo = 0; attemptNo < 2 && !r; attemptNo++) {
      try {
        r = await runScenario(id, ctx);
      } catch (e) {
        log(`  infrastructure error (${attemptNo === 0 ? "retrying" : "giving up"}): ${(e as Error).message.slice(0, 300)}`);
        if (attemptNo === 1) throw e;
        await sleep(4000);
      }
    }
    scenarios.push(r!);
    log(`  ${r!.result} ${r!.mode} ${r!.txHash ?? ""} ${r!.error ?? ""}`.slice(0, 600));
  }

  await sleep(2500);
  const after = await snap();
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const victimUnchanged = same(before.internal.internal, after.internal.internal) && same(before.internal2.internal, after.internal2.internal) && before.nonce === after.nonce && before.epoch === after.epoch && same(before.cancelled, after.cancelled);
  const tokensMoved =
    (BigInt(before.settlementHolds.qETH) > BigInt(after.settlementHolds.qETH) ? BigInt(before.settlementHolds.qETH) - BigInt(after.settlementHolds.qETH) : 0n) +
    (BigInt(before.settlementHolds.qUSD) > BigInt(after.settlementHolds.qUSD) ? BigInt(before.settlementHolds.qUSD) - BigInt(after.settlementHolds.qUSD) : 0n);
  log(`\nvictim internal after the attacks: ${JSON.stringify(after.internal.internal)} → ${victimUnchanged ? "UNCHANGED" : "CHANGED!"}`);
  if (!victimUnchanged) throw new Error("the victim's internal state changed during the attacks");
  if (tokensMoved !== 0n) throw new Error(`tokens left the settlement during the attacks: ${tokensMoved}`);

  step("honest fill: solver1 (the exclusive filler) fills the victim's exclusive order on the curve");
  const hf = await solver1.send("honest fill", { to: d.settlement, data: enc.fill(orders.exclusive.order, orders.exclusive.signature, orders.exclusive.order.sellAmount) });

  const refused = scenarios.filter((s) => s.result === "REFUSED").length;
  const out = {
    network: "qorechain-diana",
    chainId: d.chainId,
    settlement: d.settlement,
    settlement2: d.settlement2,
    attacker: atkA!.evm,
    stolenEcdsaFrom: { victim: victim.address, solver: solver2.address },
    victim: victim.address,
    ranAt: new Date().toISOString(),
    deploymentCommit: d.commit,
    setup: { victimWindow: "unscoped (worst case)", txs: setupTxs, orders: Object.fromEntries(Object.entries(orders).map(([k, o]) => [k, o.orderHash])), unregistered },
    scenarios,
    victimStateUnchanged: victimUnchanged,
    victimBefore: before,
    victimAfter: after,
    honestFill: { txHash: hf.hash, gasUsed: hf.gasUsed, explorer: hf.explorer, orderHash: orders.exclusive.orderHash, filler: solver1.address },
    summary: { refused, total: scenarios.length, tokensMoved: tokensMoved.toString() },
  };
  const tag = timestampTag();
  writeJson(join(DEPLOYMENTS_DIR, `attack-${tag}.json`), out);
  writeJson(join(DEPLOYMENTS_DIR, "attack-latest.json"), out);

  step("summary");
  log(`${"#".padEnd(4)} ${"scenario".padEnd(28)} ${"result".padEnd(9)} ${"mode".padEnd(8)} error`);
  for (const s of scenarios) log(`${s.n.padEnd(4)} ${s.id.padEnd(28)} ${s.result.padEnd(9)} ${s.mode.padEnd(8)} ${(s.error ?? "").split(" || ")[0]!.slice(0, 90)}`);
  log(`honest fill ${hf.hash} gas ${hf.gasUsed}`);
  log(`refused ${refused}/${scenarios.length}; tokens moved out of the settlement by attacks: ${tokensMoved}; victim internal state unchanged: ${victimUnchanged}`);
  const qor1 = { victim: await bankBalance(vA!.cosmos), solver1: await bankBalance(s1A!.cosmos), solver2: await bankBalance(s2A!.cosmos) };
  for (const k of Object.keys(qor0) as (keyof typeof qor0)[]) log(`  ${k} spent ${qor(qor0[k] - qor1[k])}`);
  log(`\nwrote deployments/attack-${tag}.json`);
}

main().catch((e) => {
  console.error(e instanceof Error ? (e.stack ?? e.message) : e);
  process.exit(1);
});
