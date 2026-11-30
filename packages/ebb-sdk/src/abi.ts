// SPDX-License-Identifier: MIT
/**
 * Contract ABIs. The Ebb contract ABIs are generated from the Foundry artifacts (`pnpm --filter @ebb/sdk gen-abi`
 * writes `abi.generated.ts`); `test/abi.test.ts` checks them against `contracts/out` whenever it is present.
 * The QoreChain precompile ABIs below are written by hand.
 */

/** `pqcKeyStatus` with the 4 outputs the chain actually returns (the @qorechain/evm 0.14 ABI lists 3). */
export const PQC_KEY_STATUS_ABI = [
  {
    type: "function",
    name: "pqcKeyStatus",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [
      { name: "registered", type: "bool" },
      { name: "algorithmId", type: "uint8" },
      { name: "pubkey", type: "bytes" },
      { name: "possessionProven", type: "bool" },
    ],
  },
] as const;

export const PQC_VERIFY_ABI = [
  {
    type: "function",
    name: "pqcVerify",
    stateMutability: "view",
    inputs: [
      { name: "pubkey", type: "bytes" },
      { name: "signature", type: "bytes" },
      { name: "message", type: "bytes" },
    ],
    outputs: [{ name: "valid", type: "bool" }],
  },
] as const;

export { EBB_SETTLEMENT_ABI, EBB_TEST_TOKEN_ABI, MINI_AMM_ABI } from "./abi.generated.js";
