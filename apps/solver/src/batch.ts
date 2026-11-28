// SPDX-License-Identifier: MIT
/**
 * Batching decision. Every tx uses one window slot and pays the 21k base once, so profitable fills found in the
 * same tick go out together through `fillBatch`, packed greedily (most profitable first) under three limits:
 *  - at most `maxPerTx` fills (default 10);
 *  - the 30M per-tx gas cap (we use a modelled gas figure with headroom, `maxGasPerTx` default 20M);
 *  - the public RPC's ~128 KB JSON body limit (R2 §1): a fill carrying a 4627-byte ML-DSA signature is about
 *    5.3 KB of calldata, i.e. ~10.6 KB hex in the request body. Default budget 110,000 body bytes.
 * `fillBatch` is atomic, so a bad fill reverts the whole batch: the executor splits a batch whose estimate
 * reverts (see solver.ts).
 */
import type { FillParams } from "@ebb/sdk";
import type { Hex } from "viem";

export interface Candidate {
  orderHash: Hex;
  fill: FillParams;
  /** Expected profit in buy-token units (only used for ordering within the same token). */
  profit: bigint;
  profitBps: number;
  /** Modelled gas of this fill inside a batch. */
  gas: bigint;
}

export interface BatchLimits {
  maxPerTx: number;
  maxGasPerTx: bigint;
  maxBodyBytes: number;
}

export const DEFAULT_BATCH_LIMITS: BatchLimits = {
  maxPerTx: 10,
  maxGasPerTx: 20_000_000n,
  maxBodyBytes: 110_000,
};

/** Fixed overhead of a tx: 21k base plus the `fillBatch` loop/array decoding. */
export const BATCH_BASE_GAS = 40_000n;
/** Raw signed tx envelope (type-2 fields, signature) and JSON-RPC wrapper, in bytes. */
const TX_ENVELOPE_BYTES = 200;
const JSON_WRAPPER_BYTES = 120;

/** ABI-encoded size of one `FillParams` element: head words + order (15 words) + sellFill + sig length + data. */
export function fillCalldataBytes(sigBytes: number): number {
  const words =
    1 /* element offset */ + 15 /* order */ + 1 /* sig offset */ + 1 /* sellFill */ + 1 /* sig len */;
  return words * 32 + Math.ceil(sigBytes / 32) * 32;
}

/** JSON-RPC body size of a `fillBatch` tx carrying fills with these signature sizes. */
export function batchBodyBytes(sigSizes: readonly number[]): number {
  const calldata =
    4 + 32 * 2 /* array offset + length */ + sigSizes.reduce((s, n) => s + fillCalldataBytes(n), 0);
  return 2 * (calldata + TX_ENVELOPE_BYTES) + JSON_WRAPPER_BYTES;
}

const sigLen = (sig: Hex): number => (sig.length - 2) / 2;

/** Greedy packing, most profitable first (by bps, so different buy tokens compare fairly). */
export function planBatches(
  cands: readonly Candidate[],
  limits: BatchLimits = DEFAULT_BATCH_LIMITS,
): Candidate[][] {
  const sorted = [...cands].sort((a, b) => b.profitBps - a.profitBps || (b.profit > a.profit ? 1 : -1));
  const batches: Candidate[][] = [];
  let cur: Candidate[] = [];
  let gas = BATCH_BASE_GAS;
  let sizes: number[] = [];
  for (const c of sorted) {
    const s = sigLen(c.fill.sig);
    const fits =
      cur.length < limits.maxPerTx &&
      gas + c.gas <= limits.maxGasPerTx &&
      batchBodyBytes([...sizes, s]) <= limits.maxBodyBytes;
    if (!fits && cur.length > 0) {
      batches.push(cur);
      cur = [];
      gas = BATCH_BASE_GAS;
      sizes = [];
    }
    cur.push(c);
    gas += c.gas;
    sizes.push(s);
  }
  if (cur.length > 0) batches.push(cur);
  return batches;
}
