// SPDX-License-Identifier: MIT
/**
 * `pnpm --filter ebb-scripts deploy`: deploy Ebb to qorechain-diana and mint the demo inventory.
 *
 *  1. `forge build`, then size an UNSCOPED deployer window from eth_estimateGas (contract creation needs an
 *     unscoped window; allowedTargets forbids it) and open it.
 *  2. `forge script script/Deploy.s.sol --broadcast` with explicit fee caps (EbbSettlement, qUSD, qETH, MiniAMM
 *     seeded 3,200,000 qUSD / 1,000 qETH). `--fallback viem` (or a forge failure before anything was sent)
 *     deploys the same four contracts from viem instead.
 *  3. A SECOND EbbSettlement (for the cross-deployment replay attack), via viem.
 *  4. Mint demo tokens to the makers, the victim and the solvers.
 *  5. Close the window; write deployments/9800.json (public data only).
 *
 * Re-runnable: every run is a fresh deployment, and every consumer reads deployments/9800.json.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Address, budgetFor, EBB_TEST_TOKEN_ABI, MINI_AMM_ABI } from "@ebb/sdk";
import { loadAccount } from "@ebb/sdk/node";
import { type Abi, encodeDeployData, encodeFunctionData, type Hex } from "viem";
import { loadDeployer } from "./lib/accounts.js";
import {
  CONTRACTS_DIR,
  type DeploymentFile,
  DEPLOYMENTS_FILE,
  explorer,
  gitCommit,
  log,
  MAX_FEE_PER_GAS,
  MAX_PRIORITY_FEE_PER_GAS,
  NETWORK,
  publicClient,
  qor,
  sleep,
  step,
  writeJson,
} from "./lib/common.js";
import { Actor, type TxRecord } from "./lib/evm.js";
import { bankBalance, closeWindow } from "./lib/native.js";

const QUSD = 10n ** 6n;
const QETH = 10n ** 18n;
const QUSD_CAP = 1_000_000n * QUSD;
const QETH_CAP = 1_000n * QETH;
const SEED_QUSD = 3_200_000n * QUSD;
const SEED_QETH = 1_000n * QETH;

/** Demo inventory minted to each actor (EOA balances; deposits happen in e2e/attack). */
const INVENTORY: Record<string, { qUSD: bigint; qETH: bigint }> = {
  maker1: { qUSD: 20_000n * QUSD, qETH: 10n * QETH },
  maker2: { qUSD: 20_000n * QUSD, qETH: 10n * QETH },
  victim: { qUSD: 20_000n * QUSD, qETH: 10n * QETH },
  solver1: { qUSD: 100_000n * QUSD, qETH: 20n * QETH },
  solver2: { qUSD: 100_000n * QUSD, qETH: 20n * QETH },
};

const forgeBin = (): string => {
  const home = process.env.USERPROFILE ?? process.env.HOME ?? "";
  const exe = process.platform === "win32" ? "forge.exe" : "forge";
  const p = join(home, ".foundry", "bin", exe);
  return existsSync(p) ? p : "forge";
};

function artifact(file: string, name: string): { abi: Abi; bytecode: Hex } {
  const j = JSON.parse(readFileSync(join(CONTRACTS_DIR, "out", file, `${name}.json`), "utf8"));
  return { abi: j.abi as Abi, bytecode: j.bytecode.object as Hex };
}

interface BroadcastTx {
  hash: string;
  transactionType: string;
  contractName?: string;
  contractAddress?: string;
  function?: string;
  arguments?: string[];
  transaction: { to?: string; from: string };
}

async function main(): Promise<void> {
  const useViem = process.argv.includes("--fallback") || process.argv.includes("viem");
  capturePrevious();
  const deployerAcc = await loadDeployer();
  const deployer = Actor.fromAccount(deployerAcc);
  const pc = publicClient();
  const bal0 = await bankBalance(deployerAcc.cosmos);
  log(`deployer ${deployer.address}  balance ${qor(bal0)}`);
  if (bal0 < 45_000_000n) throw new Error("deployer below 45 QOR: refusing to deploy (keep >= 40 QOR)");

  step("forge build");
  const b = spawnSync(forgeBin(), ["build"], { cwd: CONTRACTS_DIR, encoding: "utf8" });
  if (b.status !== 0) throw new Error(`forge build failed: ${b.stderr}`);
  const S = artifact("EbbSettlement.sol", "EbbSettlement");
  const T = artifact("EbbTestToken.sol", "EbbTestToken");
  const A = artifact("MiniAMM.sol", "MiniAMM");
  const settlementData = encodeDeployData({ abi: S.abi, bytecode: S.bytecode, args: [NETWORK.cosmosChainId] });
  const qusdData = encodeDeployData({ abi: T.abi, bytecode: T.bytecode, args: ["Ebb Test USD", "qUSD", 6, QUSD_CAP] });
  const qethData = encodeDeployData({ abi: T.abi, bytecode: T.bytecode, args: ["Ebb Test Ether", "qETH", 18, QETH_CAP] });

  step("size the window");
  const est = async (data: Hex) => pc.estimateGas({ account: deployer.address, data } as never);
  const gS = await est(settlementData);
  const gT = await est(qusdData);
  const gA = gT + 400_000n; // the AMM is a bit bigger than a token; exact estimate needs the token addresses
  log(`  estimates: settlement ${gS}, token ${gT}, amm ~${gA}`);
  const forgeTxGas = [gS, gT, gT, gA].map((g) => (g * 13n) / 10n); // forge's default 130% multiplier
  const smallTxs = 4 + 1 + 2 + 1; // mints, approvals, addLiquidity
  const mints = Object.keys(INVENTORY).length * 2;
  const smallGas = 300_000n;
  const settlement2Gas = (gS * 13n) / 10n;
  const totalTxs = forgeTxGas.length + smallTxs + 1 + mints;
  const budget =
    forgeTxGas.reduce((s, g) => s + budgetFor(g, MAX_FEE_PER_GAS), 0n) +
    budgetFor(smallGas, MAX_FEE_PER_GAS) * BigInt(smallTxs + mints) +
    budgetFor(settlement2Gas, MAX_FEE_PER_GAS);
  const maxValue = (budget * 12n) / 10n;
  log(`  ${totalTxs} txs, worst-case window charge ${qor(budget)}, opening with max_value ${qor(maxValue)}`);

  step("open UNSCOPED deployer window");
  const opened = await deployer.wm!.open({ blocks: 900, maxTxs: totalTxs + 4, maxValueUqor: maxValue, allowedTargets: [] });
  log(`  window open tx ${opened.txHash} (nonce now ${opened.nonce})`);
  await sleep(3000);

  const txs: DeploymentFile["txs"] = { windowOpen: { hash: opened.txHash, explorer: explorer(opened.txHash) } };
  let settlement: Address;
  let qUSD: Address;
  let qETH: Address;
  let amm: Address;
  let method: string;
  let block: number | undefined;

  const forgeOk = !useViem && runForge(deployerAcc.evmPrivateKey, txs);
  if (forgeOk) {
    method = "forge script script/Deploy.s.sol --broadcast --slow --with-gas-price 115gwei --priority-gas-price 1gwei";
    const runFile = join(CONTRACTS_DIR, "broadcast", "Deploy.s.sol", String(NETWORK.chainId), "run-latest.json");
    const run = JSON.parse(readFileSync(runFile, "utf8")) as { transactions: BroadcastTx[]; receipts: { transactionHash: string; gasUsed: string; blockNumber: string; status: string }[] };
    const byName = (n: string, i = 0) => run.transactions.filter((t) => t.transactionType === "CREATE" && t.contractName === n)[i];
    settlement = byName("EbbSettlement")!.contractAddress!.toLowerCase() as Address;
    qUSD = byName("EbbTestToken", 0)!.contractAddress!.toLowerCase() as Address;
    qETH = byName("EbbTestToken", 1)!.contractAddress!.toLowerCase() as Address;
    amm = byName("MiniAMM")!.contractAddress!.toLowerCase() as Address;
    const gasOf = (h: string) => run.receipts.find((r) => r.transactionHash === h);
    let mintI = 0;
    for (const t of run.transactions) {
      const r = gasOf(t.hash);
      if (r && r.status !== "0x1") throw new Error(`forge tx ${t.hash} failed`);
      let key: string;
      if (t.transactionType === "CREATE") key = t.contractAddress?.toLowerCase() === qUSD ? "deploy_qUSD" : t.contractAddress?.toLowerCase() === qETH ? "deploy_qETH" : `deploy_${t.contractName}`;
      else if (t.function?.startsWith("mint")) key = `seed_mint_${mintI++}`;
      else if (t.function?.startsWith("approve")) key = `seed_approve_${t.transaction.to?.toLowerCase() === qUSD ? "qUSD" : "qETH"}`;
      else key = `seed_${t.function?.split("(")[0] ?? "call"}`;
      txs[key] = { hash: t.hash, explorer: explorer(t.hash), ...(r ? { gasUsed: BigInt(r.gasUsed).toString() } : {}), ...(t.contractAddress ? { contract: t.contractAddress.toLowerCase() as Address } : {}) };
      if (r) block = Math.max(block ?? 0, Number(BigInt(r.blockNumber)));
    }
  } else {
    method = "viem (explicit gas + 115 gwei fee cap), from scripts/src/deploy.ts";
    const rec = (k: string, r: TxRecord) => {
      txs[k] = { hash: r.hash, explorer: r.explorer, gasUsed: r.gasUsed, ...(r.contractAddress ? { contract: r.contractAddress } : {}) };
      block = Number(r.blockNumber);
      return r;
    };
    settlement = rec("deploy_EbbSettlement", await deployer.send("deploy EbbSettlement", { data: settlementData })).contractAddress!;
    qUSD = rec("deploy_qUSD", await deployer.send("deploy qUSD", { data: qusdData })).contractAddress!;
    qETH = rec("deploy_qETH", await deployer.send("deploy qETH", { data: qethData })).contractAddress!;
    amm = rec("deploy_MiniAMM", await deployer.send("deploy MiniAMM", { data: encodeDeployData({ abi: A.abi, bytecode: A.bytecode, args: [qUSD, qETH] }) })).contractAddress!;
    let i = 0;
    for (const [tok, total, cap] of [[qUSD, SEED_QUSD, QUSD_CAP], [qETH, SEED_QETH, QETH_CAP]] as const) {
      for (let left = total; left > 0n; ) {
        const chunk = left < cap ? left : cap;
        rec(`seed_mint_${i++}`, await deployer.send("seed mint", { to: tok, data: encodeFunctionData({ abi: EBB_TEST_TOKEN_ABI, functionName: "mint", args: [deployer.address, chunk] }) }));
        left -= chunk;
      }
    }
    rec("seed_approve_qUSD", await deployer.send("approve qUSD→amm", { to: qUSD, data: encodeFunctionData({ abi: EBB_TEST_TOKEN_ABI, functionName: "approve", args: [amm, SEED_QUSD] }) }));
    rec("seed_approve_qETH", await deployer.send("approve qETH→amm", { to: qETH, data: encodeFunctionData({ abi: EBB_TEST_TOKEN_ABI, functionName: "approve", args: [amm, SEED_QETH] }) }));
    rec("seed_addLiquidity", await deployer.send("addLiquidity", { to: amm, data: encodeFunctionData({ abi: MINI_AMM_ABI, functionName: "addLiquidity", args: [SEED_QUSD, SEED_QETH] }) }));
  }
  log(`  settlement ${settlement}\n  qUSD ${qUSD}\n  qETH ${qETH}\n  amm ${amm}`);

  step("second EbbSettlement (cross-deployment replay target)");
  const s2 = await deployer.send("deploy EbbSettlement #2", { data: settlementData });
  const settlement2 = s2.contractAddress!;
  txs.deploy_EbbSettlement2 = { hash: s2.hash, explorer: s2.explorer, gasUsed: s2.gasUsed, contract: settlement2 };
  log(`  settlement2 ${settlement2}`);

  step("mint demo inventory");
  for (const [name, inv] of Object.entries(INVENTORY)) {
    const to = (await loadAccount(name)).evm;
    for (const [sym, tok, amt] of [["qUSD", qUSD, inv.qUSD], ["qETH", qETH, inv.qETH]] as const) {
      const r = await deployer.send(`mint ${sym} → ${name}`, { to: tok, data: encodeFunctionData({ abi: EBB_TEST_TOKEN_ABI, functionName: "mint", args: [to, amt] }) });
      txs[`mint_${sym}_${name}`] = { hash: r.hash, explorer: r.explorer, gasUsed: r.gasUsed };
    }
  }

  step("close the deployer window");
  const closed = await closeWindow(deployerAcc);
  txs.windowClose = { hash: closed.txHash, explorer: explorer(closed.txHash) };
  log(`  closed: ${closed.txHash}`);

  const [r0, r1] = (await pc.readContract({ address: amm, abi: MINI_AMM_ABI, functionName: "reserves" })) as readonly [bigint, bigint];
  const out: DeploymentFile = {
    chainId: NETWORK.chainId,
    cosmosChainId: NETWORK.cosmosChainId,
    settlement,
    settlement2,
    qUSD,
    qETH,
    amm,
    tokens: { qUSD, qETH },
    deployer: deployer.address,
    deployedAt: new Date().toISOString(),
    ...(block !== undefined ? { block } : {}),
    method,
    commit: gitCommit(),
    txs,
  };
  writeJson(DEPLOYMENTS_FILE, {
    ...out,
    ammReserves: { reserve0: r0.toString(), reserve1: r1.toString() },
    previous: previousDeployments(),
  });
  await sleep(2000);
  const bal1 = await bankBalance(deployerAcc.cosmos);
  log(`\nwrote ${DEPLOYMENTS_FILE}\ndeployer spent ${qor(bal0 - bal1)}; balance ${qor(bal1)}`);
}

/** Captured before forge overwrites the file: earlier deployments, newest first (addresses kept for history). */
let PREVIOUS: unknown[] = [];
function capturePrevious(): void {
  if (!existsSync(DEPLOYMENTS_FILE)) return;
  try {
    const old = JSON.parse(readFileSync(DEPLOYMENTS_FILE, "utf8")) as Partial<DeploymentFile> & { previous?: unknown[] };
    if (!old.settlement) return;
    PREVIOUS = [
      {
        settlement: old.settlement,
        settlement2: old.settlement2,
        qUSD: old.qUSD,
        qETH: old.qETH,
        amm: old.amm,
        deployedAt: old.deployedAt,
        commit: old.commit,
        note: process.env.EBB_PREVIOUS_NOTE ?? "superseded by a redeploy",
      },
      ...(old.previous ?? []),
    ];
  } catch {
    // unreadable: nothing to keep
  }
}
const previousDeployments = (): unknown[] => PREVIOUS;

/** Run forge script with explicit fees; returns false (nothing sent) if forge fails before broadcasting. */
function runForge(privateKey: Hex, _txs: DeploymentFile["txs"]): boolean {
  step("forge script script/Deploy.s.sol --broadcast");
  const args = [
    "script",
    "script/Deploy.s.sol",
    "--rpc-url",
    NETWORK.evmRpc,
    "--broadcast",
    "--slow",
    "--with-gas-price",
    `${MAX_FEE_PER_GAS}`,
    "--priority-gas-price",
    `${MAX_PRIORITY_FEE_PER_GAS}`,
    "--private-key",
    privateKey,
  ];
  const r = spawnSync(forgeBin(), args, {
    cwd: CONTRACTS_DIR,
    encoding: "utf8",
    env: {
      ...process.env,
      COSMOS_CHAIN_ID: NETWORK.cosmosChainId,
      AMM_SEED_QUSD: SEED_QUSD.toString(),
      AMM_SEED_QETH: SEED_QETH.toString(),
      QUSD_MINT_CAP: QUSD_CAP.toString(),
      QETH_MINT_CAP: QETH_CAP.toString(),
    },
    timeout: 900_000,
  });
  // forge keeps "sensitive values" (RPC/env) next to the broadcast log; it is gitignored, but delete it anyway.
  rmSync(join(CONTRACTS_DIR, "cache", "Deploy.s.sol", String(NETWORK.chainId)), { recursive: true, force: true });
  // Never echo the args; scrub the key from any output just in case.
  const scrub = (s: string) => s.split(privateKey).join("<redacted>").split(privateKey.slice(2)).join("<redacted>");
  const outText = scrub(`${r.stdout ?? ""}\n${r.stderr ?? ""}`);
  for (const line of outText.split(/\r?\n/).filter((l) => l.trim()).slice(-40)) log(`  | ${line}`);
  if (r.status === 0) return true;
  const sent = /Transactions saved to|Hash: 0x|ONCHAIN EXECUTION COMPLETE/.test(outText);
  if (sent) throw new Error("forge script failed AFTER broadcasting some txs: inspect contracts/broadcast and re-run with --fallback");
  log("  forge script failed before broadcasting: falling back to viem");
  return false;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
