import { hashOrder, readKeyStatus } from "@ebb/sdk";
import { bytesToHex, keccak256 } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { MAKER, makeOrder, NOW, otherKey, setup, signedBody, usable } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx | undefined;
afterEach(async () => {
  await ctx?.app.close();
  ctx?.store.close();
  ctx = undefined;
});

async function post(c: Ctx, body: unknown) {
  const res = await c.app.inject({ method: "POST", url: "/orders", payload: body as object });
  return {
    status: res.statusCode,
    body: res.json() as { orderHash?: string; error?: string; code?: string },
  };
}

describe("POST /orders validation", () => {
  it("accepts a valid signed order and stores it as open", async () => {
    ctx = await setup();
    const order = makeOrder();
    const res = await post(ctx, await signedBody(order));
    expect(res.status).toBe(201);
    expect(res.body.orderHash).toBe(hashOrder(order));
    const list = await ctx.app.inject({ method: "GET", url: "/orders?status=open" });
    const rows = list.json() as { orderHash: string; status: string; filledSell: string }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ orderHash: hashOrder(order), status: "open", filledSell: "0" });
    const one = await ctx.app.inject({ method: "GET", url: `/orders/${hashOrder(order)}` });
    expect(one.statusCode).toBe(200);
  });

  it("rejects a bad signature", async () => {
    ctx = await setup();
    const body = await signedBody();
    const sig = body.signature;
    const flipped = `${sig.slice(0, 100)}${sig[100] === "0" ? "1" : "0"}${sig.slice(101)}` as `0x${string}`;
    const res = await post(ctx, { ...body, signature: flipped });
    expect(res).toMatchObject({ status: 400, body: { code: "BadSignature" } });
  });

  it("rejects a signature of the wrong length", async () => {
    ctx = await setup();
    const body = await signedBody();
    const res = await post(ctx, { ...body, signature: body.signature.slice(0, -2) });
    expect(res).toMatchObject({ status: 400, body: { code: "BadSignatureLength" } });
  });

  it("rejects a tampered order (signature was over a different hash)", async () => {
    ctx = await setup();
    const body = await signedBody();
    const tampered = { ...(body.order as Record<string, unknown>), endBuyAmount: "1" };
    const res = await post(ctx, { ...body, order: tampered });
    expect(res).toMatchObject({ status: 400, body: { code: "BadSignature" } });
  });

  it("rejects a stale and a future epoch", async () => {
    ctx = await setup();
    ctx.chain.epochs.set(MAKER, 1);
    const stale = await post(ctx, await signedBody(makeOrder({ epoch: 0 })));
    expect(stale).toMatchObject({ status: 400, body: { code: "StaleEpoch" } });
    const future = await post(ctx, await signedBody(makeOrder({ epoch: 2 })));
    expect(future).toMatchObject({ status: 400, body: { code: "FutureEpoch" } });
    const ok = await post(ctx, await signedBody(makeOrder({ epoch: 1 })));
    expect(ok.status).toBe(201);
  });

  it("rejects an expired order", async () => {
    ctx = await setup();
    const order = makeOrder({ startTime: NOW - 100, endTime: NOW - 50, deadline: NOW - 1 });
    const res = await post(ctx, await signedBody(order));
    expect(res).toMatchObject({ status: 400, body: { code: "OrderExpired" } });
  });

  it("rejects a duplicate", async () => {
    ctx = await setup();
    const body = await signedBody();
    expect((await post(ctx, body)).status).toBe(201);
    expect(await post(ctx, body)).toMatchObject({ status: 409, body: { code: "Duplicate" } });
  });

  it("rejects a signature by a key other than the maker's registered one", async () => {
    ctx = await setup();
    ctx.chain.keyStatusImpl = async () => usable(otherKey.publicKey);
    const res = await post(ctx, await signedBody());
    expect(res).toMatchObject({ status: 400, body: { code: "BadSignature" } });
  });

  it("rejects a maker whose key is not proven, or not registered", async () => {
    ctx = await setup();
    const pk = bytesToHex(otherKey.publicKey);
    ctx.chain.keyStatusImpl = async () => ({
      registered: true,
      algorithmId: 1,
      publicKey: pk,
      possessionProven: false,
      usable: false,
    });
    expect(await post(ctx, await signedBody())).toMatchObject({
      status: 400,
      body: { code: "PqcKeyNotProven" },
    });
    ctx.chain.keyStatusImpl = async () => ({
      registered: false,
      algorithmId: 0,
      publicKey: "0x",
      possessionProven: false,
      usable: false,
    });
    expect(await post(ctx, await signedBody())).toMatchObject({
      status: 400,
      body: { code: "PqcKeyNotProven" },
    });
  });

  it("maps short pqcKeyStatus returndata to PqcUnavailable (fail closed)", async () => {
    ctx = await setup();
    for (const data of ["0x", "0x1234", `0x${"00".repeat(96)}`] as const) {
      ctx.chain.keyStatusImpl = (m) => readKeyStatus({ call: async () => ({ data }) } as never, m);
      ctx.keys.invalidate(MAKER);
      const res = await post(ctx, await signedBody());
      expect(res).toMatchObject({ status: 503, body: { code: "PqcUnavailable" } });
    }
  });

  it("re-checks the key before accepting: a rotation inside the cache TTL is caught", async () => {
    ctx = await setup();
    expect((await post(ctx, await signedBody())).status).toBe(201); // caches testKey
    ctx.chain.keyStatusImpl = async () => usable(otherKey.publicKey); // maker rotates
    const res = await post(ctx, await signedBody(makeOrder()));
    expect(res).toMatchObject({ status: 400, body: { code: "BadSignature" } });
  });

  it("rejects orders already cancelled or filled on chain", async () => {
    ctx = await setup();
    const o1 = makeOrder();
    ctx.chain.states.set(hashOrder(o1), {
      filledSell: 0n,
      cancelled: true,
      approvedKeyHash: keccak256("0x"),
    });
    expect(await post(ctx, await signedBody(o1))).toMatchObject({
      status: 400,
      body: { code: "OrderCancelled" },
    });
    const o2 = makeOrder({ partiallyFillable: false });
    ctx.chain.states.set(hashOrder(o2), {
      filledSell: 1n,
      cancelled: false,
      approvedKeyHash: keccak256("0x"),
    });
    expect(await post(ctx, await signedBody(o2))).toMatchObject({
      status: 400,
      body: { code: "OrderFilled" },
    });
  });

  it("rejects malformed bodies strictly", async () => {
    ctx = await setup();
    const body = await signedBody();
    const cases: unknown[] = [
      [],
      { order: body.order },
      { ...body, extra: 1 },
      { ...body, order: { ...(body.order as object), sellAmount: 1 } },
      { ...body, order: { ...(body.order as object), sellAmount: "01" } },
      { ...body, order: { ...(body.order as object), bogus: "x" } },
      { ...body, order: { ...(body.order as object), maker: "0x12" } },
    ];
    for (const c of cases) {
      const res = await post(ctx, c);
      expect(res.status, JSON.stringify(c).slice(0, 80)).toBe(400);
    }
    const invalid = await post(ctx, {
      ...body,
      order: { ...(body.order as object), endBuyAmount: "4000000000" },
    });
    expect(invalid).toMatchObject({ status: 400, body: { code: "InvalidOrder" } });
  });

  it("enforces the 64 KB body limit", async () => {
    ctx = await setup();
    const res = await ctx.app.inject({
      method: "POST",
      url: "/orders",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ pad: "x".repeat(70_000) }),
    });
    expect(res.statusCode).toBe(413);
  });
});
