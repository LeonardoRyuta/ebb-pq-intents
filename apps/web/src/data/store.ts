/**
 * One live view of the book, built from `listOrders` + `subscribe`. Components read it with
 * `useEbb(selector)`; nothing else talks to the client for streaming data.
 */
import { useSyncExternalStore } from "react";
import { ebb, selectClient } from "./client";
import type { EbbConfig, EbbEvent, FillEvent, Hex, MarketTick, OrderRow, SolverLogEvent, WindowEvent } from "./types";

export interface EbbState {
  status: "loading" | "ready" | "error";
  error?: string;
  config?: EbbConfig;
  orders: ReadonlyMap<Hex, OrderRow>;
  fills: readonly FillEvent[];
  logs: readonly SolverLogEvent[];
  window?: WindowEvent;
  market?: MarketTick;
  marketHistory: readonly MarketTick[];
  /** Order hashes that changed in the last event, for row flashes. */
  lastFill?: FillEvent;
  /** Bumped on any on-chain event that changes an internal balance (withdraw, deposit, cancel, epoch). */
  balanceTick?: number;
  /** True while a screen shows simulated data in live mode (the Attack console without a recorded run). */
  simulatedOnScreen?: boolean;
}

let state: EbbState = { status: "loading", orders: new Map(), fills: [], logs: [], marketHistory: [] };
const subs = new Set<() => void>();
let started = false;

const set = (patch: Partial<EbbState>) => {
  state = { ...state, ...patch };
  for (const s of subs) s();
};

function apply(e: EbbEvent) {
  switch (e.type) {
    case "order": {
      const m = new Map(state.orders);
      m.set(e.data.orderHash, e.data);
      set({ orders: m });
      break;
    }
    case "fill": {
      if (state.fills.some((f) => f.txHash === e.data.txHash)) return;
      const fills = [e.data, ...state.fills].sort((a, b) => b.timestamp - a.timestamp).slice(0, 60);
      set({ fills, lastFill: e.data });
      break;
    }
    case "solver":
      // The relay replays a backlog to new subscribers; SSE ids keep a replayed line from showing twice.
      if (state.logs.some((l) => l.id === e.data.id)) return;
      set({ logs: [...state.logs, e.data].slice(-240) });
      break;
    case "window":
      set({ window: e.data });
      break;
    case "market":
      set({ market: e.data, marketHistory: [...state.marketHistory, e.data].slice(-180) });
      break;
    case "cancel":
    case "epoch":
    case "withdraw":
      // Order status changes arrive as `order` events; here we only tell balance views to re-read.
      set({ balanceTick: (state.balanceTick ?? 0) + 1 });
      break;
  }
}

export function startEbb() {
  if (started) return;
  started = true;
  selectClient()
    .then(() => Promise.all([ebb.getConfig(), ebb.listOrders()]))
    .then(([config, rows]) => {
      const m = new Map(state.orders);
      for (const r of rows) m.set(r.orderHash, r);
      set({ config, orders: m, status: "ready" });
      // Subscribe after the first list so fills can be matched to known orders.
      if (!subscribed) {
        subscribed = true;
        ebb.subscribe(apply);
      }
    })
    .catch((err: unknown) => set({ status: "error", error: err instanceof Error ? err.message : String(err) }));
}
let subscribed = false;

/** Screens call this while they show simulated data in live mode, so the header can say so. */
export function setSimulatedOnScreen(v: boolean) {
  if (!!state.simulatedOnScreen !== v) set({ simulatedOnScreen: v });
}

export function retryEbb() {
  started = false;
  set({ status: "loading", error: undefined });
  startEbb();
}

const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
};

export function useEbb<T>(selector: (s: EbbState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}
