// SPDX-License-Identifier: MIT
/**
 * The Ebb demo actors. Secrets live only in `~/.config/ebb/<name>.env` (written by the SDK's `generateAccount`).
 * Only public data is ever printed.
 */
import { existsSync } from "node:fs";
import { accountPath, type EbbAccount, generateAccount, loadAccount } from "@ebb/sdk/node";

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

/** Total QOR the deployer sends out on a first setup, plus the reserve it must keep for (re)deploys. */
export const FUNDING_TOTAL = Object.values(ACTORS).reduce((s, v) => s + v, 0n);
export const DEPLOYER_RESERVE = 40n * UQOR;

export const FAUCET_URL = "https://dashboard.qorechain.io/faucet";

/** Whether `deployer.env` exists; if not, generate it (mode 600) and return its public addresses. */
export async function ensureDeployerFile(): Promise<{ created: boolean; evm?: string; cosmos?: string }> {
  if (existsSync(accountPath("deployer"))) return { created: false };
  const g = await generateAccount("deployer");
  return { created: true, evm: g.evm, cosmos: g.cosmos };
}

/** The deployer from `~/.config/ebb/deployer.env`, whatever its address. */
export function loadDeployer(): Promise<EbbAccount> {
  return loadAccount("deployer");
}

export async function loadActors(): Promise<Record<ActorName, EbbAccount>> {
  const out: Partial<Record<ActorName, EbbAccount>> = { deployer: await loadDeployer() };
  for (const n of ACTOR_NAMES) out[n] = await loadAccount(n);
  return out as Record<ActorName, EbbAccount>;
}
