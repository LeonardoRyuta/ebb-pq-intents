// SPDX-License-Identifier: MIT
/**
 * `WindowedSender`: a serial EVM transaction queue that only ever sends through a live, scoped EVM
 * authorisation window, and renews that window safely.
 *
 * Per send:
 *  1. Explicit gas: `estimateGas × 1.2` (an estimate needs no window and costs nothing, so a tx that would
 *     revert is caught here for free). A tight `maxFeePerGas = baseFee × 1.25 + tip`. The window charges
 *     `gasLimit × maxFeePerGas` at admission, so loose limits burn budget.
 *  2. Check the window covers `minBlocks`, `minTxs`, `budgetFor(gas, maxFee) × valueMultiplier` and every
 *     target. If not: RENEW (below) first.
 *  3. Take a nonce from the WindowManager, sign and send. Classify any failure:
 *       no-window / exhausted → renew, retry once
 *       nonce-too-low         → resync the nonce, retry (twice at most)
 *       scope                 → config bug: no renew loop, report and skip
 *       revert                → report (the caller marks the order bad)
 *     The local nonce is resynced after every failure (a refused tx consumes nothing).
 *
 * Renewal protocol (a re-open REPLACES the window and consumes one EVM nonce): pause the queue → await the
 * receipts of every tx in flight → open → wait for inclusion (WindowManager does) → `resyncNonce` → resume.
 */
import {
  type Address,
  budgetFor,
  type EvmWindowStatus,
  type WindowRequirement,
  windowSatisfies,
} from "@ebb/sdk";
import type { Abi, Hash, Hex } from "viem";
import { classifySendError, revertName, type SendErrorKind } from "./classify.js";

/** The subset of `@ebb/sdk/node`'s `WindowManager` the sender needs (mockable). */
export interface WindowLike {
  status(): Promise<EvmWindowStatus>;
  ensureWindow(
    req?: WindowRequirement,
  ): Promise<{ opened: boolean; window: EvmWindowStatus; txHash?: string }>;
  open(): Promise<{ txHash: string; window: EvmWindowStatus; nonce: number }>;
  takeNonce(): Promise<number>;
  resyncNonce(): Promise<number>;
}

export interface Fees {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

export interface Receipt {
  status: "success" | "reverted";
  blockNumber: bigint;
  gasUsed: bigint;
}

/** The chain-facing operations (mockable). */
export interface TxChain {
  estimateGas(tx: { to: Address; data: Hex }): Promise<bigint>;
  fees(): Promise<Fees>;
  send(tx: { to: Address; data: Hex; gas: bigint; nonce: number } & Fees): Promise<Hash>;
  waitReceipt(hash: Hash): Promise<Receipt>;
}

export interface TxRequest {
  label: string;
  to: Address;
  data: Hex;
}

export type SendResult =
  | { ok: true; hash: Hash; gas: bigint; fees: Fees; receipt: Promise<Receipt> }
  | { ok: false; kind: SendErrorKind; stage: "estimate" | "send"; reason?: string; message: string };

export interface WindowPolicy {
  minBlocks: number;
  minTxs: number;
  /** The window must hold this many worst-case txs of value. */
  valueMultiplier: bigint;
  /** Every tx recipient the sender may use; at most 16. */
  targets: readonly Address[];
}

export interface SenderEvent {
  kind: "window" | "send" | "error";
  message: string;
  details?: Record<string, unknown>;
}

export interface WindowedSenderOptions {
  window: WindowLike;
  chain: TxChain;
  policy: WindowPolicy;
  /** For decoding custom errors in revert data. */
  abi?: Abi;
  /** gas = estimate × gasMultiplierPct / 100. Default 120. */
  gasMultiplierPct?: bigint;
  /** Per-tx gas cap of the chain. Default 30,000,000. */
  maxGas?: bigint;
  /** Max txs awaiting a receipt before the queue waits. Default 4. */
  maxInflight?: number;
  onEvent?: (e: SenderEvent) => void;
}

export type SenderState = "running" | "renewing" | "stopped";

export const TX_GAS_CAP = 30_000_000n;

export class WindowedSender {
  readonly #o: WindowedSenderOptions;
  readonly #inflight = new Set<Promise<unknown>>();
  #tail: Promise<unknown> = Promise.resolve();
  #state: SenderState = "running";
  #renewals = 0;

  constructor(o: WindowedSenderOptions) {
    if (o.policy.targets.length > 16) throw new RangeError("a window admits at most 16 targets");
    this.#o = o;
  }

  get state(): SenderState {
    return this.#state;
  }

  get renewals(): number {
    return this.#renewals;
  }

  get inflight(): number {
    return this.#inflight.size;
  }

  /** Queue a tx. Sends are strictly serial (one nonce sequence). Never rejects: failures are results. */
  send(req: TxRequest): Promise<SendResult> {
    const run = this.#tail.then(() => this.#sendNow(req));
    this.#tail = run.catch(() => undefined);
    return run.catch((e: unknown) => ({
      ok: false as const,
      kind: "unknown" as const,
      stage: "send" as const,
      message: (e as Error).message,
    }));
  }

  /** Estimate with the safety margin; throws on a revert (the caller sees it in `send`'s result). */
  async gasFor(req: { to: Address; data: Hex }): Promise<bigint> {
    const est = await this.#o.chain.estimateGas(req);
    return (est * (this.#o.gasMultiplierPct ?? 120n)) / 100n;
  }

  /** Wait for queued sends and every receipt in flight (graceful shutdown). */
  async drain(): Promise<void> {
    await this.#tail;
    await Promise.allSettled([...this.#inflight]);
  }

  /** Stop accepting work after the queue drains. */
  async stop(): Promise<void> {
    await this.drain();
    this.#state = "stopped";
  }

  #emit(kind: SenderEvent["kind"], message: string, details?: Record<string, unknown>): void {
    this.#o.onEvent?.({ kind, message, ...(details ? { details } : {}) });
  }

  #requirement(gas: bigint, fees: Fees): WindowRequirement {
    const p = this.#o.policy;
    return {
      minBlocks: p.minBlocks,
      minTxs: p.minTxs,
      minValueUqor: budgetFor(gas, fees.maxFeePerGas) * p.valueMultiplier,
      targets: [...p.targets],
    };
  }

  /** The renewal protocol. `force` re-opens even if the window looks fine (the chain refused it). */
  async #renew(reason: string, req: WindowRequirement, force: boolean): Promise<void> {
    this.#state = "renewing";
    this.#emit("window", "renewing window: pausing sends", { reason, inflight: this.#inflight.size });
    try {
      await Promise.allSettled([...this.#inflight]);
      const res = force
        ? { ...(await this.#o.window.open()), opened: true }
        : await this.#o.window.ensureWindow(req);
      const nonce = await this.#o.window.resyncNonce();
      this.#renewals++;
      this.#emit("window", res.opened ? "window opened" : "window already sufficient", {
        reason,
        txHash: res.txHash,
        nonce,
        expiryHeight: res.window.expiryHeight.toString(),
        maxTxs: res.window.maxTxs.toString(),
        maxValueUqor: res.window.maxValue.toString(),
        allowedTargets: res.window.allowedTargets,
      });
    } finally {
      if (this.#state === "renewing") this.#state = "running";
    }
  }

  async #sendNow(req: TxRequest): Promise<SendResult> {
    if (this.#state === "stopped") {
      return { ok: false, kind: "unknown", stage: "send", message: "sender stopped" };
    }
    if (!this.#o.policy.targets.map((t) => t.toLowerCase()).includes(req.to.toLowerCase())) {
      const message = `${req.label}: ${req.to} is not in the window policy targets`;
      this.#emit("error", message);
      return { ok: false, kind: "scope", stage: "send", message };
    }
    while (this.#inflight.size >= (this.#o.maxInflight ?? 4)) await Promise.race([...this.#inflight]);

    // 1. gas and fees
    let gas: bigint;
    try {
      gas = await this.gasFor(req);
    } catch (e) {
      const kind = classifySendError(e);
      const reason = this.#o.abi ? revertName(e, this.#o.abi) : undefined;
      return {
        ok: false,
        kind,
        stage: "estimate",
        ...(reason ? { reason } : {}),
        message: (e as Error).message,
      };
    }
    const cap = this.#o.maxGas ?? TX_GAS_CAP;
    if (gas > cap) {
      return { ok: false, kind: "invalid", stage: "estimate", message: `gas ${gas} exceeds the ${cap} cap` };
    }
    const fees = await this.#o.chain.fees();
    const need = this.#requirement(gas, fees);

    // 2. proactive window check
    const w = await this.#o.window.status();
    if (!windowSatisfies(w, need)) await this.#renew("window below policy", need, false);

    // 3. send with classified retries
    let windowRetries = 1;
    let nonceRetries = 2;
    for (;;) {
      const nonce = await this.#o.window.takeNonce();
      try {
        const hash = await this.#o.chain.send({ to: req.to, data: req.data, gas, nonce, ...fees });
        const receipt = this.#o.chain.waitReceipt(hash);
        const tracked = receipt.catch(() => undefined).finally(() => this.#inflight.delete(tracked));
        this.#inflight.add(tracked);
        this.#emit("send", `${req.label} sent`, { hash, nonce, gas: gas.toString() });
        return { ok: true, hash, gas, fees, receipt };
      } catch (e) {
        const kind = classifySendError(e);
        await this.#o.window.resyncNonce();
        if (kind === "nonce-too-low" && nonceRetries-- > 0) {
          this.#emit("window", "nonce too low: resynced, retrying", { label: req.label });
          continue;
        }
        if ((kind === "no-window" || kind === "exhausted") && windowRetries-- > 0) {
          await this.#renew(kind, need, true);
          continue;
        }
        const reason = kind === "revert" && this.#o.abi ? revertName(e, this.#o.abi) : undefined;
        if (kind === "scope") {
          this.#emit("error", `${req.label}: refused by window scope (allowed_targets); not renewing`, {
            to: req.to,
          });
        }
        return {
          ok: false,
          kind,
          stage: "send",
          ...(reason ? { reason } : {}),
          message: (e as Error).message,
        };
      }
    }
  }
}
