// SPDX-License-Identifier: MIT
/** The real {@link TxChain} over viem: explicit gas, a tight EIP-1559 fee cap, raw `sendTransaction`. */

import type { Account, Chain, Hash, Hex, PublicClient, Transport, WalletClient } from "viem";
import type { Address } from "../types.js";
import type { Fees, Receipt, TxChain } from "./sender.js";

/** 12.5 gwei: `eth_maxPriorityFeePerGas` on the testnet (R2 §1). */
export const DEFAULT_TIP_WEI = 12_500_000_000n;
/** 100 gwei: the testnet base-fee floor, used if a block has no base fee. */
export const FLOOR_BASE_FEE_WEI = 100_000_000_000n;

/** `maxFeePerGas = baseFee × 1.25 + tip` (base fee can rise at most 12.5% per block; this covers ~2 blocks). */
export function tightFees(baseFee: bigint, tip: bigint = DEFAULT_TIP_WEI): Fees {
  return { maxFeePerGas: (baseFee * 125n) / 100n + tip, maxPriorityFeePerGas: tip };
}

export class ViemTxChain implements TxChain {
  readonly #pub: PublicClient<Transport, Chain>;
  readonly #wallet: WalletClient<Transport, Chain, Account>;
  readonly #tip: bigint;

  constructor(
    pub: PublicClient<Transport, Chain>,
    wallet: WalletClient<Transport, Chain, Account>,
    tip?: bigint,
  ) {
    this.#pub = pub;
    this.#wallet = wallet;
    this.#tip = tip ?? DEFAULT_TIP_WEI;
  }

  get address(): Address {
    return this.#wallet.account.address.toLowerCase() as Address;
  }

  estimateGas(tx: { to: Address; data: Hex }): Promise<bigint> {
    return this.#pub.estimateGas({ account: this.#wallet.account.address, to: tx.to, data: tx.data });
  }

  async fees(): Promise<Fees> {
    const block = await this.#pub.getBlock({ blockTag: "latest" });
    return tightFees(block.baseFeePerGas ?? FLOOR_BASE_FEE_WEI, this.#tip);
  }

  send(tx: { to: Address; data: Hex; gas: bigint; nonce: number } & Fees): Promise<Hash> {
    return this.#wallet.sendTransaction({
      account: this.#wallet.account,
      chain: this.#wallet.chain,
      to: tx.to,
      data: tx.data,
      gas: tx.gas,
      nonce: tx.nonce,
      maxFeePerGas: tx.maxFeePerGas,
      maxPriorityFeePerGas: tx.maxPriorityFeePerGas,
      type: "eip1559",
    });
  }

  async waitReceipt(hash: Hash): Promise<Receipt> {
    const r = await this.#pub.waitForTransactionReceipt({ hash, pollingInterval: 750, timeout: 90_000 });
    return { status: r.status, blockNumber: r.blockNumber, gasUsed: r.gasUsed };
  }
}
