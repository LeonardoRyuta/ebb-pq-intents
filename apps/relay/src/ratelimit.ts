// SPDX-License-Identifier: MIT
/** A simple in-memory fixed-window rate limiter, keyed by (bucket, client ip). */

export interface RateRule {
  /** Requests allowed per window. */
  max: number;
  windowMs: number;
}

export class RateLimiter {
  readonly #hits = new Map<string, { count: number; resetAt: number }>();
  readonly #now: () => number;
  #lastSweep = 0;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Count a hit. Returns `undefined` if allowed, else the seconds until the window resets. */
  hit(bucket: string, client: string, rule: RateRule): number | undefined {
    const now = this.#now();
    this.#sweep(now);
    const key = `${bucket}|${client}`;
    let e = this.#hits.get(key);
    if (!e || e.resetAt <= now) {
      e = { count: 0, resetAt: now + rule.windowMs };
      this.#hits.set(key, e);
    }
    e.count++;
    if (e.count > rule.max) return Math.max(1, Math.ceil((e.resetAt - now) / 1000));
    return undefined;
  }

  #sweep(now: number): void {
    if (now - this.#lastSweep < 60_000) return;
    this.#lastSweep = now;
    for (const [k, e] of this.#hits) if (e.resetAt <= now) this.#hits.delete(k);
  }
}

/** Route groups and their limits (per client ip). */
export const DEFAULT_RATE_RULES: Readonly<Record<string, RateRule>> = {
  orders_post: { max: 30, windowMs: 60_000 },
  relay: { max: 10, windowMs: 60_000 },
  lcd: { max: 120, windowMs: 60_000 },
  solver_log: { max: 1200, windowMs: 60_000 },
  read: { max: 600, windowMs: 60_000 },
};
