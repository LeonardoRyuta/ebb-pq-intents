import { signCancel, signEpoch, signWithdraw, withdrawPayloadToJSON } from "@ebb/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { unwrap } from "../src/actions.js";
import { isAllowedLcdPath, safeQuery } from "../src/lcd.js";
import { DOMAIN, MAKER, NOW, otherKey, QETH, setup, signer, usable } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx | undefined;
afterEach(async () => {
  await ctx?.app.close();
  ctx?.store.close();
  ctx = undefined;
});

const H1 = `0x${"11".repeat(32)}` as const;
const TO = "0x6000000000000000000000000000000000000006" as const;

describe("/relay/* verify off chain before submitting", () => {
  it("cancel: submits a valid signature, refuses a forged one without sending", async () => {
    ctx = await setup();
    const p = await signCancel(signer, DOMAIN, MAKER, [H1]);
    const ok = await ctx.app.inject({ method: "POST", url: "/relay/cancel", payload: p });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ txHash: `0x${"aa".repeat(32)}` });
    const forged = await ctx.app.inject({
      method: "POST",
      url: "/relay/cancel",
      payload: { ...p, orderHashes: [`0x${"22".repeat(32)}`] },
    });
    expect(forged.statusCode).toBe(400);
    expect(forged.json()).toMatchObject({ code: "BadSignature" });
    const empty = await ctx.app.inject({
      method: "POST",
      url: "/relay/cancel",
      payload: { ...p, orderHashes: [] },
    });
    expect(empty.statusCode).toBe(400);
    expect(ctx.actions.sent).toEqual(["cancel"]);
  });

  it("epoch: must increase and verify", async () => {
    ctx = await setup();
    ctx.chain.epochs.set(MAKER, 3);
    const low = await signEpoch(signer, DOMAIN, MAKER, 3);
    const r1 = await ctx.app.inject({ method: "POST", url: "/relay/epoch", payload: low });
    expect(r1.json()).toMatchObject({ code: "EpochNotIncreasing" });
    const good = await signEpoch(signer, DOMAIN, MAKER, 4);
    const r2 = await ctx.app.inject({ method: "POST", url: "/relay/epoch", payload: good });
    expect(r2.statusCode).toBe(200);
    ctx.chain.keyStatusImpl = async () => usable(otherKey.publicKey);
    const r3 = await ctx.app.inject({ method: "POST", url: "/relay/epoch", payload: good });
    expect(r3.json()).toMatchObject({ code: "BadSignature" });
    expect(ctx.actions.sent).toEqual(["epoch"]);
  });

  it("withdraw: nonce, deadline, balance and signature", async () => {
    ctx = await setup();
    ctx.chain.balances.set(`${MAKER}:${QETH}`, 10n);
    const params = { maker: MAKER, token: QETH, amount: 5n, to: TO, nonce: 0n, deadline: BigInt(NOW + 60) };
    const body = withdrawPayloadToJSON(await signWithdraw(signer, DOMAIN, params));
    const post = (payload: object) => ctx?.app.inject({ method: "POST", url: "/relay/withdraw", payload });
    expect((await post(body))?.statusCode).toBe(200);
    ctx.chain.nonces.set(MAKER, 1n);
    expect((await post(body))?.json()).toMatchObject({ code: "BadNonce" });
    ctx.chain.nonces.set(MAKER, 0n);
    expect((await post({ ...body, amount: "6" }))?.json()).toMatchObject({ code: "BadSignature" });
    expect((await post({ ...body, amount: "11" }))?.json()).toMatchObject({ code: "InsufficientBalance" });
    const late = withdrawPayloadToJSON(
      await signWithdraw(signer, DOMAIN, { ...params, deadline: BigInt(NOW - 1) }),
    );
    expect((await post(late))?.json()).toMatchObject({ code: "WithdrawExpired" });
    expect(ctx.actions.sent).toEqual(["withdraw"]);
  });

  it("maps a would-revert estimate to 400 and other failures to 503", () => {
    expect(() =>
      unwrap("cancel", {
        ok: false,
        kind: "revert",
        stage: "estimate",
        reason: "BadPqcSignature",
        message: "x",
      }),
    ).toThrow(/would revert on chain: BadPqcSignature/);
    try {
      unwrap("cancel", { ok: false, kind: "scope", stage: "send", message: "x" });
    } catch (e) {
      expect((e as { status: number }).status).toBe(503);
    }
  });
});

describe("/lcd proxy", () => {
  it("forwards only allowlisted GET paths with a browser UA", async () => {
    const urls: string[] = [];
    let ua: string | null = null;
    ctx = await setup({
      fetch: async (u: string, init?: RequestInit) => {
        urls.push(u);
        ua = new Headers(init?.headers).get("user-agent");
        return new Response('{"found":false}', {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    } as never);
    const ok = await ctx.app.inject({ method: "GET", url: "/lcd/qorechain/pqc/v1/evm_window/qor1abc?x=1" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ found: false });
    expect(urls).toEqual(["https://lcd.invalid/qorechain/pqc/v1/evm_window/qor1abc?x=1"]);
    expect(ua).toContain("Mozilla");
    for (const bad of [
      "/lcd/cosmos/staking/v1beta1/validators",
      "/lcd/qorechain/pqc/v1/../../cosmos/x",
      "/lcd/qorechain/pqc/v1/%2e%2e/x",
      "/lcd/cosmos/tx/v1beta1/txs",
    ]) {
      const res = await ctx.app.inject({ method: "GET", url: bad });
      expect(res.statusCode, bad).toBe(403);
    }
    const post = await ctx.app.inject({ method: "POST", url: "/lcd/cosmos/auth/v1beta1/accounts/qor1abc" });
    expect(post.statusCode).toBe(404);
    expect(urls).toHaveLength(1);
  });

  it("allowlist and query sanitising", () => {
    expect(isAllowedLcdPath("/cosmos/bank/v1beta1/balances/qor1xyz")).toBe(true);
    expect(isAllowedLcdPath("/cosmos/auth/v1beta1/accounts/qor1xyz")).toBe(true);
    expect(isAllowedLcdPath("/qorechain/pqc/v1/account/qor1xyz")).toBe(true);
    expect(isAllowedLcdPath("/cosmos/bank/v1beta1/supply")).toBe(false);
    expect(safeQuery("?pagination.limit=5&bad key=1")).toBe("?pagination.limit=5");
  });
});

describe("meta endpoints", () => {
  it("/config, /health and CORS for the Vite origin", async () => {
    ctx = await setup();
    const cfg = await ctx.app.inject({
      method: "GET",
      url: "/config",
      headers: { origin: "http://localhost:5173" },
    });
    expect(cfg.json()).toMatchObject({
      chainId: 9800,
      cosmosChainId: "qorechain-diana",
      settlement: DOMAIN.settlement,
    });
    expect(cfg.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    const evil = await ctx.app.inject({
      method: "GET",
      url: "/config",
      headers: { origin: "https://evil.example" },
    });
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
    const health = await ctx.app.inject({ method: "GET", url: "/health" });
    expect(health.json()).toMatchObject({ ok: true, acceptingOrders: true, relayingActions: true });
  });

  it("rate limits per client", async () => {
    ctx = await setup();
    let last = 0;
    for (let i = 0; i < 12; i++) {
      last = (await ctx.app.inject({ method: "POST", url: "/relay/epoch", payload: {} })).statusCode;
    }
    expect(last).toBe(429);
  });
});
