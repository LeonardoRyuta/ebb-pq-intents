// SPDX-License-Identifier: MIT
/**
 * Server-sent events hub for `GET /events`. Every event gets an increasing id.
 *
 * - The last few hundred events are kept so a client reconnecting with `Last-Event-ID` gets what it missed.
 * - A fresh client (no `Last-Event-ID`) first receives the solver backlog: the last ~200 `solver`/`window`
 *   events plus the latest `window` status of every source. Solvers open their window long before a browser
 *   connects, and quote only while orders are open, so without this the UI's solver panels would stay empty.
 * - A comment line is sent every 15 s so proxies do not close idle streams.
 */
import type { ServerResponse } from "node:http";
import { toJson } from "./json.js";

export type RelayEventName =
  | "order"
  | "fill"
  | "cancel"
  | "epoch"
  | "withdraw"
  | "deposit"
  | "approved"
  | "solver"
  | "window";

export interface SentEvent {
  id: number;
  event: RelayEventName;
  data: string;
}

export interface SseClient {
  write(chunk: string): boolean;
  end(): void;
}

export interface SseHubOptions {
  historySize?: number;
  /** How many `solver`/`window` events a fresh client is sent. Default 200. */
  solverBacklogSize?: number;
  maxClients?: number;
  heartbeatMs?: number;
}

export class SseHub {
  readonly #clients = new Set<SseClient>();
  readonly #history: SentEvent[] = [];
  readonly #historySize: number;
  readonly #solverRing: SentEvent[] = [];
  readonly #solverRingSize: number;
  /** The latest `window` event per source, kept even after it has left the ring. */
  readonly #latestWindow = new Map<string, SentEvent>();
  readonly #maxClients: number;
  #nextId = 1;
  #heartbeat: NodeJS.Timeout | undefined;

  constructor(opts: SseHubOptions = {}) {
    this.#historySize = opts.historySize ?? 500;
    this.#solverRingSize = opts.solverBacklogSize ?? 200;
    this.#maxClients = opts.maxClients ?? 200;
    const hb = opts.heartbeatMs ?? 15_000;
    if (hb > 0) {
      this.#heartbeat = setInterval(() => this.#writeAll(": ping\n\n"), hb);
      this.#heartbeat.unref();
    }
  }

  get size(): number {
    return this.#clients.size;
  }

  get full(): boolean {
    return this.#clients.size >= this.#maxClients;
  }

  /** Publish an event to every connected client. */
  broadcast(event: RelayEventName, payload: unknown): SentEvent {
    const sent: SentEvent = { id: this.#nextId++, event, data: toJson(payload) };
    this.#history.push(sent);
    if (this.#history.length > this.#historySize) this.#history.shift();
    if (event === "solver" || event === "window") {
      this.#solverRing.push(sent);
      if (this.#solverRing.length > this.#solverRingSize) this.#solverRing.shift();
      if (event === "window") this.#latestWindow.set(eventSource(payload), sent);
    }
    this.#writeAll(frame(sent));
    return sent;
  }

  /** What a fresh client gets: latest window per source ∪ the solver ring, de-duplicated, in id order. */
  solverBacklog(): SentEvent[] {
    const byId = new Map<number, SentEvent>();
    for (const ev of this.#latestWindow.values()) byId.set(ev.id, ev);
    for (const ev of this.#solverRing) byId.set(ev.id, ev);
    return [...byId.values()].sort((a, b) => a.id - b.id);
  }

  /**
   * Register a client. A reconnect (`lastEventId`) replays everything after that id; a fresh client gets the
   * solver backlog. The replay is written before the client can receive any live event. Returns an
   * unsubscribe function.
   */
  add(client: SseClient, lastEventId?: number): () => void {
    client.write("retry: 3000\n\n");
    if (lastEventId !== undefined && Number.isSafeInteger(lastEventId)) {
      for (const ev of this.#history) if (ev.id > lastEventId) client.write(frame(ev));
    } else {
      for (const ev of this.solverBacklog()) client.write(frame(ev));
    }
    this.#clients.add(client);
    return () => {
      this.#clients.delete(client);
    };
  }

  /** Attach a raw Node response (after the HTTP headers were written). */
  attach(res: ServerResponse, lastEventId?: number): void {
    const remove = this.add(
      {
        write: (chunk) => res.write(chunk),
        end: () => res.end(),
      },
      lastEventId,
    );
    res.on("close", remove);
  }

  close(): void {
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    for (const c of this.#clients) c.end();
    this.#clients.clear();
  }

  #writeAll(chunk: string): void {
    for (const c of this.#clients) {
      try {
        c.write(chunk);
      } catch {
        this.#clients.delete(c);
      }
    }
  }
}

/** Whose window an event describes: `solver:<name>`, else its `source` (e.g. "relay"). */
export function eventSource(payload: unknown): string {
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  if (typeof p.solver === "string") return `solver:${p.solver}`;
  if (typeof p.source === "string") return p.source;
  return "unknown";
}

/** One SSE frame. `data` is single-line JSON, so no splitting is needed. */
export function frame(ev: SentEvent): string {
  return `id: ${ev.id}\nevent: ${ev.event}\ndata: ${ev.data}\n\n`;
}
