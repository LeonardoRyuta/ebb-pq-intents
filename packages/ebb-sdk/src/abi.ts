// SPDX-License-Identifier: MIT
/**
 * Contract ABIs. `EBB_SETTLEMENT_ABI` is hand-written from docs/SPEC.md §4 (no Foundry artifact existed when
 * this was written); `test/abi.test.ts` checks it against `contracts/out` whenever that artifact is present.
 */
import { ORDER_COMPONENTS } from "./order.js";

const ORDER_TUPLE = {
  name: "order",
  type: "tuple",
  internalType: "struct Order",
  components: ORDER_COMPONENTS,
} as const;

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
