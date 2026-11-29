import type { Address, Hex } from "@ebb/sdk";
import { hashOrder } from "@ebb/sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { SettlementEvent, SettlementLog } from "../src/chain.js";
import { CURSOR_KEY, Indexer } from "../src/indexer.js";
import { frame, SseHub } from "../src/sse.js";
import { MAKER, makeOrder, NOW, QETH, QUSD, SOLVER_TOKEN, setup, signedBody } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx | undefined;
afterEach(async () => {
  await ctx?.app.close();
  ctx?.store.close();
  ctx = undefined;
});

const FILLER: Address = "0x4000000000000000000000000000000000000004";
const tx = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

/** Read SSE frames from a live stream until `count` named events have arrived. */
async function readEvents(url: string, count: number, trigger: () => Promise<void>) {
  const ctl = new AbortController();
  const res = await fetch(url, { signal: ctl.signal });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  const events: { event: string; data: unknown; id: number }[] = [];
  let buf = "";
  let triggered = false;
  while (events.length < count) {
    if (!triggered) {
      triggered = true;
      void trigger();
    }
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i = buf.indexOf("\n\n");
    while (i >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const lines = chunk.split("\n");
      const ev = lines.find((l) => l.startsWith("event: "))?.slice(7);
      const data = lines.find((l) => l.startsWith("data: "))?.slice(6);
      const id = lines.find((l) => l.startsWith("id: "))?.slice(4);
      if (ev && data) events.push({ event: ev, data: JSON.parse(data), id: Number(id) });
      i = buf.indexOf("\n\n");
    }
  }
  ctl.abort();
  return events;
}

describe("SSE /events", () => {
  it("broadcasts a new order and a solver log line to live subscribers", async () => {
    ctx = await setup();
    const c = ctx;
    await c.app.listen({ port: 0, host: "127.0.0.1" });
    const addr = c.app.server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    const body = await signedBody();
    const events = await readEvents(`${base}/events`, 2, async () => {
      await new Promise((r) => setTimeout(r, 50));
      await fetch(`${base}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      await fetch(`${base}/solver/log`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${SOLVER_TOKEN}` },
        body: JSON.stringify({ ts: 1, solver: "solver1", kind: "quote", details: { profitBps: 42 } }),
      });
    });
    expect(events[0]).toMatchObject({ event: "order", data: { type: "new", status: "open" } });
    expect(events[1]).toMatchObject({
      event: "solver",
      data: { source: "solver", solver: "solver1", kind: "quote", details: { profitBps: 42 } },
    });
  });

  it("replays missed events after Last-Event-ID and frames them correctly", () => {
    const hub = new SseHub({ heartbeatMs: 0 });
    hub.broadcast("fill", { a: 1n });
    hub.broadcast("cancel", { b: 2 });
    const got: string[] = [];
    hub.add({ write: (c) => got.push(c) > 0, end: () => undefined }, 1);
    expect(got).toEqual(["retry: 3000\n\n", frame({ id: 2, event: "cancel", data: '{"b":2}' })]);
    hub.broadcast("epoch", { c: 3 });
    expect(got[2]).toBe('id: 3\nevent: epoch\ndata: {"c":3}\n\n');
    hub.close();
  });

  it("sends a late joiner the solver backlog (ring + latest window per solver) in order, before live events", () => {
    const hub = new SseHub({ heartbeatMs: 0, solverBacklogSize: 3 });
    hub.broadcast("window", { source: "solver", solver: "solver1", kind: "window", details: { n: 1 } }); // id 1
    hub.broadcast("window", { source: "relay", kind: "window" }); // id 2
    hub.broadcast("order", { type: "new" }); // id 3: not part of the solver backlog
    hub.broadcast("solver", { source: "solver", solver: "solver1", kind: "quote" }); // id 4
    hub.broadcast("window", { source: "solver", solver: "solver2", kind: "window" }); // id 5
    hub.broadcast("solver", { source: "solver", solver: "solver2", kind: "idle" }); // id 6
    hub.broadcast("solver", { source: "solver", solver: "solver1", kind: "skip" }); // id 7
    // the ring (size 3) holds 5, 6, 7; the latest windows are solver1 → 1, relay → 2, solver2 → 5
    expect(hub.solverBacklog().map((e) => e.id)).toEqual([1, 2, 5, 6, 7]);

    const got: string[] = [];
    hub.add({ write: (c) => got.push(c) > 0, end: () => undefined });
    hub.broadcast("fill", { live: true }); // id 8
    const ids = got.slice(1).map((c) => Number(/^id: (\d+)/.exec(c)?.[1]));
    expect(ids).toEqual([1, 2, 5, 6, 7, 8]);
    expect(got[1]).toContain("event: window");

    // a newer window status for solver1 replaces the old one in the backlog
    hub.broadcast("window", { source: "solver", solver: "solver1", kind: "window", details: { n: 2 } }); // id 9
    expect(hub.solverBacklog().map((e) => e.id)).toEqual([2, 5, 6, 7, 9]); // ring 6, 7, 9; id 1 dropped

    // a reconnect with Last-Event-ID gets the plain history instead (no duplicate backlog)
    const again: string[] = [];
    hub.add({ write: (c) => again.push(c) > 0, end: () => undefined }, 7);
    expect(again.slice(1).map((c) => Number(/^id: (\d+)/.exec(c)?.[1]))).toEqual([8, 9]);
    hub.close();
  });
});

describe("POST /solver/log", () => {
  it("requires the shared bearer token and a valid body", async () => {
    ctx = await setup();
    const send = (auth: string | undefined, payload: object) =>
      ctx?.app.inject({
        method: "POST",
        url: "/solver/log",
        headers: auth ? { authorization: auth } : {},
        payload,
      });
    const ok = { ts: 1, solver: "solver1", kind: "fill", orderHash: tx(1), details: {} };
    expect((await send(undefined, ok))?.statusCode).toBe(401);
    expect((await send("Bearer wrong-token-wrong-token", ok))?.statusCode).toBe(401);
    expect((await send(`Bearer ${SOLVER_TOKEN}`, ok))?.statusCode).toBe(202);
    expect((await send(`Bearer ${SOLVER_TOKEN}`, { ...ok, kind: "nope" }))?.statusCode).toBe(400);
    expect((await send(`Bearer ${SOLVER_TOKEN}`, { ...ok, solver: "x y" }))?.statusCode).toBe(400);
  });
});

describe("funded flag", () => {
  it("accepts an unfunded order with funded:false and re-evaluates it on Deposited / Filled / Withdrawn", async () => {
    ctx = await setup();
    const { chain, store, hub, app } = ctx;
    const bal = `${MAKER}:${QETH}`;
    const o = makeOrder(); // sells 1 qETH, partially fillable
    const res = await app.inject({ method: "POST", url: "/orders", payload: await signedBody(o) });
    expect(res.statusCode).toBe(201);
    const h = hashOrder(o);
    const listed = (await app.inject({ method: "GET", url: "/orders?status=open" })).json() as {
      funded: boolean;
    }[];
    expect(listed[0]?.funded).toBe(false);

    const seen: string[] = [];
    hub.add({ write: (c) => seen.push(c) > 0, end: () => undefined });
    const indexer = new Indexer({ chain, store, hub, now: () => NOW, startBlock: 1n });
    let block = 0n;
    const at = (log: SettlementEvent): SettlementLog => {
      block++;
      return { ...log, blockNumber: block, txHash: tx(100 + Number(block)), logIndex: 0 } as SettlementLog;
    };

    // the maker deposits 1 qETH → funded
    chain.balances.set(bal, 10n ** 18n);
    chain.logs.push(at({ kind: "Deposited", from: MAKER, owner: MAKER, token: QETH, amount: 10n ** 18n }));
    chain.head = block;
    await indexer.tick();
    expect(store.getOrder(h)?.funded).toBe(true);
    expect(seen.join("")).toContain('"type":"funding"');
    expect(seen.join("")).toContain('"funded":true');

    // a 0.4 fill leaves 0.6 to fill and 0.6 in balance → still funded
    chain.balances.set(bal, 6n * 10n ** 17n);
    chain.logs.push(
      at({
        kind: "Filled",
        orderHash: h,
        maker: MAKER,
        filler: FILLER,
        sellToken: QETH,
        buyToken: QUSD,
        sellFill: 4n * 10n ** 17n,
        buyAmount: 1n,
        recipient: MAKER,
      }),
    );
    chain.head = block;
    await indexer.tick();
    expect(store.getOrder(h)).toMatchObject({ funded: true, filledSell: "400000000000000000" });

    // withdrawing part of it leaves 0.1 < 0.6 → unfunded again
    chain.balances.set(bal, 10n ** 17n);
    chain.logs.push(
      at({ kind: "Withdrawn", maker: MAKER, token: QETH, to: MAKER, amount: 5n * 10n ** 17n, nonce: 0n }),
    );
    chain.head = block;
    await indexer.tick();
    expect(store.getOrder(h)?.funded).toBe(false);
    const one = (await app.inject({ method: "GET", url: `/orders/${h}` })).json() as { funded: boolean };
    expect(one.funded).toBe(false);
  });

  it("is true at intake when the internal balance covers the remainder", async () => {
    ctx = await setup();
    ctx.chain.balances.set(`${MAKER}:${QETH}`, 10n ** 18n);
    const o = makeOrder();
    await ctx.app.inject({ method: "POST", url: "/orders", payload: await signedBody(o) });
    expect(ctx.store.getOrder(hashOrder(o))?.funded).toBe(true);
  });

  it("migrates an old database without the funded column", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const { mkdtempSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { RelayStore } = await import("../src/store.js");
    const path = join(mkdtempSync(join(tmpdir(), "ebb-relay-")), "old.sqlite");
    const old = new DatabaseSync(path);
    old.exec(
      "CREATE TABLE orders (hash TEXT PRIMARY KEY, maker TEXT NOT NULL, epoch INTEGER NOT NULL, deadline INTEGER NOT NULL, sell_amount TEXT NOT NULL, order_json TEXT NOT NULL, signature TEXT NOT NULL, status TEXT NOT NULL, filled_sell TEXT NOT NULL DEFAULT '0', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
    );
    old.close();
    const s = new RelayStore(path);
    const o = makeOrder();
    expect(s.insertOrder(hashOrder(o), o, "0x00", NOW, false)).toBe(true);
    expect(s.getOrder(hashOrder(o))?.funded).toBe(false);
    s.close();
  });
});

describe("indexer", () => {
  it("applies fills, cancels and epoch bumps once, persists the cursor and expires by time", async () => {
    ctx = await setup();
    const { chain, store, hub } = ctx;
    const partial = makeOrder();
    const full = makeOrder({ partiallyFillable: false });
    const old = makeOrder();
    for (const o of [partial, full, old]) {
      const res = await ctx.app.inject({ method: "POST", url: "/orders", payload: await signedBody(o) });
      expect(res.statusCode).toBe(201);
    }
    const h = { partial: hashOrder(partial), full: hashOrder(full), old: hashOrder(old) };
    const fill = (n: number, orderHash: Hex, sellFill: bigint): SettlementLog => ({
      kind: "Filled",
      orderHash,
      maker: MAKER,
      filler: FILLER,
      sellToken: QETH,
      buyToken: QUSD,
      sellFill,
      buyAmount: 1n,
      recipient: MAKER,
      blockNumber: 101n,
      txHash: tx(n),
      logIndex: 0,
    });
    chain.head = 110n;
    chain.logs = [
      fill(1, h.partial, 4n * 10n ** 17n),
      fill(2, h.full, 10n ** 18n),
      // a stranger "cancelling" our hash under their own address must not touch the order
      { kind: "Cancelled", maker: FILLER, orderHash: h.old, blockNumber: 104n, txHash: tx(6), logIndex: 0 },
      { kind: "Cancelled", maker: MAKER, orderHash: h.old, blockNumber: 105n, txHash: tx(3), logIndex: 0 },
    ];
    const seen: string[] = [];
    const unsub = hub.add({ write: (c) => seen.push(c) > 0, end: () => undefined });
    let t = NOW;
    const indexer = new Indexer({ chain, store, hub, now: () => t, startBlock: 100n, chunkSize: 4n });
    await indexer.tick();
    expect(store.getMeta(CURSOR_KEY)).toBe("110");
    expect(chain.calls.logs).toEqual([
      [100n, 103n],
      [104n, 107n],
      [108n, 110n],
    ]);
    expect(store.getOrder(h.partial)).toMatchObject({ status: "open", filledSell: "400000000000000000" });
    expect(store.getOrder(h.full)?.status).toBe("filled");
    expect(store.getOrder(h.old)?.status).toBe("cancelled");
    expect(seen.join("")).toContain("event: fill");
    expect(seen.join("")).toContain("event: cancel");

    // replaying the same logs (e.g. after a crash before the cursor write) changes nothing
    for (const l of chain.logs) indexer.apply(l);
    expect(store.getOrder(h.partial)?.filledSell).toBe("400000000000000000");

    // second partial fill completes it
    chain.head = 112n;
    chain.logs.push({ ...fill(4, h.partial, 6n * 10n ** 17n), blockNumber: 111n });
    await indexer.tick();
    expect(store.getOrder(h.partial)).toMatchObject({ status: "filled", filledSell: "1000000000000000000" });

    // an epoch bump cancels older-epoch orders; time expiry
    const fresh = makeOrder();
    await ctx.app.inject({ method: "POST", url: "/orders", payload: await signedBody(fresh) });
    chain.head = 113n;
    chain.logs.push({
      kind: "EpochBumped",
      maker: MAKER,
      epoch: 1,
      blockNumber: 113n,
      txHash: tx(5),
      logIndex: 0,
    });
    await indexer.tick();
    expect(store.getOrder(hashOrder(fresh))?.status).toBe("cancelled");
    expect(seen.join("")).toContain("event: epoch");

    const later = makeOrder();
    await ctx.app.inject({ method: "POST", url: "/orders", payload: await signedBody(later) });
    // makerEpoch is still 0 in the fake chain; the order is open until its deadline
    t = later.deadline + 1;
    await indexer.tick();
    expect(store.getOrder(hashOrder(later))?.status).toBe("expired");
    unsub();
  });

  it("ignores a Cancelled log from anyone but the order's maker (per-maker cancellation)", async () => {
    ctx = await setup();
    const o = makeOrder();
    await ctx.app.inject({ method: "POST", url: "/orders", payload: await signedBody(o) });
    const indexer = new Indexer({ chain: ctx.chain, store: ctx.store, hub: ctx.hub, now: () => NOW });
    indexer.apply({
      kind: "Cancelled",
      maker: FILLER,
      orderHash: hashOrder(o),
      blockNumber: 1n,
      txHash: tx(9),
      logIndex: 0,
    });
    expect(ctx.store.getOrder(hashOrder(o))?.status).toBe("open");
    indexer.apply({
      kind: "Cancelled",
      maker: MAKER,
      orderHash: hashOrder(o),
      blockNumber: 2n,
      txHash: tx(10),
      logIndex: 0,
    });
    expect(ctx.store.getOrder(hashOrder(o))?.status).toBe("cancelled");
  });

  it("resumes from the persisted cursor on restart", async () => {
    ctx = await setup();
    ctx.store.setMeta(CURSOR_KEY, "50");
    ctx.chain.head = 52n;
    const indexer = new Indexer({
      chain: ctx.chain,
      store: ctx.store,
      hub: ctx.hub,
      now: () => NOW,
      startBlock: 1n,
    });
    await indexer.tick();
    expect(ctx.chain.calls.logs).toEqual([[51n, 52n]]);
  });
});
