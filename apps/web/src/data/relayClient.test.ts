import { newOrder, orderToJSON } from "@ebb/sdk";
import { describe, expect, it } from "vitest";
import { describeDetails, rowFromRaw, windowFromEvent } from "./relayClient";

const order = newOrder({
  maker: "0x00000000000000000000000000000000000000aa",
  sellToken: "0x00000000000000000000000000000000000000b1",
  buyToken: "0x00000000000000000000000000000000000000b2",
  sellAmount: 100n,
  startBuyAmount: 200n,
  endBuyAmount: 150n,
  startTime: 1_800_000_000,
  endTime: 1_800_000_100,
  partiallyFillable: true,
});

describe("relay wire parsing", () => {
  it("maps an open order with fills to partial", () => {
    const base = { orderHash: `0x${"11".repeat(32)}` as const, order: orderToJSON(order), signature: "0x" as const, createdAt: 1, updatedAt: 2 };
    expect(rowFromRaw({ ...base, status: "open", filledSell: "0" }).status).toBe("open");
    expect(rowFromRaw({ ...base, status: "open", filledSell: "40" })).toMatchObject({ status: "partial", filledSell: 40n });
    expect(rowFromRaw({ ...base, status: "filled", filledSell: "100" }).status).toBe("filled");
  });

  it("rejects malformed orders (strict SDK parse)", () => {
    const bad = { orderHash: `0x${"11".repeat(32)}` as const, order: { ...orderToJSON(order), extra: 1 }, signature: "0x" as const, createdAt: 1, status: "open" as const, filledSell: "0" };
    expect(() => rowFromRaw(bad)).toThrow();
  });

  it("renders solver window heartbeats as live meters", () => {
    const hb = (remainingBlocks: string, live = true) => ({
      source: "solver",
      ts: 1,
      solver: "solver1",
      kind: "window",
      details: {
        event: "heartbeat",
        message: `window live · ${remainingBlocks} blocks · 40 txs · 12.50 QOR left`,
        live,
        remainingBlocks,
        remainingTxs: "40",
        remainingValueUqor: "12500000",
        maxTxs: "50",
        maxValueUqor: "20000000",
        expiryHeight: "10940000",
        allowedTargets: ["0x00000000000000000000000000000000000000a1"],
      },
    });
    const first = windowFromEvent(hb("1200"), null, "7");
    expect(first.log).toMatchObject({ id: "e7", level: "window", solver: "solver1", msg: "window live · 1200 blocks · 40 txs · 12.50 QOR left" });
    expect(first.window).toMatchObject({
      status: "open",
      blocksRemaining: 1200,
      blocksTotal: 1200,
      txsRemaining: 40,
      txsTotal: 50,
      budgetRemaining: 12_500_000n * 10n ** 12n,
      budgetTotal: 20_000_000n * 10n ** 12n,
      allowedTargets: ["0x00000000000000000000000000000000000000a1"],
    });
    const second = windowFromEvent(hb("1100"), first.window);
    expect(second.window).toMatchObject({ blocksRemaining: 1100, blocksTotal: 1200 });
    const down = windowFromEvent(hb("0", false), second.window);
    expect(down.window).toMatchObject({ status: "closed", blocksRemaining: null, blocksTotal: null });
  });

  it("keeps the relay's own window events out of the solver panel", () => {
    const r = windowFromEvent({ source: "relay", ts: 1, kind: "window", message: "window opened" }, null);
    expect(r.window).toBeNull();
    expect(r.log.msg).toBe("window opened");
  });

  it("marks renewals and errors", () => {
    const renew = windowFromEvent({ source: "solver", solver: "s", kind: "window", details: { message: "renewing window: pausing sends" } }, null);
    expect(renew.window?.status).toBe("renewing");
    const opened = windowFromEvent({ source: "solver", solver: "s", kind: "window", details: { event: "window.opened", txHash: "0x1" } }, renew.window);
    expect(opened.window).toMatchObject({ status: "open", renewals: 1 });
    const err = windowFromEvent({ source: "solver", solver: "s", kind: "error", details: { message: "refused by window scope" } }, opened.window);
    expect(err.window?.status).toBe("closed");
    expect(err.log.level).toBe("error");
  });

  it("summarises solver log details", () => {
    expect(describeDetails("idle", undefined, { message: "watching 3 open orders · AMM 3,177.70", openOrders: 3 })).toBe(
      "watching 3 open orders · AMM 3,177.70",
    );
    expect(describeDetails("quote", `0x${"ab".repeat(32)}`, { decision: "wait", profitBps: -12 })).toBe("0xabababab… · wait · -12 bps");
    expect(describeDetails("window", undefined, { message: "window opened" })).toBe("window opened");
    expect(describeDetails("skip", undefined, null)).toBe("skip");
  });
});
