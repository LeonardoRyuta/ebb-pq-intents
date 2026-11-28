// SPDX-License-Identifier: MIT
/**
 * EVM-side helpers: an `Actor` (one account + its wallet + its EVM window), a send helper that always sets an
 * explicit gas limit and fee cap (the window charges gasLimit × maxFeePerGas), and custom-error decoding.
 */
import {
  type Address,
  budgetFor,
  createEbbWalletClient,
  EBB_SETTLEMENT_ABI,
  EBB_TEST_TOKEN_ABI,
  type EvmWindowStatus,
  MINI_AMM_ABI,
} from "@ebb/sdk";
import { type EbbAccount, WindowManager } from "@ebb/sdk/node";
import {
  type Abi,
  type Account,
  type Chain,
  decodeErrorResult,
  type Hash,
  type Hex,
  type Transport,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { explorer, log, MAX_FEE_PER_GAS, MAX_PRIORITY_FEE_PER_GAS, NETWORK, publicClient } from "./common.js";

const ERROR_ABI = [
  ...EBB_SETTLEMENT_ABI.filter((x) => x.type === "error"),
  ...EBB_TEST_TOKEN_ABI.filter((x) => x.type === "error"),
  ...MINI_AMM_ABI.filter((x) => x.type === "error"),
] as Abi;

/** Find revert data (`0x…`) anywhere in a viem/JSON-RPC error chain. */
export function revertData(err: unknown): Hex | undefined {
  let cur: unknown = err;
  for (let i = 0; i < 8 && cur && typeof cur === "object"; i++) {
    const o = cur as Record<string, unknown>;
    const d = o.data;
    if (typeof d === "string" && /^0x[0-9a-fA-F]*$/.test(d) && d.length >= 10) return d as Hex;
    if (d && typeof d === "object" && typeof (d as Record<string, unknown>).data === "string") {
      const dd = (d as Record<string, unknown>).data as string;
      if (/^0x[0-9a-fA-F]{8,}$/.test(dd)) return dd as Hex;
    }
    cur = o.cause ?? o.error;
  }
  // Some nodes put it only in the message text.
  const text = errorText(err);
  const m = /(0x[0-9a-fA-F]{8,})/.exec(text.replace(/.*reverted/i, ""));
  return m ? (m[1] as Hex) : undefined;
}

/** All human-readable text in an error chain (message, details, shortMessage), for refusal strings. */
export function errorText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 8 && cur; i++) {
    if (typeof cur === "string") {
      parts.push(cur);
      break;
    }
    if (typeof cur !== "object") break;
    const o = cur as Record<string, unknown>;
    for (const k of ["details", "shortMessage", "message", "rawLog", "log"]) {
      if (typeof o[k] === "string" && !parts.includes(o[k] as string)) parts.push(o[k] as string);
    }
    cur = o.cause ?? o.error;
  }
  return parts.join(" | ");
}

/** `Name(args)` for a custom error, or `undefined`. */
export function decodeRevert(data: Hex | undefined): string | undefined {
  if (!data || data === "0x") return undefined;
  try {
    const d = decodeErrorResult({ abi: ERROR_ABI, data });
    const args = (d.args ?? []).map((a) => (typeof a === "bigint" ? a.toString() : String(a)));
    return `${d.errorName}(${args.join(", ")})`;
  } catch {
    return `unknown revert ${data.slice(0, 10)}`;
  }
}

export interface TxRecord {
  label: string;
  from: Address;
  to: Address | null;
  hash: Hash;
  explorer: string | null;
  status: "success" | "reverted";
  gasUsed: string;
  gasLimit: string;
  blockNumber: string;
  /** The decoded custom error (from an eth_call of the same tx just before sending, then at the mined block). */
  error?: string;
  contractAddress?: Address;
}

export interface SendRequest {
  to?: Address;
  data: Hex;
  value?: bigint;
  /** Explicit gas limit. Default: estimate × 1.25 + 20k (an expected revert needs this set). */
  gas?: bigint;
}

/** One account on the EVM lane. `wm` is absent for an attacker that only holds a stolen ECDSA key. */
export class Actor {
  readonly name: string;
  readonly address: Address;
  readonly wallet: WalletClient<Transport, Chain, Account>;
  readonly wm: WindowManager | undefined;
  readonly account: EbbAccount | undefined;

  private constructor(name: string, address: Address, wallet: WalletClient<Transport, Chain, Account>, wm?: WindowManager, account?: EbbAccount) {
    this.name = name;
    this.address = address;
    this.wallet = wallet;
    this.wm = wm;
    this.account = account;
  }

  static fromAccount(acc: EbbAccount): Actor {
    const wallet = createEbbWalletClient(privateKeyToAccount(acc.evmPrivateKey), { network: NETWORK, timeoutMs: 30_000 });
    const wm = WindowManager.forAccount(acc.unified, {
      publicClient: publicClient(),
      network: NETWORK,
      defaults: { blocks: 600, maxTxs: 10, maxValueUqor: 1_000_000n },
      inclusionTimeoutMs: 90_000,
      log: (event, data) => log(`    [${acc.name}] ${event} ${data ? JSON.stringify(data) : ""}`),
    });
    return new Actor(acc.name, acc.evm, wallet as WalletClient<Transport, Chain, Account>, wm, acc);
  }

  /** An EVM-only actor from a raw secp256k1 key (the Q-Day attacker holding a stolen key). No window powers. */
  static fromStolenKey(name: string, privateKey: Hex): Actor {
    const a = privateKeyToAccount(privateKey);
    const wallet = createEbbWalletClient(a, { network: NETWORK, timeoutMs: 30_000 });
    return new Actor(name, a.address.toLowerCase() as Address, wallet as WalletClient<Transport, Chain, Account>);
  }

  /**
   * Make sure a window covering `targets` (empty = unscoped) with room for `txs` txs of up to `maxGas` each is
   * live; opens (replaces) one if not. Returns the open tx hash if it opened one.
   */
  async ensureWindow(p: {
    targets: Address[];
    txs: number;
    maxGas: bigint;
    blocks?: number;
    extraValueUqor?: bigint;
  }): Promise<{ opened: boolean; txHash?: string; window: EvmWindowStatus }> {
    if (!this.wm) throw new Error(`${this.name} cannot open a window (no PQC key)`);
    const per = budgetFor(p.maxGas, MAX_FEE_PER_GAS);
    const need = per * BigInt(p.txs) + (p.extraValueUqor ?? 0n);
    const r = await this.wm.ensureWindow({
      minTxs: p.txs,
      minValueUqor: need,
      minBlocks: 60,
      targets: p.targets,
      open: {
        blocks: p.blocks ?? 900,
        maxTxs: p.txs + 2,
        maxValueUqor: need + per * 2n,
        allowedTargets: p.targets,
      },
    });
    const out: { opened: boolean; txHash?: string; window: EvmWindowStatus } = { opened: r.opened, window: r.window };
    if (r.txHash) out.txHash = r.txHash;
    return out;
  }

  /** Simulate with eth_call; returns the decoded error if it would revert, else undefined. */
  async simulate(req: SendRequest): Promise<string | undefined> {
    try {
      await publicClient().call({ account: this.address, ...(req.to ? { to: req.to } : {}), data: req.data, value: req.value ?? 0n } as never);
      return undefined;
    } catch (e) {
      return decodeRevert(revertData(e)) ?? `reverted: ${errorText(e).slice(0, 300)}`;
    }
  }

  /**
   * Broadcast a tx with explicit gas and fees, wait for the receipt and return the record. With
   * `expect: "revert"` the tx is still broadcast (so it is mined and reverts on chain, giving a hash), and the
   * decoded error comes from an eth_call of the same tx right before sending.
   */
  async send(label: string, req: SendRequest, expect: "success" | "revert" = "success"): Promise<TxRecord> {
    const pc = publicClient();
    const simError = await this.simulate(req);
    if (expect === "success" && simError) throw new Error(`${label}: simulation reverted: ${simError}`);
    if (expect === "revert" && !simError) throw new Error(`${label}: expected a revert but the simulation succeeded`);
    let gas = req.gas;
    if (gas === undefined) {
      if (expect === "revert") throw new Error(`${label}: an expected revert needs an explicit gas limit`);
      const est = await pc.estimateGas({ account: this.address, ...(req.to ? { to: req.to } : {}), data: req.data, value: req.value ?? 0n } as never);
      gas = (est * 125n) / 100n + 20_000n;
    }
    const rec = await this.broadcast(label, { ...req, gas }, simError);
    if (rec.status === "reverted" && expect === "success")
      throw new Error(`${label} reverted on chain (${rec.error ?? "?"}): ${rec.hash}`);
    if (rec.status === "success" && expect === "revert")
      throw new Error(`${label}: expected a revert but it SUCCEEDED on chain: ${rec.hash}`);
    return rec;
  }

  /** Broadcast with an explicit gas limit regardless of the simulation; never throws on a revert. */
  async broadcast(label: string, req: SendRequest & { gas: bigint }, simError?: string): Promise<TxRecord> {
    const pc = publicClient();
    const gas = req.gas;
    const nonce = await pc.getTransactionCount({ address: this.address, blockTag: "pending" });
    const hash = await this.wallet.sendTransaction({
      account: this.wallet.account,
      chain: this.wallet.chain,
      ...(req.to ? { to: req.to } : {}),
      data: req.data,
      value: req.value ?? 0n,
      gas,
      maxFeePerGas: MAX_FEE_PER_GAS,
      maxPriorityFeePerGas: MAX_PRIORITY_FEE_PER_GAS,
      nonce,
    } as never);
    const receipt = await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
    const rec: TxRecord = {
      label,
      from: this.address,
      to: req.to ?? null,
      hash,
      explorer: explorer(hash),
      status: receipt.status,
      gasUsed: receipt.gasUsed.toString(),
      gasLimit: gas.toString(),
      blockNumber: receipt.blockNumber.toString(),
    };
    if (receipt.contractAddress) rec.contractAddress = receipt.contractAddress.toLowerCase() as Address;
    if (receipt.status === "reverted") {
      // Re-simulate against the parent of the inclusion block to confirm the reason (best effort).
      let reason = simError;
      try {
        await pc.call({
          account: this.address,
          ...(req.to ? { to: req.to } : {}),
          data: req.data,
          value: req.value ?? 0n,
          gas,
          blockNumber: receipt.blockNumber - 1n,
        } as never);
      } catch (e) {
        reason = decodeRevert(revertData(e)) ?? reason;
      }
      if (reason) rec.error = reason;
    }
    log(`  ${rec.status === "success" ? "ok " : "REV"} ${label}: ${hash} gas ${rec.gasUsed}${rec.error ? ` ${rec.error}` : ""}`);
    return rec;
  }
}
