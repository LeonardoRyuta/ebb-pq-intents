// SPDX-License-Identifier: MIT
/**
 * Server-sent events hub for `GET /events`. Every event gets an increasing id; the last few hundred are kept
 * so a client reconnecting with `Last-Event-ID` gets what it missed. A comment line is sent every 15 s so
 * proxies do not close idle streams.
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

export class SseHub {
  readonly #clients = new Set<SseClient>();
  readonly #history: SentEvent[] = [];
  readonly #historySize: number;
  readonly #maxClients: number;
  #nextId = 1;
  #heartbeat: NodeJS.Timeout | undefined;

  constructor(opts: { historySize?: number; maxClients?: number; heartbeatMs?: number } = {}) {
    this.#historySize = opts.historySize ?? 500;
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
    this.#writeAll(frame(sent));
    return sent;
  }

  /** Register a client; replays events after `lastEventId` if given. Returns an unsubscribe function. */
  add(client: SseClient, lastEventId?: number): () => void {
    this.#clients.add(client);
    client.write("retry: 3000\n\n");
    if (lastEventId !== undefined && Number.isSafeInteger(lastEventId)) {
      for (const ev of this.#history) if (ev.id > lastEventId) client.write(frame(ev));
    }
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

/** One SSE frame. `data` is single-line JSON, so no splitting is needed. */
export function frame(ev: SentEvent): string {
  return `id: ${ev.id}\nevent: ${ev.event}\ndata: ${ev.data}\n\n`;
}
