// SPDX-License-Identifier: MIT
/**
 * The Ebb demo actors. Secrets live only in `~/.config/ebb/<name>.env` (written by the SDK's `generateAccount`,
 * or, for the deployer, copied file-to-file from the R8 spike account). Only public data is ever printed.
 */
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { accountPath, ebbConfigDir, type EbbAccount, loadAccount, parseEnvFile } from "@ebb/sdk/node";
import { mkdirSync } from "node:fs";

export const UQOR = 1_000_000n;

/** Who exists, and the QOR each one is funded with from the deployer. */
export const ACTORS = {
  maker1: 4n * UQOR,
  maker2: 4n * UQOR,
  victim: 4n * UQOR,
  relay: 4n * UQOR,
  solver1: 6n * UQOR,
  solver2: 6n * UQOR,
  /** The attacker's OWN account: it needs a registered ML-DSA key to try signing as itself (scenarios 1c/2/6/7). */
  attacker: 2n * UQOR,
} as const;
export type ActorName = keyof typeof ACTORS | "deployer";
export const ACTOR_NAMES = Object.keys(ACTORS) as (keyof typeof ACTORS)[];

/** The R8 spike account, already funded and PQC-registered. */
export const EXPECTED_DEPLOYER = {
  evm: "0xa7e42ed07daa52fc95e136adc114dc1cb42f702f",
  cosmos: "qor15ljza5ra4ff0e90px6kuz9xurj6z7up0f5m0k5",
} as const;

export const SPIKE_ENV = process.env.EBB_SPIKE_ENV ?? join(homedir(), ".config", "lattice-spike", ".env");

/**
 * Create `deployer.env` from the spike's env file (QORE_MNEMONIC / QORE_PQC_RECOVERY_CODE →
 * EBB_MNEMONIC / EBB_RECOVERY_CODE). Values are copied in memory and never printed. Refuses to overwrite.
 */
export function importDeployerFromSpike(): "created" | "exists" {
  const path = accountPath("deployer");
  if (existsSync(path)) return "exists";
  if (!existsSync(SPIKE_ENV)) throw new Error(`no spike env file at ${SPIKE_ENV}`);
  const env = parseEnvFile(readFileSync(SPIKE_ENV, "utf8"));
  const mnemonic = env.QORE_MNEMONIC;
  const code = env.QORE_PQC_RECOVERY_CODE;
  if (!mnemonic || !code) throw new Error(`${SPIKE_ENV} lacks QORE_MNEMONIC or QORE_PQC_RECOVERY_CODE`);
  mkdirSync(ebbConfigDir(), { recursive: true, mode: 0o700 });
  writeFileSync(
    path,
    "# Ebb deployer (imported from the R8 spike account; QoreChain TESTNET only). Secret: never share, never commit.\n" +
      `EBB_MNEMONIC=${mnemonic}\nEBB_RECOVERY_CODE=${code}\n`,
    { mode: 0o600, flag: "wx" },
  );
  if (process.platform !== "win32") chmodSync(path, 0o600);
  return "created";
}

export async function loadDeployer(): Promise<EbbAccount> {
  const acc = await loadAccount("deployer");
  if (acc.evm !== EXPECTED_DEPLOYER.evm || acc.cosmos !== EXPECTED_DEPLOYER.cosmos) {
    throw new Error(`deployer.env derives ${acc.evm} / ${acc.cosmos}, expected the R8 spike account`);
  }
  return acc;
}

export async function loadActors(): Promise<Record<ActorName, EbbAccount>> {
  const out: Partial<Record<ActorName, EbbAccount>> = { deployer: await loadDeployer() };
  for (const n of ACTOR_NAMES) out[n] = await loadAccount(n);
  return out as Record<ActorName, EbbAccount>;
}
