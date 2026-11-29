// SPDX-License-Identifier: MIT
/**
 * `WindowManager`: keeps a scoped EVM authorisation window open for a long-running bot or the CLI.
 *
 * - Opens with `openEvmWindowMsg({ sender, blocks, maxTxs, maxValue, allowedTargets })`, hybrid-signed by
 *   `EthNativeSigner({ signMode: "hybrid", rest })` and broadcast through a cosmjs `StargateClient` (the
 *   workshop `scripts/window.ts` pattern).
 * - Polls `GET /qorechain/pqc/v1/evm_window/{qor1}`.
 * - There is no "extend": `ensureWindow` re-opens (which REPLACES the window) and waits for inclusion.
 * - Opening consumes one EVM nonce, so the manager owns a local nonce counter, re-read from the chain after
 *   every open. All opens and nonce reservations are serialised by one mutex: no double-open, no nonce handed
 *   out while an open is in flight.
 */
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, fetchEvmWindow, openEvmWindowMsg, type UnifiedAccount } from "@qorechain/sdk";
import type { Chain, PublicClient, Transport } from "viem";
import { type EbbNetwork, QORE_TESTNET } from "../config.js";
import { type Address, canonicalAddress } from "../types.js";
import {
  budgetFor,
  classifyWindowError,
  type EvmWindowStatus,
  MAX_WINDOW_BLOCKS,
  MAX_WINDOW_TARGETS,
  MAX_WINDOW_TXS,
  parseWindowStatus,
  type WindowErrorKind,
  type WindowLike,
  type WindowRequirement,
  windowSatisfies,
} from "../window.js";
import { accountSequence, type FetchFn, NATIVE_FEE, NativeTxError, uaFetch } from "./cosmos.js";

export interface WindowOpenParams {
  /** 1 … 17,280 blocks (~1.45 s each on testnet). */
  blocks: bigint | number;
  /** 1 … 1,000 txs. */
  maxTxs: bigint | number;
  /** > 0 uqor; bounds Σ(value + gasLimit × maxFeePerGas) of admitted txs. */
  maxValueUqor: bigint;
  /** ≤ 16 recipients. Empty/absent = unscoped: admits every recipient and contract creation (needed to deploy). */
  allowedTargets?: readonly Address[];
}

/** The chain-facing operations, injectable for tests. */
export interface WindowBackend {
  fetchWindow(): Promise<EvmWindowStatus>;
  /** Broadcast `MsgOpenEVMWindow` and resolve once it is included (non-zero code must reject). */
  openWindow(p: Required<WindowOpenParams>): Promise<{ txHash: string; height?: number }>;
  /** `eth_getTransactionCount(evm, "pending")`. */
  evmNonce(): Promise<number>;
}

export interface WindowManagerOptions {
  backend: WindowBackend;
  /** Used by `ensureWindow` when it has to open; overridable per call. */
  defaults: WindowOpenParams;
  /** Poll interval while waiting for a new window to show up. Default 1500 ms. */
  pollIntervalMs?: number;
  /** Give up waiting for the window after this long. Default 60 s. */
  inclusionTimeoutMs?: number;
  /** Optional structured log sink (no secrets are ever passed). */
  log?: (event: string, data?: Record<string, unknown>) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface OpenResult {
  txHash: string;
  window: EvmWindowStatus;
  /** The fresh EVM nonce read after the open was included. */
  nonce: number;
}

export interface EnsureResult {
  opened: boolean;
  window: EvmWindowStatus;
  txHash?: string;
}

export interface EnsureOptions extends WindowRequirement {
  /** Overrides of `defaults` for an open triggered by this call. */
  open?: Partial<WindowOpenParams>;
}

/** The window did not become visible after a successful open. */
export class WindowTimeoutError extends Error {
  override readonly name = "WindowTimeoutError";
}

/** A promise-chain mutex. */
class Mutex {
  #tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#tail.then(fn, fn);
    this.#tail = next.catch(() => undefined);
    return next;
  }
}

/** Validate and normalise open parameters against the chain's limits. */
export function checkOpenParams(p: WindowOpenParams): Required<WindowOpenParams> {
  const blocks = BigInt(p.blocks);
  const maxTxs = BigInt(p.maxTxs);
  if (blocks < 1n || blocks > BigInt(MAX_WINDOW_BLOCKS))
    throw new RangeError(`blocks must be 1..${MAX_WINDOW_BLOCKS}`);
  if (maxTxs < 1n || maxTxs > BigInt(MAX_WINDOW_TXS))
    throw new RangeError(`maxTxs must be 1..${MAX_WINDOW_TXS}`);
  if (p.maxValueUqor <= 0n) throw new RangeError("maxValueUqor must be positive");
  const targets = [...new Set((p.allowedTargets ?? []).map((t) => canonicalAddress(t, "allowedTargets")))];
  if (targets.length > MAX_WINDOW_TARGETS)
    throw new RangeError(`at most ${MAX_WINDOW_TARGETS} allowedTargets`);
  return { blocks, maxTxs, maxValueUqor: p.maxValueUqor, allowedTargets: targets };
}

export class WindowManager implements WindowLike {
  readonly #backend: WindowBackend;
  readonly #defaults: WindowOpenParams;
  readonly #pollMs: number;
  readonly #timeoutMs: number;
  readonly #log: (event: string, data?: Record<string, unknown>) => void;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #mutex = new Mutex();
  #nonce: number | undefined;

  constructor(opts: WindowManagerOptions) {
    this.#backend = opts.backend;
    this.#defaults = opts.defaults;
    checkOpenParams(opts.defaults);
    this.#pollMs = opts.pollIntervalMs ?? 1500;
    this.#timeoutMs = opts.inclusionTimeoutMs ?? 60_000;
    this.#log = opts.log ?? (() => undefined);
    this.#sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** A manager backed by `@qorechain/sdk` for a unified account. */
  static forAccount(
    account: UnifiedAccount,
    opts: Omit<WindowManagerOptions, "backend"> & {
      publicClient: PublicClient<Transport, Chain>;
      network?: EbbNetwork;
      fetch?: FetchFn;
    },
  ): WindowManager {
    const backend = new QoreSdkWindowBackend(
      account,
      opts.publicClient,
      opts.network ?? QORE_TESTNET,
      opts.fetch,
    );
    return new WindowManager({ ...opts, backend });
  }

  /** Window cost bound of one tx, in uqor. */
  budgetFor(gasLimit: bigint, maxFeePerGas: bigint, value = 0n): bigint {
    return budgetFor(gasLimit, maxFeePerGas, value);
  }

  /** Classify a refusal (codes 26/27/28/62, `nonce too low`, no PQC key). */
  classify(err: unknown): WindowErrorKind | undefined {
    return classifyWindowError(err);
  }

  /** Current window (not serialised; safe to call any time). */
  status(): Promise<EvmWindowStatus> {
    return this.#backend.fetchWindow();
  }

  /** Open (replace) the window unconditionally and wait for it. Prefer {@link ensureWindow}. */
  open(overrides: Partial<WindowOpenParams> = {}): Promise<OpenResult> {
    return this.#mutex.run(() => this.#openLocked(overrides));
  }

  /**
   * Make sure a window satisfying `req` is live; open (replace) one if not. Concurrent callers are serialised:
   * the second sees the window the first opened and does not open again.
   */
  ensureWindow(req: EnsureOptions = {}): Promise<EnsureResult> {
    return this.#mutex.run(async () => {
      const current = await this.#backend.fetchWindow();
      const targets = req.targets ?? req.open?.allowedTargets ?? this.#defaults.allowedTargets;
      const need: WindowRequirement = { ...req, ...(targets ? { targets } : {}) };
      if (windowSatisfies(current, need)) return { opened: false, window: current };
      this.#log("window.renew", {
        found: current.found,
        live: current.live,
        remainingBlocks: current.remainingBlocks.toString(),
        remainingTxs: current.remainingTxs.toString(),
        remainingValue: current.remainingValue.toString(),
      });
      const res = await this.#openLocked(
        req.unscoped ? { ...req.open, allowedTargets: [] } : (req.open ?? {}),
      );
      if (!windowSatisfies(res.window, need)) {
        throw new Error(
          "the newly opened window does not satisfy the requirement; raise the open parameters",
        );
      }
      return { opened: true, window: res.window, txHash: res.txHash };
    });
  }

  /**
   * Reserve the next EVM nonce (local counter, initialised from the chain). Waits for any open in flight, since
   * an open consumes a nonce. Call {@link resyncNonce} after a failed send.
   */
  takeNonce(): Promise<number> {
    return this.#mutex.run(async () => {
      if (this.#nonce === undefined) this.#nonce = await this.#backend.evmNonce();
      const n = this.#nonce;
      this.#nonce = n + 1;
      return n;
    });
  }

  /** Re-read the pending nonce from the chain (e.g. after `nonce too low` or a dropped tx). */
  resyncNonce(): Promise<number> {
    return this.#mutex.run(async () => {
      this.#nonce = await this.#backend.evmNonce();
      return this.#nonce;
    });
  }

  async #openLocked(overrides: Partial<WindowOpenParams>): Promise<OpenResult> {
    const params = checkOpenParams({ ...this.#defaults, ...overrides });
    this.#log("window.open", {
      blocks: params.blocks.toString(),
      maxTxs: params.maxTxs.toString(),
      maxValueUqor: params.maxValueUqor.toString(),
      allowedTargets: params.allowedTargets,
    });
    const { txHash, height } = await this.#backend.openWindow(params);
    const window = await this.#waitForWindow(params, height);
    // Opening advanced the account's nonce: re-read it before anyone signs an EVM tx.
    this.#nonce = await this.#backend.evmNonce();
    this.#log("window.opened", { txHash, nonce: this.#nonce, expiryHeight: window.expiryHeight.toString() });
    return { txHash, window, nonce: this.#nonce };
  }

  async #waitForWindow(p: Required<WindowOpenParams>, height?: number): Promise<EvmWindowStatus> {
    const deadline = Date.now() + this.#timeoutMs;
    for (;;) {
      const w = await this.#backend.fetchWindow();
      const fresh =
        w.found &&
        w.live &&
        w.maxTxs === BigInt(p.maxTxs) &&
        w.maxValue === p.maxValueUqor &&
        (height === undefined || w.openedHeight >= BigInt(height));
      if (fresh) return w;
      if (Date.now() >= deadline) throw new WindowTimeoutError("the opened window did not appear in time");
      await this.#sleep(this.#pollMs);
    }
  }
}

/** The real backend: `@qorechain/sdk` + cosmjs + viem. */
export class QoreSdkWindowBackend implements WindowBackend {
  readonly #account: UnifiedAccount;
  readonly #client: PublicClient<Transport, Chain>;
  readonly #network: EbbNetwork;
  readonly #fetch: FetchFn;

  constructor(
    account: UnifiedAccount,
    client: PublicClient<Transport, Chain>,
    network: EbbNetwork,
    fetchFn?: FetchFn,
  ) {
    this.#account = account;
    this.#client = client;
    this.#network = network;
    this.#fetch = fetchFn ?? uaFetch;
  }

  async fetchWindow(): Promise<EvmWindowStatus> {
    const w = await fetchEvmWindow({
      rest: this.#network.rest,
      address: this.#account.cosmos,
      fetch: this.#fetch,
    });
    return parseWindowStatus(w);
  }

  async openWindow(p: Required<WindowOpenParams>): Promise<{ txHash: string; height?: number }> {
    const acc = this.#account;
    const msg = openEvmWindowMsg({
      sender: acc.cosmos,
      blocks: BigInt(p.blocks),
      maxTxs: BigInt(p.maxTxs),
      maxValue: p.maxValueUqor,
      ...(p.allowedTargets.length > 0 ? { allowedTargets: p.allowedTargets } : {}),
    });
    const { accountNumber, sequence } = await accountSequence(this.#network.rest, acc.cosmos, this.#fetch);
    const signer = new EthNativeSigner(acc, {
      signMode: "hybrid",
      rest: this.#network.rest,
      fetch: this.#fetch,
    });
    const transport = await StargateClient.connect(this.#network.cometRpc);
    try {
      const res = await signer.signAndBroadcast(transport, {
        chainId: this.#network.cosmosChainId,
        accountNumber,
        sequence,
        fee: { amount: [...NATIVE_FEE.amount], gas: NATIVE_FEE.gas },
        messages: [msg],
      });
      if (res.code !== 0) {
        throw new NativeTxError(
          `MsgOpenEVMWindow failed with code ${res.code}: ${res.rawLog ?? ""}`,
          res.code,
          res.transactionHash,
          res.rawLog,
        );
      }
      return res.height === undefined
        ? { txHash: res.transactionHash }
        : { txHash: res.transactionHash, height: res.height };
    } finally {
      transport.disconnect();
    }
  }

  evmNonce(): Promise<number> {
    return this.#client.getTransactionCount({ address: this.#account.evm as Address, blockTag: "pending" });
  }
}
