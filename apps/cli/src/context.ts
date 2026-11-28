// SPDX-License-Identifier: MIT
/** Shared CLI context: network, deployments, clients, token resolution, window-gated sending. */
import {
  type Address,
  budgetFor,
  canonicalAddress,
  createEbbPublicClient,
  createEbbWalletClient,
  type EbbNetwork,
  EbbSettlementClient,
  isAddressLike,
  type MessageDomain,
  QORE_TESTNET,
  readTokenDecimals,
  windowSatisfies,
} from "@ebb/sdk";
import {
  type Deployments,
  type EbbAccount,
  loadAccount,
  loadDeployments,
  WindowManager,
} from "@ebb/sdk/node";
import type { Account, Chain, Hash, HttpTransport, PublicClient, Transport, WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export interface GlobalOptions {
  rpc?: string;
  deployments?: string;
  settlement?: string;
  json?: boolean;
}

/** Demo token decimals (SPEC §4), used when the chain is not consulted. */
export const KNOWN_DECIMALS: Readonly<Record<string, number>> = { qUSD: 6, qETH: 18 };

/** Default fee settings: explicit so the window charge (gas × maxFeePerGas) is predictable. */
export const DEFAULT_MAX_FEE_GWEI = 125n;
export const DEFAULT_PRIORITY_GWEI = 13n;
export const DEFAULT_GAS_CAP = 2_000_000n;
const GWEI = 1_000_000_000n;

export class CliContext {
  readonly network: EbbNetwork;
  readonly deployments: Deployments | undefined;
  readonly publicClient: PublicClient<Transport, Chain>;
  readonly opts: GlobalOptions;

  constructor(opts: GlobalOptions) {
    this.opts = opts;
    this.network = opts.rpc ? { ...QORE_TESTNET, evmRpc: opts.rpc } : QORE_TESTNET;
    this.deployments = loadDeployments(
      this.network.chainId,
      opts.deployments ? { path: opts.deployments } : {},
    );
    this.publicClient = createEbbPublicClient({ network: this.network });
  }

  /** Settlement address from --settlement, $EBB_SETTLEMENT or deployments/9800.json. */
  settlement(): Address {
    const s = this.opts.settlement ?? process.env.EBB_SETTLEMENT ?? this.deployments?.settlement;
    if (!s) {
      throw new Error(
        "no settlement address: pass --settlement, set EBB_SETTLEMENT, or deploy (deployments/9800.json)",
      );
    }
    return canonicalAddress(s, "settlement");
  }

  domain(): MessageDomain {
    return { chainId: this.network.chainId, settlement: this.settlement() };
  }

  settlementClient(account?: EbbAccount): EbbSettlementClient {
    return new EbbSettlementClient({
      address: this.settlement(),
      publicClient: this.publicClient,
      ...(account ? { walletClient: this.wallet(account) } : {}),
    });
  }

  wallet(account: EbbAccount): WalletClient<HttpTransport, Chain, Account> {
    return createEbbWalletClient(privateKeyToAccount(account.evmPrivateKey), { network: this.network });
  }

  loadAccount(name: string): Promise<EbbAccount> {
    return loadAccount(name);
  }

  /** `qUSD`/`qETH` (from deployments, or `$EBB_TOKEN_<SYM>`) or a raw 0x address. */
  token(symbolOrAddress: string): { address: Address; symbol: string } {
    if (isAddressLike(symbolOrAddress)) {
      const a = canonicalAddress(symbolOrAddress);
      const sym = Object.entries(this.deployments?.tokens ?? {}).find(([, v]) => v === a)?.[0];
      return { address: a, symbol: sym ?? a };
    }
    const env = process.env[`EBB_TOKEN_${symbolOrAddress.toUpperCase()}`];
    const fromDeploy = this.deployments?.tokens[symbolOrAddress];
    const addr = env ?? fromDeploy;
    if (!addr) {
      throw new Error(`unknown token "${symbolOrAddress}": not in deployments/9800.json; pass a 0x address`);
    }
    return { address: canonicalAddress(addr), symbol: symbolOrAddress };
  }

  /** Decimals: known demo tokens without a chain call, others read on chain. */
  async decimals(token: { address: Address; symbol: string }): Promise<number> {
    const known = KNOWN_DECIMALS[token.symbol];
    if (known !== undefined) return known;
    return readTokenDecimals(this.publicClient, token.address);
  }

  /** Known token symbols and addresses (for `status`). */
  knownTokens(): { symbol: string; address: Address }[] {
    return Object.entries(this.deployments?.tokens ?? {}).map(([symbol, address]) => ({ symbol, address }));
  }
}

export interface SendPlan {
  /** Human label. */
  label: string;
  /** Recipient of the tx (must be in the window's targets). */
  to: Address;
  /** Estimate the gas for this tx (no window needed). */
  estimate: () => Promise<bigint>;
  /** Send it with the given fee settings and nonce. */
  send: (o: {
    gas: bigint;
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
    nonce: number;
  }) => Promise<Hash>;
}

export interface SendOptions {
  autoWindow?: boolean;
  maxFeeGwei?: bigint;
  log: (line: string) => void;
}

/**
 * Send EVM txs from `account` through its EVM window. Checks that the live window admits every target and has
 * room for all txs (worst-case charge `gas × maxFeePerGas`); with `autoWindow` it opens (replaces) one sized for
 * the batch, otherwise it stops with a hint. Waits for each receipt.
 */
export async function sendThroughWindow(
  ctx: CliContext,
  account: EbbAccount,
  plans: SendPlan[],
  o: SendOptions,
): Promise<Hash[]> {
  const maxFeePerGas = (o.maxFeeGwei ?? DEFAULT_MAX_FEE_GWEI) * GWEI;
  const maxPriorityFeePerGas = DEFAULT_PRIORITY_GWEI * GWEI;
  const targets = [...new Set(plans.map((p) => p.to))];
  const gases: bigint[] = [];
  for (const p of plans) {
    const est = await p.estimate();
    const gas = (est * 12n) / 10n + 10_000n;
    if (gas > 30_000_000n) throw new Error(`${p.label}: gas ${gas} exceeds the 30M per-tx cap`);
    gases.push(gas);
  }
  const need = gases.reduce((s, g) => s + budgetFor(g, maxFeePerGas), 0n);
  const wm = WindowManager.forAccount(account.unified, {
    publicClient: ctx.publicClient,
    network: ctx.network,
    defaults: {
      blocks: 600,
      maxTxs: Math.max(plans.length, 5),
      maxValueUqor: need + budgetFor(DEFAULT_GAS_CAP, maxFeePerGas) * 2n,
      allowedTargets: targets,
    },
    log: (event, data) => o.log(`  [${event}] ${data ? JSON.stringify(data) : ""}`),
  });
  const req = { minTxs: plans.length, minValueUqor: need, minBlocks: 30, targets };
  if (o.autoWindow) {
    await wm.ensureWindow(req);
  } else {
    const w = await wm.status();
    if (!windowSatisfies(w, req)) {
      throw new Error(
        `no EVM window covering ${plans.length} tx(s) to ${targets.join(", ")} with ${need} uqor of budget.\n` +
          `  Open one:  ebb window open ${account.name} --targets ${targets.join(",")} --txs ${Math.max(plans.length, 5)}\n` +
          "  or re-run with --auto-window (replaces any open window).",
      );
    }
  }
  const hashes: Hash[] = [];
  for (const [i, p] of plans.entries()) {
    const nonce = await wm.takeNonce();
    let hash: Hash;
    try {
      hash = await p.send({ gas: gases[i] as bigint, maxFeePerGas, maxPriorityFeePerGas, nonce });
    } catch (e) {
      const kind = wm.classify(e);
      await wm.resyncNonce();
      throw new Error(`${p.label} failed${kind ? ` (${kind})` : ""}: ${(e as Error).message}`);
    }
    o.log(`  ${p.label}: ${hash}`);
    const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${p.label} reverted in block ${receipt.blockNumber}`);
    hashes.push(hash);
  }
  return hashes;
}

/** POST JSON to a relay endpoint and return the parsed body. */
export async function postJson(url: string, body: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // keep text
  }
  if (!res.ok) {
    const err = (parsed as { error?: unknown } | null)?.error;
    throw new Error(`relay ${url} answered HTTP ${res.status}: ${typeof err === "string" ? err : text}`);
  }
  return parsed;
}

export const DEFAULT_RELAY = "http://localhost:8787";

/** `--relay` with no value means the default relay. */
export function relayUrl(v: string | boolean | undefined): string | undefined {
  if (v === undefined || v === false) return undefined;
  return (v === true ? DEFAULT_RELAY : v).replace(/\/$/, "");
}
