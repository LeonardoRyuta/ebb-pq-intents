// SPDX-License-Identifier: MIT
/**
 * A 30-second cache in front of `pqcKeyStatus`. The cached key is good enough to throw away junk quickly, but a
 * key can rotate at any time, so the order path re-reads it fresh ({@link KeyCache.fresh}) right before it
 * accepts anything: an order is never stored on the strength of a stale key.
 */
import { type Address, canonicalAddress, type KeyStatus } from "@ebb/sdk";
import type { KeyStatusProvider } from "./chain.js";

export const KEY_CACHE_TTL_MS = 30_000;

export class KeyCache {
  readonly #provider: KeyStatusProvider;
  readonly #ttlMs: number;
  readonly #now: () => number;
  readonly #entries = new Map<Address, { status: KeyStatus; at: number }>();
  readonly #maxEntries: number;

  constructor(
    provider: KeyStatusProvider,
    opts: { ttlMs?: number; now?: () => number; maxEntries?: number } = {},
  ) {
    this.#provider = provider;
    this.#ttlMs = opts.ttlMs ?? KEY_CACHE_TTL_MS;
    this.#now = opts.now ?? Date.now;
    this.#maxEntries = opts.maxEntries ?? 10_000;
  }

  /** The cached status if younger than the TTL, else a fresh read. */
  async get(maker: Address): Promise<KeyStatus> {
    const key = canonicalAddress(maker);
    const hit = this.#entries.get(key);
    if (hit && this.#now() - hit.at < this.#ttlMs) return hit.status;
    return this.fresh(key);
  }

  /** Always read the chain, and refresh the cache with the result. */
  async fresh(maker: Address): Promise<KeyStatus> {
    const key = canonicalAddress(maker);
    const status = await this.#provider(key);
    if (this.#entries.size >= this.#maxEntries) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
    this.#entries.delete(key);
    this.#entries.set(key, { status, at: this.#now() });
    return status;
  }

  invalidate(maker: Address): void {
    this.#entries.delete(canonicalAddress(maker));
  }
}
