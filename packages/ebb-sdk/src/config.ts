// SPDX-License-Identifier: MIT
/** Network presets (QoreChain testnet only for Ebb v1). */

export interface EbbNetwork {
  name: string;
  /** EVM chain id (`block.chainid`). */
  chainId: number;
  /** Cosmos chain id, part of every signed message. */
  cosmosChainId: string;
  /** EVM JSON-RPC. */
  evmRpc: string;
  /** Cosmos REST (LCD). */
  rest: string;
  /** CometBFT RPC (for broadcasting native txs). */
  cometRpc: string;
}

export const QORE_TESTNET: EbbNetwork = {
  name: "qorechain-testnet",
  chainId: 9800,
  cosmosChainId: "qorechain-diana",
  evmRpc: "https://evm-testnet.qore.host",
  rest: "https://api-testnet.qore.host",
  cometRpc: "https://rpc-testnet.qore.host",
};

/** Precompile addresses (SPEC §3). Inactive addresses return empty `0x`. */
export const PQC_VERIFY_ADDRESS = "0x0000000000000000000000000000000000000a01" as const;
export const PQC_KEY_STATUS_ADDRESS = "0x0000000000000000000000000000000000000a02" as const;

/** 1 uqor = 10^12 wei (QOR has 18 decimals in the EVM, 6 natively). */
export const WEI_PER_UQOR = 1_000_000_000_000n;
export const UQOR_PER_QOR = 1_000_000n;
