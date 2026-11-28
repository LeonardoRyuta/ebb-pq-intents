// SPDX-License-Identifier: MIT
/**
 * `pnpm --filter ebb-scripts e2e`: the honest Ebb flow on qorechain-diana, against deployments/9800.json.
 *
 *  maker1  window [settlement, qETH]                  approve + deposit qETH
 *  maker1  signs orders with ML-DSA-87 (signOrder)    no window needed to sign
 *  solver1 window [settlement, qUSD, qETH, amm]       approvals, fills once the decayed price crosses the AMM quote
 *  relay   window [settlement]                        relays maker1's ML-DSA-signed cancel, withdraw and epoch bump
 *
 * Every step is logged with its tx hash to deployments/e2e-<timestamp>.json (and e2e-latest.json).
 */
import { type Address, decayedBuyAmount, type Hex, newOrder, type Order, signCancel, signEpoch, signOrder, signWithdraw } from "@ebb/sdk";
import { loadAccount } from "@ebb/sdk/node";
import { join } from "node:path";
import {
  DEPLOYMENTS_DIR,
  explorer,
  fmt,
  loadDeploymentFile,
  log,
  qor,
  sleep,
  step,
  timestampTag,
  writeJson,
} from "./lib/common.js";
import { allowance, ammQuote, balancesOf, enc, latestTimestamp, QETH, QUSD, settlementReader } from "./lib/ebb.js";
import { Actor, type TxRecord } from "./lib/evm.js";
import { bankBalance } from "./lib/native.js";

interface Step {
  step: string;
  actor: string;
  tx?: TxRecord;
  native?: { hash: string; explorer: string | null };
  note?: string;
}

async function main(): Promise<void> {
  const d = loadDeploymentFile();
  const steps: Step[] = [];
  const rec = (s: Step) => {
    steps.push(s);
    return s;
  };
  const [m1a, s1a, rla] = await Promise.all([loadAccount("maker1"), loadAccount("solver1"), loadAccount("relay")]);
  const maker1 = Actor.fromAccount(m1a);
  const solver1 = Actor.fromAccount(s1a);
  const relay = Actor.fromAccount(rla);
  const signer = m1a.pqcSigner();
  const domain = { chainId: d.chainId, settlement: d.settlement };
  const S = settlementReader(d.settlement);
  const qorBefore = {
    maker1: await bankBalance(m1a.cosmos),
    solver1: await bankBalance(s1a.cosmos),
    relay: await bankBalance(rla.cosmos),
  };
  const before = {
    maker1: await balancesOf(d, maker1.address),
    solver1: await balancesOf(d, solver1.address),
  };
  log(`settlement ${d.settlement}\nmaker1 ${maker1.address}\nsolver1 ${solver1.address}\nrelay ${relay.address}`);

  // ── maker1: scoped window, approve + deposit ──────────────────────────────
  step("maker1: window [settlement, qETH], approve + deposit 5 qETH");
  const DEPOSIT = 5n * QETH;
  const w1 = await maker1.ensureWindow({ targets: [d.settlement, d.qETH], txs: 2, maxGas: 200_000n });
  if (w1.txHash) rec({ step: "maker1 window open [settlement, qETH]", actor: "maker1", native: { hash: w1.txHash, explorer: explorer(w1.txHash) } });
  if ((await allowance(d.qETH, maker1.address, d.settlement)) < DEPOSIT)
    rec({ step: "maker1 approve qETH", actor: "maker1", tx: await maker1.send("approve qETH → settlement", { to: d.qETH, data: enc.approve(d.settlement) }) });
  rec({ step: "maker1 deposit 5 qETH", actor: "maker1", tx: await maker1.send("deposit 5 qETH", { to: d.settlement, data: enc.deposit(d.qETH, DEPOSIT, maker1.address) }) });

  // ── maker1 signs orders (ML-DSA-87) ───────────────────────────────────────
  step("maker1: sign orders with ML-DSA-87");
  const epoch = await S.makerEpoch(maker1.address);
  const now = await latestTimestamp();
  const base = { maker: maker1.address, sellToken: d.qETH, buyToken: d.qUSD, epoch } as const;
  const A = newOrder({ ...base, sellAmount: QETH, startBuyAmount: 3_400n * QUSD, endBuyAmount: 3_000n * QUSD, startTime: now, endTime: now + 90, deadline: now + 900 });
  const B = newOrder({ ...base, sellAmount: 2n * QETH, startBuyAmount: 6_300n * QUSD, endBuyAmount: 6_000n * QUSD, startTime: now, endTime: now + 600, deadline: now + 900, partiallyFillable: true });
  const C = newOrder({ ...base, sellAmount: QETH, startBuyAmount: 3_300n * QUSD, endBuyAmount: 3_000n * QUSD, startTime: now, endTime: now + 600, deadline: now + 900 });
  const D = newOrder({ ...base, sellAmount: QETH, startBuyAmount: 3_150n * QUSD, endBuyAmount: 3_000n * QUSD, startTime: now, endTime: now + 600, deadline: now + 900 });
  const [sA, sB, sC, sD] = await Promise.all([A, B, C, D].map((o) => signOrder(signer, domain, o)));
  for (const [n, s] of [["A (Dutch, full)", sA], ["B (partial)", sB], ["C (to cancel)", sC], ["D (stale epoch)", sD]] as const) {
    log(`  ${n}: ${s!.orderHash} sig ${(s!.signature.length - 2) / 2} B`);
    rec({ step: `sign order ${n}`, actor: "maker1", note: `orderHash ${s!.orderHash}` });
  }

  // ── solver1: scoped window + approvals ────────────────────────────────────
  step("solver1: window [settlement, qUSD, qETH, amm], approvals");
  const w2 = await solver1.ensureWindow({ targets: [d.settlement, d.qUSD, d.qETH, d.amm], txs: 10, maxGas: 700_000n });
  if (w2.txHash) rec({ step: "solver1 window open [settlement, qUSD, qETH, amm]", actor: "solver1", native: { hash: w2.txHash, explorer: explorer(w2.txHash) } });
  if ((await allowance(d.qUSD, solver1.address, d.settlement)) < 10n ** 30n)
    rec({ step: "solver1 approve qUSD → settlement", actor: "solver1", tx: await solver1.send("approve qUSD → settlement", { to: d.qUSD, data: enc.approve(d.settlement) }) });
  if ((await allowance(d.qETH, solver1.address, d.amm)) < 10n ** 30n)
    rec({ step: "solver1 approve qETH → amm", actor: "solver1", tx: await solver1.send("approve qETH → amm", { to: d.qETH, data: enc.approve(d.amm) }) });

  // ── fill A when the decayed price crosses the AMM ──────────────────────────
  step("solver1: wait for order A's price to cross the AMM quote, then fill (cold verify)");
  let crossed: { t: number; decayed: bigint; amm: bigint } | undefined;
  for (let i = 0; i < 120; i++) {
    const t = await latestTimestamp();
    const decayed = decayedBuyAmount(A, t + 2);
    const q = await ammQuote(d.amm, d.qETH, A.sellAmount);
    const target = (q * 998n) / 1000n; // keep 0.2% for gas and slippage
    if (i % 5 === 0) log(`  t+${t - now}s: order wants ${fmt(decayed, 6, 2)} qUSD, AMM pays ${fmt(q, 6, 2)}`);
    if (decayed <= target) {
      crossed = { t, decayed, amm: q };
      break;
    }
    await sleep(2000);
  }
  if (!crossed) throw new Error("order A never crossed the AMM price");
  log(`  crossed: order ${fmt(crossed.decayed, 6, 2)} <= AMM ${fmt(crossed.amm, 6, 2)} (-0.2%)`);
  const fillA = await solver1.send("fill A (cold: pqcKeyStatus + pqcVerify)", { to: d.settlement, data: enc.fill(A, sA!.signature, A.sellAmount) });
  rec({ step: "solver1 fill order A (cold verify)", actor: "solver1", tx: fillA, note: `decayed ${crossed.decayed} vs AMM ${crossed.amm}` });
  const swap = await solver1.send("swap 1 qETH → qUSD on MiniAMM", { to: d.amm, data: enc.swap(d.qETH, A.sellAmount, crossed.decayed, solver1.address) });
  rec({ step: "solver1 swaps the filled qETH on MiniAMM (closes the arb)", actor: "solver1", tx: swap });

  // ── partial order B: two fills, the second a cache hit with an empty sig ──
  step("solver1: partially-fillable order B, two fills (second = cache hit, empty sig)");
  const fillB1 = await solver1.send("fill B 1/2 (cold verify)", { to: d.settlement, data: enc.fill(B, sB!.signature, QETH) });
  rec({ step: "solver1 fill B 1 qETH (verify + cache approval)", actor: "solver1", tx: fillB1 });
  const stB = await S.orderState(sB!.orderHash);
  log(`  orderState(B): filledSell ${stB.filledSell}, approvedKeyHash ${stB.approvedKeyHash}`);
  const fillB2 = await solver1.send("fill B 2/2 (cache hit, sig = 0x)", { to: d.settlement, data: enc.fill(B, "0x", QETH) });
  rec({ step: "solver1 fill B 1 qETH (cache hit, empty sig)", actor: "solver1", tx: fillB2 });

  // ── cancel C (maker1 signs, relay submits) then a refused fill ────────────
  step("relay: window [settlement]; relay maker1's ML-DSA cancel of C, then solver1's fill of C is refused");
  const w3 = await relay.ensureWindow({ targets: [d.settlement], txs: 3, maxGas: 700_000n });
  if (w3.txHash) rec({ step: "relay window open [settlement]", actor: "relay", native: { hash: w3.txHash, explorer: explorer(w3.txHash) } });
  const cp = await signCancel(signer, domain, maker1.address, [sC!.orderHash]);
  const cancelTx = await relay.send("cancel C (maker1-signed, relay-submitted)", { to: d.settlement, data: enc.cancel(cp.maker, cp.orderHashes, cp.signature) });
  rec({ step: "relay submits maker1's cancel of C", actor: "relay", tx: cancelTx });
  log(`  isCancelled(maker1, C) = ${await S.isCancelled(maker1.address, sC!.orderHash)}`);
  const fillC = await solver1.send("fill C after cancel (expect OrderCancelled)", { to: d.settlement, data: enc.fill(C, sC!.signature, QETH), gas: 400_000n }, "revert");
  rec({ step: "solver1 fill of cancelled order C → refused", actor: "solver1", tx: fillC });

  // ── withdraw (maker1 signs, relay submits) ─────────────────────────────────
  step("relay: maker1's ML-DSA-signed withdraw of qUSD");
  const intUsd = await S.balanceOf(maker1.address, d.qUSD);
  const wAmount = intUsd / 2n;
  const wp = await signWithdraw(signer, domain, {
    maker: maker1.address,
    token: d.qUSD,
    amount: wAmount,
    to: maker1.address,
    nonce: await S.withdrawNonce(maker1.address),
    deadline: BigInt((await latestTimestamp()) + 900),
  });
  const wTx = await relay.send(`withdraw ${fmt(wAmount, 6, 2)} qUSD (relayed)`, { to: d.settlement, data: enc.withdraw(wp) });
  rec({ step: "relay submits maker1's withdraw", actor: "relay", tx: wTx, note: `amount ${wAmount} qUSD base units to maker1` });

  // ── epoch bump then a refused stale-epoch fill ─────────────────────────────
  step("relay: maker1's epoch bump; solver1's fill of stale-epoch order D is refused");
  const ep = await signEpoch(signer, domain, maker1.address, epoch + 1);
  const eTx = await relay.send(`bumpEpoch ${epoch} → ${epoch + 1} (relayed)`, { to: d.settlement, data: enc.bumpEpoch(ep.maker, ep.newEpoch, ep.signature) });
  rec({ step: "relay submits maker1's epoch bump", actor: "relay", tx: eTx });
  const fillD = await solver1.send("fill D at stale epoch (expect StaleEpoch)", { to: d.settlement, data: enc.fill(D, sD!.signature, QETH), gas: 400_000n }, "revert");
  rec({ step: "solver1 fill of stale-epoch order D → refused", actor: "solver1", tx: fillD });

  // ── summary ───────────────────────────────────────────────────────────────
  await sleep(2500);
  const after = { maker1: await balancesOf(d, maker1.address), solver1: await balancesOf(d, solver1.address) };
  const qorAfter = { maker1: await bankBalance(m1a.cosmos), solver1: await bankBalance(s1a.cosmos), relay: await bankBalance(rla.cosmos) };
  const gas = {
    coldFill: fillA.gasUsed,
    partialFillCold: fillB1.gasUsed,
    cacheHitFill: fillB2.gasUsed,
    cancel: cancelTx.gasUsed,
    withdraw: wTx.gasUsed,
    bumpEpoch: eTx.gasUsed,
    refusedFillCancelled: fillC.gasUsed,
    refusedFillStaleEpoch: fillD.gasUsed,
  };
  const out = {
    network: "qorechain-diana",
    chainId: d.chainId,
    settlement: d.settlement,
    ranAt: new Date().toISOString(),
    actors: { maker1: maker1.address, solver1: solver1.address, relay: relay.address },
    windows: {
      maker1: [d.settlement, d.qETH],
      solver1: [d.settlement, d.qUSD, d.qETH, d.amm],
      relay: [d.settlement],
    },
    orders: Object.fromEntries(
      ([["A", sA], ["B", sB], ["C", sC], ["D", sD]] as const).map(([k, s]) => [k, { orderHash: s!.orderHash, order: orderJson(s!.order) }]),
    ),
    steps,
    gas,
    refusals: { fillCancelled: fillC.error, fillStaleEpoch: fillD.error },
    balances: { before, after },
    qorSpentUqor: Object.fromEntries(Object.entries(qorBefore).map(([k, v]) => [k, (v - qorAfter[k as keyof typeof qorAfter]).toString()])),
  };
  const tag = timestampTag();
  writeJson(join(DEPLOYMENTS_DIR, `e2e-${tag}.json`), out);
  writeJson(join(DEPLOYMENTS_DIR, "e2e-latest.json"), out);
  step("summary");
  log(`  gas: ${Object.entries(gas).map(([k, v]) => `${k}=${v}`).join(", ")}`);
  log(`  refusals: cancelled → ${fillC.error}; stale epoch → ${fillD.error}`);
  log(`  maker1 internal qETH ${fmt(BigInt(before.maker1.internal.qETH), 18)} → ${fmt(BigInt(after.maker1.internal.qETH), 18)}; internal qUSD ${fmt(BigInt(before.maker1.internal.qUSD), 6)} → ${fmt(BigInt(after.maker1.internal.qUSD), 6)}; EOA qUSD ${fmt(BigInt(before.maker1.eoa.qUSD), 6)} → ${fmt(BigInt(after.maker1.eoa.qUSD), 6)}`);
  log(`  solver1 EOA qUSD ${fmt(BigInt(before.solver1.eoa.qUSD), 6)} → ${fmt(BigInt(after.solver1.eoa.qUSD), 6)}; qETH ${fmt(BigInt(before.solver1.eoa.qETH), 18)} → ${fmt(BigInt(after.solver1.eoa.qETH), 18)}`);
  for (const [k, v] of Object.entries(out.qorSpentUqor)) log(`  ${k} spent ${qor(BigInt(v))}`);
  log(`\nwrote deployments/e2e-${tag}.json`);
}

function orderJson(o: Order): Record<string, string | number | boolean> {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : (v as string | number | boolean)]));
}

export type { Address, Hex };

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
