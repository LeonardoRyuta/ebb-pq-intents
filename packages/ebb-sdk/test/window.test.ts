import { describe, expect, it } from "vitest";
import {
  checkOpenParams,
  type WindowBackend,
  WindowManager,
  type WindowOpenParams,
} from "../src/node/window.js";
import {
  budgetFor,
  classifyWindowError,
  type EvmWindowStatus,
  parseWindowStatus,
  windowSatisfies,
} from "../src/window.js";

describe("budgetFor", () => {
  it("is ceil((value + gas × fee) / 1e12) uqor", () => {
    expect(budgetFor(3_000_000n, 250_000_000_000n)).toBe(750_000n); // workshop figure
    expect(budgetFor(21_000n, 112_500_000_000n, 1_000n * 10n ** 12n)).toBe(3_363n); // R3 example (2362.5 → 2363 + 1000)
    expect(budgetFor(1n, 1n)).toBe(1n);
    expect(budgetFor(0n, 0n)).toBe(0n);
    expect(() => budgetFor(-1n, 1n)).toThrow(RangeError);
  });
});

describe("classifyWindowError", () => {
  it("matches documented texts", () => {
    const cases: [unknown, string][] = [
      [new Error("rpc error: no open EVM authorisation window for 0xabc"), "no-window"],
      [{ shortMessage: "EVM authorisation window exhausted: max_txs" }, "exhausted"],
      [{ rawLog: "the EVM authorisation window does not admit this transaction" }, "exhausted"],
      [{ log: "invalid EVM authorisation window: blocks" }, "invalid"],
      [{ message: "account qor1x has no registered post-quantum key" }, "no-pqc-key"],
      [{ details: "EVM sender is not established" }, "invalid"],
      [new Error("nonce too low: next nonce 5, tx nonce 4"), "nonce-too-low"],
      [{ message: "delegated account has no window covering this action" }, "delegated-no-window"],
      ["no open EVM authorization window", "no-window"],
    ];
    for (const [err, kind] of cases) expect(classifyWindowError(err)).toBe(kind);
  });

  it("walks the cause chain (viem style)", () => {
    const inner = new Error("execution reverted: EVM authorisation window exhausted");
    const outer = new Error("Missing or invalid parameters", {
      cause: new Error("wrapped", { cause: inner }),
    });
    expect(classifyWindowError(outer)).toBe("exhausted");
  });

  it("splits scope refusals from genuine exhaustion", () => {
    const scope =
      "EVM authorisation window exhausted: the window does not list 0xebb0000000000000000000000000000000000001 as an allowed recipient";
    expect(classifyWindowError(new Error(scope))).toBe("scope");
    expect(classifyWindowError({ codespace: "pqc", code: 27, rawLog: scope })).toBe("scope");
    expect(
      classifyWindowError(
        new Error("wrapped", { cause: { message: "admits listed recipients only, not contract creation" } }),
      ),
    ).toBe("scope");
    // An outer exhaustion text does not hide an inner scope text.
    expect(
      classifyWindowError(
        new Error("EVM authorisation window exhausted", {
          cause: new Error(
            "does not list 0x1000000000000000000000000000000000000001 as an allowed recipient",
          ),
        }),
      ),
    ).toBe("scope");
    expect(classifyWindowError(new Error("EVM authorisation window exhausted: max_txs, remaining: 0"))).toBe(
      "exhausted",
    );
  });

  it("falls back to codespace pqc + code", () => {
    expect(classifyWindowError({ codespace: "pqc", code: 26 })).toBe("no-window");
    expect(classifyWindowError({ codespace: "pqc", code: 27 })).toBe("exhausted");
    expect(classifyWindowError({ codespace: "pqc", code: 28 })).toBe("invalid");
    expect(classifyWindowError({ codespace: "pqc", code: 62 })).toBe("delegated-no-window");
    expect(classifyWindowError({ codespace: "sdk", code: 27 })).toBeUndefined();
    expect(classifyWindowError({ codespace: "pqc", code: 5 })).toBeUndefined();
  });

  it("returns undefined for unrelated errors and survives cycles", () => {
    expect(classifyWindowError(new Error("insufficient funds"))).toBeUndefined();
    expect(classifyWindowError(undefined)).toBeUndefined();
    const a: Record<string, unknown> = { message: "x" };
    a.cause = a;
    expect(classifyWindowError(a)).toBeUndefined();
  });
});

const REST_SAMPLE = {
  found: true,
  live: true,
  opened_height: "100",
  expiry_height: "700",
  max_txs: "10",
  used_txs: "3",
  max_value: "5000000",
  used_value: "1000000",
  remaining_blocks: "550",
  remaining_txs: "7",
  remaining_value: "4000000",
  native_only: false,
  allowed_targets: ["0xEBB0000000000000000000000000000000000001"],
};

describe("parseWindowStatus / windowSatisfies", () => {
  it("parses the REST answer", () => {
    const w = parseWindowStatus(REST_SAMPLE);
    expect(w.remainingTxs).toBe(7n);
    expect(w.remainingValue).toBe(4_000_000n);
    expect(w.allowedTargets).toEqual(["0xebb0000000000000000000000000000000000001"]);
    expect(parseWindowStatus({ found: false }).live).toBe(false);
  });

  it("checks bounds and targets", () => {
    const w = parseWindowStatus(REST_SAMPLE);
    expect(windowSatisfies(w, { minTxs: 7, minBlocks: 550, minValueUqor: 4_000_000n })).toBe(true);
    expect(windowSatisfies(w, { minTxs: 8 })).toBe(false);
    expect(windowSatisfies(w, { minBlocks: 551 })).toBe(false);
    expect(windowSatisfies(w, { minValueUqor: 4_000_001n })).toBe(false);
    expect(windowSatisfies(w, { targets: ["0xEBB0000000000000000000000000000000000001"] })).toBe(true);
    expect(windowSatisfies(w, { targets: ["0x1000000000000000000000000000000000000001"] })).toBe(false);
    expect(
      windowSatisfies(
        { ...w, allowedTargets: [] },
        { targets: ["0x1000000000000000000000000000000000000001"] },
      ),
    ).toBe(true);
    expect(windowSatisfies({ ...w, nativeOnly: true }, {})).toBe(false);
    expect(windowSatisfies({ ...w, live: false }, {})).toBe(false);
  });

  it("unscoped: true requires an unscoped window; targets: [] does not", () => {
    const scoped = parseWindowStatus(REST_SAMPLE);
    const unscoped = { ...scoped, allowedTargets: [] };
    expect(windowSatisfies(scoped, { targets: [] })).toBe(true); // backwards compatible: asks for nothing
    expect(windowSatisfies(scoped, { unscoped: true })).toBe(false);
    expect(windowSatisfies(unscoped, { unscoped: true })).toBe(true);
    expect(windowSatisfies(unscoped, { unscoped: true, targets: [SETTLEMENT] })).toBe(true);
  });
});

const SETTLEMENT = "0xebb0000000000000000000000000000000000001" as const;
const defaults: WindowOpenParams = {
  blocks: 600,
  maxTxs: 10,
  maxValueUqor: 5_000_000n,
  allowedTargets: [SETTLEMENT],
};

/** An in-memory chain: opening replaces the window and consumes a nonce. */
class FakeBackend implements WindowBackend {
  window: EvmWindowStatus = parseWindowStatus({ found: false });
  height = 100;
  nonce = 4;
  opens = 0;
  failNextOpen: Error | undefined;
  async fetchWindow() {
    return this.window;
  }
  async openWindow(p: Required<WindowOpenParams>) {
    await new Promise((r) => setTimeout(r, 5));
    if (this.failNextOpen) {
      const e = this.failNextOpen;
      this.failNextOpen = undefined;
      throw e;
    }
    this.opens++;
    this.height += 2;
    this.nonce += 1;
    const blocks = BigInt(p.blocks);
    this.window = parseWindowStatus({
      found: true,
      live: true,
      openedHeight: BigInt(this.height),
      expiryHeight: BigInt(this.height) + blocks,
      maxTxs: BigInt(p.maxTxs),
      usedTxs: 0n,
      maxValue: p.maxValueUqor,
      usedValue: 0n,
      remainingBlocks: blocks,
      remainingTxs: BigInt(p.maxTxs),
      remainingValue: p.maxValueUqor,
      nativeOnly: false,
      allowedTargets: [...p.allowedTargets],
    });
    return { txHash: `HASH${this.opens}`, height: this.height };
  }
  async evmNonce() {
    return this.nonce;
  }
}

const mk = (b: FakeBackend) =>
  new WindowManager({ backend: b, defaults, pollIntervalMs: 1, sleep: async () => undefined });

describe("WindowManager", () => {
  it("opens when there is no window and re-reads the nonce", async () => {
    const b = new FakeBackend();
    const m = mk(b);
    const r = await m.ensureWindow({ minTxs: 1 });
    expect(r.opened).toBe(true);
    expect(r.txHash).toBe("HASH1");
    expect(await m.takeNonce()).toBe(5); // 4 + the nonce the open consumed
    expect(await m.takeNonce()).toBe(6);
  });

  it("does not double-open under concurrency", async () => {
    const b = new FakeBackend();
    const m = mk(b);
    const results = await Promise.all([m.ensureWindow(), m.ensureWindow(), m.ensureWindow({ minTxs: 2 })]);
    expect(b.opens).toBe(1);
    expect(results.filter((r) => r.opened)).toHaveLength(1);
  });

  it("renews (replaces) when a bound runs low or a target is missing", async () => {
    const b = new FakeBackend();
    const m = mk(b);
    await m.ensureWindow();
    b.window = { ...b.window, remainingTxs: 1n };
    expect((await m.ensureWindow({ minTxs: 1 })).opened).toBe(false);
    expect((await m.ensureWindow({ minTxs: 2 })).opened).toBe(true);
    expect(b.opens).toBe(2);
    const token = "0x2000000000000000000000000000000000000002" as const;
    const r = await m.ensureWindow({
      targets: [SETTLEMENT, token],
      open: { allowedTargets: [SETTLEMENT, token] },
    });
    expect(r.opened).toBe(true);
    expect(r.window.allowedTargets).toEqual([SETTLEMENT, token]);
  });

  it("ensureWindow({ unscoped: true }) replaces a scoped window with an unscoped one", async () => {
    const b = new FakeBackend();
    const m = mk(b);
    await m.ensureWindow();
    expect(b.window.allowedTargets).toEqual([SETTLEMENT]);
    expect((await m.ensureWindow({ targets: [] })).opened).toBe(false);
    const r = await m.ensureWindow({ unscoped: true });
    expect(r.opened).toBe(true);
    expect(r.window.allowedTargets).toEqual([]);
    expect((await m.ensureWindow({ unscoped: true })).opened).toBe(false);
    expect(b.opens).toBe(2);
  });

  it("throws when the new window still cannot satisfy the requirement", async () => {
    const m = mk(new FakeBackend());
    await expect(m.ensureWindow({ minTxs: 11 })).rejects.toThrow(/does not satisfy/);
  });

  it("nonce reservations wait for an open in flight", async () => {
    const b = new FakeBackend();
    const m = mk(b);
    const [, n] = await Promise.all([m.open(), m.takeNonce()]);
    expect(n).toBe(5);
  });

  it("surfaces open failures and keeps working afterwards", async () => {
    const b = new FakeBackend();
    const m = mk(b);
    b.failNextOpen = Object.assign(new Error("invalid EVM authorisation window"), { code: 28 });
    const err = await m.ensureWindow().catch((e: unknown) => e);
    expect(m.classify(err)).toBe("invalid");
    expect((await m.ensureWindow()).opened).toBe(true);
  });

  it("times out if the window never appears", async () => {
    const b = new FakeBackend();
    b.openWindow = async () => ({ txHash: "X", height: 1 });
    const m = new WindowManager({ backend: b, defaults, pollIntervalMs: 1, inclusionTimeoutMs: 5 });
    await expect(m.open()).rejects.toThrow(/did not appear/);
  });

  it("validates open parameters", () => {
    expect(() => checkOpenParams({ ...defaults, blocks: 0 })).toThrow(RangeError);
    expect(() => checkOpenParams({ ...defaults, blocks: 17_281 })).toThrow(RangeError);
    expect(() => checkOpenParams({ ...defaults, maxTxs: 1001 })).toThrow(RangeError);
    expect(() => checkOpenParams({ ...defaults, maxValueUqor: 0n })).toThrow(RangeError);
    const many = Array.from(
      { length: 17 },
      (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}` as `0x${string}`,
    );
    expect(() => checkOpenParams({ ...defaults, allowedTargets: many })).toThrow(RangeError);
    expect(
      checkOpenParams({
        ...defaults,
        allowedTargets: [SETTLEMENT, SETTLEMENT.toUpperCase().replace("0X", "0x") as `0x${string}`],
      }).allowedTargets,
    ).toEqual([SETTLEMENT]);
  });

  it("budgetFor and classify are exposed", () => {
    const m = mk(new FakeBackend());
    expect(m.budgetFor(2_000_000n, 125_000_000_000n)).toBe(250_000n);
    expect(m.classify({ codespace: "pqc", code: 26 })).toBe("no-window");
  });
});
