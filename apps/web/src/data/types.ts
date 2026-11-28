/**
 * Data types shared by every EbbClient implementation. `Order`/`OrderJSON` come from `@ebb/sdk`; the rest
 * mirror docs/SPEC.md §5 and apps/relay (the UI-side shapes after parsing).
 */

import type { Address, Hex, Order, OrderJSON } from "@ebb/sdk";

export type { Address, Hex, Order, OrderJSON };

export type TokenSymbol = "qUSD" | "qETH";

export type OrderStatus = "open" | "partial" | "filled" | "cancelled" | "expired";

/** A row of `GET /orders` (SPEC §5), with the order parsed to bigint form. */
export interface OrderRow {
  orderHash: Hex;
  order: Order;
  signature: Hex;
  status: OrderStatus;
  filledSell: bigint;
  /** unix seconds */
  createdAt: number;
}

/** `Filled` event (SPEC §4) plus UI context. */
export interface FillEvent {
  orderHash: Hex;
  maker: Address;
  filler: Address;
  /** Friendly solver name if known (e.g. "solver-a"). */
  solverName?: string;
  sellToken: Address;
  buyToken: Address;
  sellFill: bigint;
  buyAmount: bigint;
  recipient: Address;
  /** Buy amount the floor (endBuyAmount) would have paid for this sellFill. */
  floorBuyAmount: bigint;
  txHash: Hex;
  blockNumber: number;
  /** unix seconds */
  timestamp: number;
  /** true if the fill reused the cached approval (no pqcVerify). */
  cachedApproval: boolean;
}

export type SolverLogLevel = "info" | "quote" | "fill" | "warn" | "window" | "error";

export interface SolverLogEvent {
  id: string;
  /** unix ms */
  ts: number;
  solver: string;
  level: SolverLogLevel;
  msg: string;
  txHash?: Hex;
}

export type WindowStatus = "open" | "renewing" | "closed";

/** The solver's contract-scoped EVM window (PLAN §2.3). */
export interface WindowEvent {
  /** Who owns the window: a solver name, or "relay" */
  solver: string;
  status: WindowStatus;
  allowedTargets: Address[];
  /** Meters are null when the source didn't report them (real relay window events are free-form). */
  blocksRemaining: number | null;
  blocksTotal: number | null;
  txsRemaining: number | null;
  txsTotal: number | null;
  /** QOR, 18 decimals */
  budgetRemaining: bigint | null;
  budgetTotal: bigint | null;
  renewals: number;
  currentBlock: number | null;
  /** Last human-readable window message, if any */
  message?: string;
}

export interface TokenBalances {
  /** ERC-20 balance in the wallet */
  wallet: bigint;
  /** Internal balance inside EbbSettlement (balanceOf[owner][token]) */
  internal: bigint;
  /** ERC-20 allowance granted to the settlement */
  allowance: bigint;
}

export interface Balances {
  owner: Address;
  tokens: Record<TokenSymbol, TokenBalances>;
  epoch: number;
  withdrawNonce: bigint;
}

export interface CancelEvent {
  maker: Address;
  orderHashes: Hex[];
  txHash: Hex;
}

export interface EpochEvent {
  maker: Address;
  epoch: number;
  txHash: Hex;
}

export interface WithdrawEvent {
  maker: Address;
  token: Address;
  to: Address;
  amount: bigint;
  nonce: bigint;
  txHash: Hex;
}

/** `GET /events` (SSE) event names from SPEC §5. */
export type EbbEvent =
  | { type: "order"; data: OrderRow }
  | { type: "fill"; data: FillEvent }
  | { type: "cancel"; data: CancelEvent }
  | { type: "epoch"; data: EpochEvent }
  | { type: "withdraw"; data: WithdrawEvent }
  | { type: "solver"; data: SolverLogEvent }
  | { type: "window"; data: WindowEvent }
  /** UI-only: the reference AMM price moved (mock emits it; the real client polls MiniAMM). */
  | { type: "market"; data: MarketTick };

export interface MarketTick {
  /** qUSD per 1 qETH, 6 decimals */
  price: bigint;
  block: number;
  /** unix ms */
  ts: number;
}

export interface TokenInfo {
  symbol: TokenSymbol;
  address: Address;
  decimals: number;
}

/** `GET /config` (SPEC §5), with token metadata resolved. */
export interface EbbConfig {
  chainId: number;
  cosmosChainId: string;
  settlement: Address;
  tokens: Record<TokenSymbol, TokenInfo>;
  amm: Address;
  rpc: string;
  /** true when served by the in-memory mock */
  mock: boolean;
}

/** What the user fills in on the Trade form. Times are relative; the client stamps them at signing. */
export interface OrderDraft {
  sell: TokenSymbol;
  buy: TokenSymbol;
  sellAmount: bigint;
  startBuyAmount: bigint;
  endBuyAmount: bigint;
  /** seconds from start to floor */
  decaySeconds: number;
  /** extra seconds the floor stays fillable after the decay ends */
  deadlineExtensionSeconds: number;
  partiallyFillable: boolean;
  exclusiveFiller?: Address;
  /** seconds of exclusivity from start */
  exclusivitySeconds?: number;
  recipient?: Address;
}

/** A fully stamped order plus the exact bytes the wallet will show. */
export interface PreparedOrder {
  order: Order;
  orderHash: Hex;
  /** SPEC §2 DATA, the human-readable part QoreX displays */
  data: string;
  /** "qorechain-msg-v1|<cosmos chain>|" */
  prefix: string;
}

export interface SignedAction {
  /** SPEC §2 DATA the user signed */
  data: string;
  txHash?: Hex;
}

export interface PostedOrder extends SignedAction {
  orderHash: Hex;
  signature: Hex;
}

export interface PqcKeyStatus {
  address: Address;
  registered: boolean;
  algorithmId: number;
  pubkeyLength: number;
  possessionProven: boolean;
  /** keccak256(pubkey), if registered */
  keyHash?: Hex;
}

/** Ids used by the mock drill. Recorded runs (deployments/attack-latest.json) may use their own ids. */
export type MockAttackId =
  | "withdraw"
  | "forge"
  | "replayFilled"
  | "tamperPrice"
  | "tamperRecipient"
  | "cancel"
  | "bumpEpoch"
  | "crossDeployment"
  | "solverBelowCurve"
  | "honestFill";

export interface AttackScenarioInfo {
  id: string;
  title: string;
  /** What the attacker tries */
  attempt: string;
  /** Why the contract refuses (or why the honest fill settles) */
  why: string;
  /** Expected revert */
  expect?: string;
  /** The closing honest fill, not an attack */
  honest?: boolean;
}

export interface AttackPlan {
  /** "mock" = simulated in the browser; "recorded" = replay of a real run against the deployment */
  source: "mock" | "recorded";
  network: string;
  settlement: Address | null;
  attacker: Address | null;
  victim: Address | null;
  scenarios: AttackScenarioInfo[];
}

export interface AttackResult {
  scenario: string;
  /** refused for the attacks; succeeded for the honest fill */
  outcome: "refused" | "succeeded";
  /** Named revert, e.g. "BadPqcSignature()" */
  error?: string;
  /** "tx" = mined (and reverted, for attacks); "simulation" = eth_call */
  kind: "tx" | "simulation";
  /** Tx hash; null for a recorded eth_call that has none */
  hash: Hex | null;
  /** True only when `hash` is a real on-chain tx that opens in the explorer */
  onChain: boolean;
  /** Terminal lines (attacker's view) */
  trace: string[];
  gasUsed?: number;
  /** Tokens that left the settlement (always 0 for attacks) */
  tokensMoved: bigint;
}

/** Which ML-DSA-87 signer signs maker actions. */
export type SignerKind = "qorex" | "demo" | "mock";

export interface SignerInfo {
  kind: SignerKind;
  address: Address;
  label: string;
}

export type DepositStep = "approve" | "deposit";
