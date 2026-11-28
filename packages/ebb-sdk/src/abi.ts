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

export const EBB_SETTLEMENT_ABI = [
  // ── writes ──────────────────────────────────────────────────────────────
  {
    type: "function",
    name: "deposit",
    stateMutability: "nonpayable",
    inputs: [
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "onBehalfOf", type: "address" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "fill",
    stateMutability: "nonpayable",
    inputs: [ORDER_TUPLE, { name: "sig", type: "bytes" }, { name: "sellFill", type: "uint128" }],
    outputs: [],
  },
  {
    type: "function",
    name: "fillBatch",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "fills",
        type: "tuple[]",
        internalType: "struct FillParams[]",
        components: [ORDER_TUPLE, { name: "sig", type: "bytes" }, { name: "sellFill", type: "uint128" }],
      },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "cancel",
    stateMutability: "nonpayable",
    inputs: [
      { name: "maker", type: "address" },
      { name: "orderHashes", type: "bytes32[]" },
      { name: "sig", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "bumpEpoch",
    stateMutability: "nonpayable",
    inputs: [
      { name: "maker", type: "address" },
      { name: "newEpoch", type: "uint32" },
      { name: "sig", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "withdraw",
    stateMutability: "nonpayable",
    inputs: [
      { name: "maker", type: "address" },
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "to", type: "address" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
      { name: "sig", type: "bytes" },
    ],
    outputs: [],
  },
  // ── views ───────────────────────────────────────────────────────────────
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "token", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "orderState",
    stateMutability: "view",
    inputs: [{ name: "orderHash", type: "bytes32" }],
    outputs: [
      { name: "filledSell", type: "uint128" },
      { name: "cancelled", type: "bool" },
      { name: "approvedKeyHash", type: "bytes32" },
    ],
  },
  {
    type: "function",
    name: "makerEpoch",
    stateMutability: "view",
    inputs: [{ name: "maker", type: "address" }],
    outputs: [{ name: "", type: "uint32" }],
  },
  {
    type: "function",
    name: "withdrawNonce",
    stateMutability: "view",
    inputs: [{ name: "maker", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    // Assumed name (SPEC §4 does not list it); only used for cross-checks.
    type: "function",
    name: "hashOrder",
    stateMutability: "view",
    inputs: [ORDER_TUPLE],
    outputs: [{ name: "", type: "bytes32" }],
  },
  {
    type: "function",
    name: "orderMessage",
    stateMutability: "view",
    inputs: [ORDER_TUPLE],
    outputs: [{ name: "", type: "bytes" }],
  },
  {
    type: "function",
    name: "cancelMessage",
    stateMutability: "view",
    inputs: [
      { name: "maker", type: "address" },
      { name: "orderHashes", type: "bytes32[]" },
    ],
    outputs: [{ name: "", type: "bytes" }],
  },
  {
    type: "function",
    name: "epochMessage",
    stateMutability: "view",
    inputs: [
      { name: "maker", type: "address" },
      { name: "newEpoch", type: "uint32" },
    ],
    outputs: [{ name: "", type: "bytes" }],
  },
  {
    type: "function",
    name: "withdrawMessage",
    stateMutability: "view",
    inputs: [
      { name: "maker", type: "address" },
      { name: "token", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "to", type: "address" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bytes" }],
  },
  // ── events ──────────────────────────────────────────────────────────────
  {
    type: "event",
    name: "Deposited",
    inputs: [
      { name: "from", type: "address", indexed: true },
      { name: "owner", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
    ],
  },
  {
    type: "event",
    name: "OrderApproved",
    inputs: [
      { name: "orderHash", type: "bytes32", indexed: true },
      { name: "maker", type: "address", indexed: true },
      { name: "keyHash", type: "bytes32", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Filled",
    inputs: [
      { name: "orderHash", type: "bytes32", indexed: true },
      { name: "maker", type: "address", indexed: true },
      { name: "filler", type: "address", indexed: true },
      { name: "sellToken", type: "address", indexed: false },
      { name: "buyToken", type: "address", indexed: false },
      { name: "sellFill", type: "uint256", indexed: false },
      { name: "buyAmount", type: "uint256", indexed: false },
      { name: "recipient", type: "address", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Cancelled",
    inputs: [
      { name: "maker", type: "address", indexed: true },
      { name: "orderHash", type: "bytes32", indexed: true },
    ],
  },
  {
    type: "event",
    name: "EpochBumped",
    inputs: [
      { name: "maker", type: "address", indexed: true },
      { name: "epoch", type: "uint32", indexed: false },
    ],
  },
  {
    type: "event",
    name: "Withdrawn",
    inputs: [
      { name: "maker", type: "address", indexed: true },
      { name: "token", type: "address", indexed: true },
      { name: "to", type: "address", indexed: true },
      { name: "amount", type: "uint256", indexed: false },
      { name: "nonce", type: "uint256", indexed: false },
    ],
  },
  // ── errors ──────────────────────────────────────────────────────────────
  { type: "error", name: "PqcUnavailable", inputs: [] },
  { type: "error", name: "PqcKeyNotProven", inputs: [{ name: "maker", type: "address" }] },
  { type: "error", name: "BadSignatureLength", inputs: [] },
  { type: "error", name: "BadPqcSignature", inputs: [] },
  { type: "error", name: "InvalidOrder", inputs: [] },
  { type: "error", name: "OrderExpired", inputs: [] },
  { type: "error", name: "OrderCancelled", inputs: [] },
  { type: "error", name: "StaleEpoch", inputs: [] },
  { type: "error", name: "NotExclusiveFiller", inputs: [] },
  { type: "error", name: "Overfill", inputs: [] },
  { type: "error", name: "PartialFillNotAllowed", inputs: [] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "InsufficientBalance", inputs: [] },
  { type: "error", name: "BadNonce", inputs: [] },
  { type: "error", name: "WithdrawExpired", inputs: [] },
  { type: "error", name: "EpochNotIncreasing", inputs: [] },
  { type: "error", name: "ZeroAddress", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
  { type: "error", name: "TransferShortfall", inputs: [] },
  { type: "error", name: "Reentrancy", inputs: [] },
] as const;

/** Minimal ERC-20 plus the demo token's `mint(to, amount)` (SPEC §4, `EbbTestToken`). */
export const EBB_TEST_TOKEN_ABI = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "owner", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "owner", type: "address" },
      { name: "spender", type: "address" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "decimals",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint8" }],
  },
  {
    type: "function",
    name: "symbol",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "spender", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "transfer",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

/** The demo constant-product AMM (reference price for solvers). Signatures ASSUMED from SPEC §4 prose; check the artifact. */
export const MINI_AMM_ABI = [
  {
    type: "function",
    name: "getAmountOut",
    stateMutability: "view",
    inputs: [
      { name: "tokenIn", type: "address" },
      { name: "amountIn", type: "uint256" },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "swap",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tokenIn", type: "address" },
      { name: "amountIn", type: "uint256" },
      { name: "minOut", type: "uint256" },
      { name: "to", type: "address" },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
] as const;
