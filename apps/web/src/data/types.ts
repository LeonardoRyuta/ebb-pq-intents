/**
 * Data types shared by every EbbClient implementation. They mirror docs/SPEC.md.
 * INTEGRATE(@ebb/sdk): once the SDK lands, re-export `Order`/`OrderJSON` from it instead.
 */

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

export type TokenSymbol = "qUSD" | "qETH";

/** SPEC §1 `Order`, in memory (uint128/uint256 as bigint, uint40/uint32 as number). */
export interface Order {
  maker: Address;
  sellToken: Address;
  buyToken: Address;
  /** address(0) => maker */
  recipient: Address;
  sellAmount: bigint;
  startBuyAmount: bigint;
  endBuyAmount: bigint;
  startTime: number;
  endTime: number;
  deadline: number;
  /** address(0) => anyone */
  exclusiveFiller: Address;
  exclusivityEnd: number;
  epoch: number;
  partiallyFillable: boolean;
  salt: bigint;
}

/** SPEC §5 `OrderJSON`: uint128/uint256 as decimal strings, uint40/uint32 as numbers, lowercase addresses. */
export interface OrderJSON {
  maker: Address;
  sellToken: Address;
  buyToken: Address;
  recipient: Address;
  sellAmount: string;
  startBuyAmount: string;
  endBuyAmount: string;
  startTime: number;
  endTime: number;
  deadline: number;
  exclusiveFiller: Address;
  exclusivityEnd: number;
  epoch: number;
  partiallyFillable: boolean;
  salt: string;
}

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
  solver: string;
  status: WindowStatus;
  allowedTargets: Address[];
  blocksRemaining: number;
  blocksTotal: number;
  txsRemaining: number;
  txsTotal: number;
  /** QOR, 18 decimals */
  budgetRemaining: bigint;
  budgetTotal: bigint;
  renewals: number;
  currentBlock: number;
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

export type AttackScenarioId =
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

export interface AttackResult {
  scenario: AttackScenarioId;
  /** refused for the nine attacks; succeeded for the honest fill */
  outcome: "refused" | "succeeded";
  /** Named revert, e.g. "BadPqcSignature()" */
  error?: string;
  /** "tx" = mined and reverted; "simulation" = eth_call */
  kind: "tx" | "simulation";
  hash: Hex;
  /** Terminal lines the run printed (attacker's view) */
  trace: string[];
  gasUsed?: number;
  /** Tokens that left the settlement (always 0 for attacks) */
  tokensMoved: bigint;
}

export type DepositStep = "approve" | "deposit";
