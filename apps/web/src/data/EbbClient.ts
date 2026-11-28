import type {
  Address,
  AttackResult,
  AttackPlan,
  Balances,
  DepositStep,
  EbbConfig,
  EbbEvent,
  Hex,
  OrderDraft,
  OrderRow,
  OrderStatus,
  PostedOrder,
  PqcKeyStatus,
  PreparedOrder,
  SignedAction,
  TokenSymbol,
} from "./types";

export interface ListOrdersQuery {
  status?: Exclude<OrderStatus, "partial">;
  maker?: Address;
}

/** Called before each wallet prompt so the UI can show the exact DATA first. Resolve true to proceed. */
export type ConfirmSign = (data: string, title: string) => Promise<boolean>;

/**
 * The only door the UI uses to reach Ebb. `mockClient` (default, VITE_EBB_MOCK=1) and
 * `relayClient` (relay HTTP/SSE + viem) both implement it.
 */
export interface EbbClient {
  readonly kind: "mock" | "relay";

  getConfig(): Promise<EbbConfig>;
  listOrders(query?: ListOrdersQuery): Promise<OrderRow[]>;
  /** SSE `GET /events`. Returns an unsubscribe function. */
  subscribe(onEvent: (e: EbbEvent) => void): () => void;
  balances(owner: Address): Promise<Balances>;
  keyStatus(addr: Address): Promise<PqcKeyStatus>;

  /** Stamp times/epoch/salt and build the SPEC §2 DATA the wallet will display. No signing. */
  prepareOrder(maker: Address, draft: OrderDraft): Promise<PreparedOrder>;
  /** Sign the prepared order with QoreX `signArbitrary` (ML-DSA-87) and POST /orders. */
  signAndPostOrder(maker: Address, prepared: PreparedOrder): Promise<PostedOrder>;

  /** Approve (if needed) then deposit into the settlement; `onStep` reports progress. */
  deposit(
    owner: Address,
    token: TokenSymbol,
    amount: bigint,
    onStep?: (step: DepositStep, txHash: Hex) => void,
  ): Promise<SignedAction>;
  /** Test-token faucet (`EbbTestToken.mint`, capped per call). */
  mint(owner: Address, token: TokenSymbol, amount: bigint): Promise<SignedAction>;
  /** One ML-DSA CANCEL signature over any number of orders, relayed. */
  cancel(maker: Address, orderHashes: Hex[], confirm?: ConfirmSign): Promise<SignedAction>;
  /** Emergency cancel-all: ML-DSA EPOCH signature for makerEpoch + 1, relayed. */
  bumpEpoch(maker: Address, confirm?: ConfirmSign): Promise<SignedAction & { epoch: number }>;
  /** ML-DSA WITHDRAW signature, relayed. */
  withdraw(
    maker: Address,
    token: TokenSymbol,
    amount: bigint,
    to: Address,
    confirm?: ConfirmSign,
  ): Promise<SignedAction>;

  /** Attack console: the scenarios and where they come from (mock simulation, or a recorded real run). */
  attackPlan(): Promise<AttackPlan>;
  /** Play one scenario of the plan. In relay mode this replays the recorded result; it sends nothing. */
  runAttack(scenarioId: string): Promise<AttackResult>;
}

/** Thrown when the user declines a signature in the UI preview or the wallet. */
export class UserRejected extends Error {
  constructor() {
    super("Signature request declined");
    this.name = "UserRejected";
  }
}
