// SPDX-License-Identifier: MIT
/**
 * Talking to the relay: the open order book (never trusted: every order is re-parsed and its hash recomputed),
 * the SSE push feed (used only as a wake-up signal), and the solver log sink (`POST /solver/log`).
 */
import { type Hex, hashOrder, type Order, orderFromJSON } from "@ebb/sdk";
import { isHex } from "viem";

export interface BookOrder {
  orderHash: Hex;
  order: Order;
  signature: Hex;
  filledSell: bigint;
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export type SolverLogKind = "quote" | "fill" | "skip" | "idle" | "window" | "error";

export interface SolverLogEntry {
  ts: number;
  solver: string;
  kind: SolverLogKind;
  orderHash?: Hex;
  details?: Record<string, unknown>;
}

const json = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));

/** Parse `GET /orders` rows, dropping any row that does not check out. */
export function parseBook(rows: unknown): { orders: BookOrder[]; rejected: number } {
  const orders: BookOrder[] = [];
  let rejected = 0;
  if (!Array.isArray(rows)) return { orders, rejected: 0 };
  for (const r of rows) {
    try {
      const row = r as Record<string, unknown>;
      const order = orderFromJSON(row.order);
      const orderHash = hashOrder(order);
      if (typeof row.orderHash !== "string" || row.orderHash.toLowerCase() !== orderHash)
        throw new Error("hash");
      if (typeof row.signature !== "string" || !isHex(row.signature)) throw new Error("sig");
      const filled =
        typeof row.filledSell === "string" && /^[0-9]+$/.test(row.filledSell) ? BigInt(row.filledSell) : 0n;
      orders.push({ orderHash, order, signature: row.signature as Hex, filledSell: filled });
    } catch {
      rejected++;
    }
  }
  return { orders, rejected };
}

export class RelayClient {
  readonly base: string;
  readonly #fetch: FetchFn;
  readonly #token: string | undefined;

  constructor(base: string, opts: { token?: string; fetch?: FetchFn } = {}) {
    this.base = base.replace(/\/$/, "");
    this.#fetch = opts.fetch ?? fetch;
    this.#token = opts.token;
  }

  async openOrders(): Promise<{ orders: BookOrder[]; rejected: number }> {
    const res = await this.#fetch(`${this.base}/orders?status=open&limit=1000`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`relay GET /orders: HTTP ${res.status}`);
    return parseBook(await res.json());
  }

  /** Best effort: a log line must never break the bot. Returns false if it was not delivered. */
  async log(entry: SolverLogEntry): Promise<boolean> {
    if (!this.#token) return false;
    try {
      const res = await this.#fetch(`${this.base}/solver/log`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.#token}` },
        body: json(entry),
        signal: AbortSignal.timeout(5_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Subscribe to `/events` and call `onEvent(name)` per event, reconnecting with backoff until `signal` aborts.
   * Payloads are ignored: the solver re-reads the book and the chain, it never acts on pushed data alone.
   */
  async subscribe(onEvent: (name: string) => void, signal: AbortSignal): Promise<void> {
    let backoff = 1000;
    while (!signal.aborted) {
      try {
        const res = await this.#fetch(`${this.base}/events`, {
          signal,
          headers: { accept: "text/event-stream" },
        });
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        backoff = 1000;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i = buf.indexOf("\n\n");
          while (i >= 0) {
            const name = /^event: (.+)$/m.exec(buf.slice(0, i))?.[1];
            buf = buf.slice(i + 2);
            if (name) onEvent(name.trim());
            i = buf.indexOf("\n\n");
          }
          if (buf.length > 1_000_000) buf = "";
        }
      } catch {
        if (signal.aborted) return;
      }
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 15_000);
    }
  }
}
