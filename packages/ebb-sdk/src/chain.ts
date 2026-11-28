// SPDX-License-Identifier: MIT
/**
 * viem clients, the `pqcKeyStatus` reader and typed wrappers around `EbbSettlement` (docs/SPEC.md §3–§4).
 * Browser-safe.
 */
import {
  type Account,
  type Chain,
  type ContractFunctionArgs,
  type ContractFunctionReturnType,
  createPublicClient,
  createWalletClient,
  decodeFunctionResult,
  defineChain,
  encodeFunctionData,
  type Hash,
  type HttpTransport,
  http,
  keccak256,
  type PublicClient,
  size,
  type Transport,
  type WalletClient,
} from "viem";
import { EBB_SETTLEMENT_ABI, EBB_TEST_TOKEN_ABI, PQC_KEY_STATUS_ABI } from "./abi.js";
import { type EbbNetwork, PQC_KEY_STATUS_ADDRESS, QORE_TESTNET } from "./config.js";
import type { MessageDomain } from "./messages.js";
import { ALGORITHM_ML_DSA_87, ML_DSA_87_PUBLIC_KEY_LENGTH } from "./signer.js";
import { type Address, canonicalAddress, type Hex, normalizeOrder, type Order } from "./types.js";

/**
 * Cloudflare in front of the public EVM RPC answers 403 (error 1010) to some non-browser User-Agents. Outside a
 * browser we send this one; in a browser the UA is left alone (it cannot be set there anyway).
 */
export const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; ebb-sdk/0.1; +https://github.com/ebb-pq-intents)";

/** True when running in a browser-like environment (a DOM is present). */
export function isBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

export interface TransportOptions {
  /** Override the UA outside the browser; `false` sends the runtime default. Ignored in a browser. */
  userAgent?: string | false;
  timeoutMs?: number;
  retryCount?: number;
}

/** viem HTTP transport with the Cloudflare-safe User-Agent outside the browser. */
export function ebbTransport(url: string, opts: TransportOptions = {}): HttpTransport {
  const ua = opts.userAgent === undefined ? DEFAULT_USER_AGENT : opts.userAgent;
  const headers: Record<string, string> = {};
  if (!isBrowser() && ua !== false) headers["User-Agent"] = ua;
  return http(url, {
    fetchOptions: { headers },
    timeout: opts.timeoutMs ?? 20_000,
    retryCount: opts.retryCount ?? 2,
  });
}

/** A viem `Chain` for an Ebb network (QoreChain testnet by default). */
export function ebbChain(network: EbbNetwork = QORE_TESTNET): Chain {
  return defineChain({
    id: network.chainId,
    name: network.name,
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [network.evmRpc] } },
    testnet: true,
  });
}

export interface ClientOptions extends TransportOptions {
  network?: EbbNetwork;
  /** Defaults to `network.evmRpc`. */
  rpcUrl?: string;
}

export function createEbbPublicClient(opts: ClientOptions = {}): PublicClient<HttpTransport, Chain> {
  const network = opts.network ?? QORE_TESTNET;
  return createPublicClient({
    chain: ebbChain(network),
    transport: ebbTransport(opts.rpcUrl ?? network.evmRpc, opts),
  });
}

export function createEbbWalletClient(
  account: Account,
  opts: ClientOptions = {},
): WalletClient<HttpTransport, Chain, Account> {
  const network = opts.network ?? QORE_TESTNET;
  return createWalletClient({
    account,
    chain: ebbChain(network),
    transport: ebbTransport(opts.rpcUrl ?? network.evmRpc, opts),
  });
}

// ── pqcKeyStatus ────────────────────────────────────────────────────────────

/** The precompile is inactive or returned something too short to decode (SPEC §3: fail closed). */
export class PqcUnavailableError extends Error {
  override readonly name = "PqcUnavailableError";
}

/** The account has no usable key: not registered, wrong algorithm, no proof of possession or bad length. */
export class PqcKeyNotProvenError extends Error {
  override readonly name = "PqcKeyNotProvenError";
  constructor(
    readonly account: Address,
    readonly status: KeyStatus,
  ) {
    super(`${account} has no proven ML-DSA-87 key registered`);
  }
}

export interface KeyStatus {
  registered: boolean;
  algorithmId: number;
  /** The registered public key (`0x` if none). */
  publicKey: Hex;
  possessionProven: boolean;
  /** `registered && algorithmId == 1 && possessionProven && pubkey.length == 2592` (the contract's rule). */
  usable: boolean;
  /** `keccak256(pubkey)`: the contract's `approvedKeyHash` for this key. Present when `usable`. */
  keyHash?: Hex;
}

/** Minimum return size of the 4-tuple `(bool, uint8, bytes, bool)`: 4 head words + length word. */
const KEY_STATUS_MIN_RETURN = 160;

/**
 * Read `pqcKeyStatus(address)` at `0x…0a02` with our own 4-output ABI. Throws {@link PqcUnavailableError} on
 * empty or short return data (mainnet today), exactly like the contract.
 */
export async function readKeyStatus(
  client: Pick<PublicClient, "call">,
  account: Address,
): Promise<KeyStatus> {
  const who = canonicalAddress(account, "account");
  const data = encodeFunctionData({ abi: PQC_KEY_STATUS_ABI, functionName: "pqcKeyStatus", args: [who] });
  const res = await client.call({ to: PQC_KEY_STATUS_ADDRESS, data });
  const ret = res.data;
  if (ret === undefined || size(ret) < KEY_STATUS_MIN_RETURN) {
    throw new PqcUnavailableError("pqcKeyStatus precompile unavailable (empty or short return data)");
  }
  let decoded: readonly [boolean, number, Hex, boolean];
  try {
    decoded = decodeFunctionResult({ abi: PQC_KEY_STATUS_ABI, functionName: "pqcKeyStatus", data: ret });
  } catch (e) {
    throw new PqcUnavailableError(`pqcKeyStatus returned undecodable data: ${(e as Error).message}`);
  }
  const [registered, algorithmId, publicKey, possessionProven] = decoded;
  const usable =
    registered &&
    algorithmId === ALGORITHM_ML_DSA_87 &&
    possessionProven &&
    size(publicKey) === ML_DSA_87_PUBLIC_KEY_LENGTH;
  const status: KeyStatus = { registered, algorithmId, publicKey, possessionProven, usable };
  if (usable) status.keyHash = keccak256(publicKey);
  return status;
}

/** {@link readKeyStatus}, then return the public key or throw {@link PqcKeyNotProvenError}. */
export async function requireUsableKey(client: Pick<PublicClient, "call">, account: Address): Promise<Hex> {
  const status = await readKeyStatus(client, account);
  if (!status.usable) throw new PqcKeyNotProvenError(canonicalAddress(account), status);
  return status.publicKey;
}

// ── settlement ──────────────────────────────────────────────────────────────

/** Explicit fee/gas/nonce settings. Set them: the EVM window charges `gas × maxFeePerGas` per tx. */
export interface TxOverrides {
  gas?: bigint;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  nonce?: number;
}

export interface OrderState {
  filledSell: bigint;
  approvedKeyHash: Hex;
}

export interface FillParams {
  order: Order;
  /** The order signature; may be `0x` once the order's approval is cached for the current key. */
  sig: Hex;
  sellFill: bigint;
}

export interface SettlementClientOptions {
  address: Address;
  publicClient: PublicClient<Transport, Chain>;
  walletClient?: WalletClient<Transport, Chain, Account>;
}

/** Typed access to one deployed `EbbSettlement`. Write methods return the tx hash without waiting. */
export class EbbSettlementClient {
  readonly address: Address;
  readonly publicClient: PublicClient<Transport, Chain>;
  readonly walletClient: WalletClient<Transport, Chain, Account> | undefined;

  constructor(opts: SettlementClientOptions) {
    this.address = canonicalAddress(opts.address, "settlement");
    this.publicClient = opts.publicClient;
    this.walletClient = opts.walletClient;
  }

  /** The message domain for this deployment. */
  get domain(): MessageDomain {
    return { chainId: this.publicClient.chain.id, settlement: this.address };
  }

  // views
  balanceOf(owner: Address, token: Address): Promise<bigint> {
    return this.read("balanceOf", [canonicalAddress(owner), canonicalAddress(token)]);
  }

  async orderState(orderHash: Hex): Promise<OrderState> {
    const [filledSell, approvedKeyHash] = await this.read("orderState", [orderHash]);
    return { filledSell, approvedKeyHash };
  }

  /** Cancellation is keyed per maker: only `maker` can cancel under its own address. */
  isCancelled(maker: Address, orderHash: Hex): Promise<boolean> {
    return this.read("isCancelled", [canonicalAddress(maker), orderHash]);
  }

  makerEpoch(maker: Address): Promise<number> {
    return this.read("makerEpoch", [canonicalAddress(maker)]);
  }

  withdrawNonce(maker: Address): Promise<bigint> {
    return this.read("withdrawNonce", [canonicalAddress(maker)]);
  }

  orderMessage(order: Order): Promise<Hex> {
    return this.read("orderMessage", [normalizeOrder(order)]);
  }

  cancelMessage(maker: Address, orderHashes: readonly Hex[]): Promise<Hex> {
    return this.read("cancelMessage", [canonicalAddress(maker), orderHashes]);
  }

  epochMessage(maker: Address, newEpoch: number): Promise<Hex> {
    return this.read("epochMessage", [canonicalAddress(maker), newEpoch]);
  }

  withdrawMessage(
    maker: Address,
    token: Address,
    amount: bigint,
    to: Address,
    nonce: bigint,
    deadline: bigint,
  ): Promise<Hex> {
    return this.read("withdrawMessage", [maker, token, amount, to, nonce, deadline]);
  }

  // writes
  deposit(token: Address, amount: bigint, onBehalfOf: Address, o: TxOverrides = {}): Promise<Hash> {
    return this.write("deposit", [canonicalAddress(token), amount, canonicalAddress(onBehalfOf)], o);
  }

  fill(order: Order, sig: Hex, sellFill: bigint, o: TxOverrides = {}): Promise<Hash> {
    return this.write("fill", [normalizeOrder(order), sig, sellFill], o);
  }

  fillBatch(fills: readonly FillParams[], o: TxOverrides = {}): Promise<Hash> {
    return this.write(
      "fillBatch",
      [fills.map((f) => ({ order: normalizeOrder(f.order), sig: f.sig, sellFill: f.sellFill }))],
      o,
    );
  }

  cancel(maker: Address, orderHashes: readonly Hex[], sig: Hex, o: TxOverrides = {}): Promise<Hash> {
    return this.write("cancel", [canonicalAddress(maker), orderHashes, sig], o);
  }

  bumpEpoch(maker: Address, newEpoch: number, sig: Hex, o: TxOverrides = {}): Promise<Hash> {
    return this.write("bumpEpoch", [canonicalAddress(maker), newEpoch, sig], o);
  }

  withdraw(
    p: {
      maker: Address;
      token: Address;
      amount: bigint;
      to: Address;
      nonce: bigint;
      deadline: bigint;
      signature: Hex;
    },
    o: TxOverrides = {},
  ): Promise<Hash> {
    return this.write(
      "withdraw",
      [
        canonicalAddress(p.maker),
        canonicalAddress(p.token),
        p.amount,
        canonicalAddress(p.to),
        p.nonce,
        p.deadline,
        p.signature,
      ],
      o,
    );
  }

  /** Estimate gas for a write (eth_estimateGas needs no window). */
  estimate<F extends WriteName>(functionName: F, args: WriteArgs<F>, from: Address): Promise<bigint> {
    return this.publicClient.estimateContractGas({
      address: this.address,
      abi: EBB_SETTLEMENT_ABI,
      functionName,
      args,
      account: from,
    } as never);
  }

  private read<F extends ViewName>(functionName: F, args: ViewArgs<F>): Promise<ViewResult<F>> {
    return this.publicClient.readContract({
      address: this.address,
      abi: EBB_SETTLEMENT_ABI,
      functionName,
      args,
    } as never) as Promise<ViewResult<F>>;
  }

  private write<F extends WriteName>(functionName: F, args: WriteArgs<F>, o: TxOverrides): Promise<Hash> {
    const w = this.walletClient;
    if (!w) throw new Error("EbbSettlementClient: a walletClient is required to send transactions");
    return w.writeContract({
      address: this.address,
      abi: EBB_SETTLEMENT_ABI,
      functionName,
      args,
      account: w.account,
      chain: w.chain,
      ...o,
    } as never);
  }
}

type SettlementAbi = typeof EBB_SETTLEMENT_ABI;
type AbiFn = Extract<SettlementAbi[number], { type: "function" }>;
type ViewName = Extract<AbiFn, { stateMutability: "view" }>["name"];
type WriteName = Extract<AbiFn, { stateMutability: "nonpayable" }>["name"];
type ViewArgs<F extends ViewName> = ContractFunctionArgs<SettlementAbi, "view", F>;
type ViewResult<F extends ViewName> = ContractFunctionReturnType<SettlementAbi, "view", F>;
type WriteArgs<F extends WriteName> = ContractFunctionArgs<SettlementAbi, "nonpayable", F>;

// ── demo tokens ─────────────────────────────────────────────────────────────

export function readTokenBalance(
  client: PublicClient<Transport, Chain>,
  token: Address,
  owner: Address,
): Promise<bigint> {
  return client.readContract({
    address: token,
    abi: EBB_TEST_TOKEN_ABI,
    functionName: "balanceOf",
    args: [owner],
  });
}

export function readTokenDecimals(client: PublicClient<Transport, Chain>, token: Address): Promise<number> {
  return client.readContract({ address: token, abi: EBB_TEST_TOKEN_ABI, functionName: "decimals" });
}

export function readAllowance(
  client: PublicClient<Transport, Chain>,
  token: Address,
  owner: Address,
  spender: Address,
): Promise<bigint> {
  return client.readContract({
    address: token,
    abi: EBB_TEST_TOKEN_ABI,
    functionName: "allowance",
    args: [owner, spender],
  });
}

export function approveToken(
  wallet: WalletClient<Transport, Chain, Account>,
  token: Address,
  spender: Address,
  amount: bigint,
  o: TxOverrides = {},
): Promise<Hash> {
  return wallet.writeContract({
    address: token,
    abi: EBB_TEST_TOKEN_ABI,
    functionName: "approve",
    args: [spender, amount],
    account: wallet.account,
    chain: wallet.chain,
    ...o,
  } as never);
}

/** `EbbTestToken.mint(to, amount)` (demo tokens only; capped per call by the contract). */
export function mintTestToken(
  wallet: WalletClient<Transport, Chain, Account>,
  token: Address,
  to: Address,
  amount: bigint,
  o: TxOverrides = {},
): Promise<Hash> {
  return wallet.writeContract({
    address: token,
    abi: EBB_TEST_TOKEN_ABI,
    functionName: "mint",
    args: [to, amount],
    account: wallet.account,
    chain: wallet.chain,
    ...o,
  } as never);
}
