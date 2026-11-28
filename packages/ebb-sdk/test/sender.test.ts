import { encodeErrorResult, type Hash, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { type Address, EBB_SETTLEMENT_ABI, type EvmWindowStatus, windowSatisfies } from "../src/index.js";
import { classifySendError, isScopeError, revertName } from "../src/node/classify.js";
import type { Fees, Receipt, TxChain, WindowLike } from "../src/node/sender.js";
import { WindowedSender } from "../src/node/sender.js";

const SETTLEMENT: Address = "0xebb0000000000000000000000000000000000001";
const TOKEN: Address = "0x3000000000000000000000000000000000000003";
const STRANGER: Address = "0x9000000000000000000000000000000000000009";

function windowStatus(over: Partial<EvmWindowStatus> = {}): EvmWindowStatus {
  return {
    found: true,
    live: true,
    openedHeight: 1n,
    expiryHeight: 5000n,
    maxTxs: 200n,
    usedTxs: 0n,
    maxValue: 50_000_000n,
    usedValue: 0n,
    remainingBlocks: 4000n,
    remainingTxs: 200n,
    remainingValue: 50_000_000n,
    nativeOnly: false,
    allowedTargets: [SETTLEMENT, TOKEN, STRANGER],
    ...over,
  };
}

/** A mocked WindowManager that records the order of operations. */
class MockWindow implements WindowLike {
  trace: string[];
  nonce = 10;
  current = windowStatus();
  constructor(trace: string[]) {
    this.trace = trace;
  }
  async status() {
    return this.current;
  }
  async ensureWindow(req?: Parameters<WindowLike["ensureWindow"]>[0]) {
    if (req && windowSatisfies(this.current, req)) return { opened: false, window: this.current };
    return { ...(await this.open()), opened: true };
  }
  async open() {
    this.trace.push("open");
    this.nonce++; // an open consumes one EVM nonce
    this.current = windowStatus({ openedHeight: 100n });
    return { txHash: "0xopen", window: this.current, nonce: this.nonce };
  }
  async takeNonce() {
    return this.nonce++;
  }
  async resyncNonce() {
    this.trace.push("resync");
    this.nonce = this.chainNonce;
    return this.nonce;
  }
  chainNonce = 10;
}

type SendFn = (tx: { nonce: number; data: Hex }) => Promise<Hash>;

class MockChain implements TxChain {
  trace: string[];
  sendImpl: SendFn = async ({ nonce }) => `0x${nonce.toString(16).padStart(64, "0")}`;
  estimateImpl: () => Promise<bigint> = async () => 100_000n;
  receipts = new Map<Hash, { resolve: (r: Receipt) => void; promise: Promise<Receipt> }>();
  constructor(trace: string[]) {
    this.trace = trace;
  }
  estimateGas() {
    return this.estimateImpl();
  }
  async fees(): Promise<Fees> {
    return { maxFeePerGas: 137_500_000_000n, maxPriorityFeePerGas: 12_500_000_000n };
  }
  async send(tx: { to: Address; data: Hex; gas: bigint; nonce: number } & Fees) {
    const h = await this.sendImpl(tx);
    this.trace.push(`send:${tx.nonce}`);
    return h;
  }
  waitReceipt(hash: Hash) {
    let resolve!: (r: Receipt) => void;
    const promise = new Promise<Receipt>((r) => {
      resolve = r;
    });
    this.receipts.set(hash, { resolve, promise });
    return promise;
  }
  confirm(hash: Hash) {
    this.trace.push(`receipt:${hash.slice(-2)}`);
    this.receipts.get(hash)?.resolve({ status: "success", blockNumber: 1n, gasUsed: 90_000n });
  }
}

const exhausted = () =>
  Object.assign(new Error("Missing or invalid parameters"), {
    details: "EVM authorisation window exhausted: max_txs reached (remaining: txs 0)",
  });
const scope = () =>
  Object.assign(new Error("Missing or invalid parameters"), {
    details: `EVM authorisation window does not admit this transaction: window does not list ${STRANGER} as an allowed recipient`,
  });

function setup() {
  const trace: string[] = [];
  const window = new MockWindow(trace);
  const chain = new MockChain(trace);
  const events: string[] = [];
  const sender = new WindowedSender({
    window,
    chain,
    abi: EBB_SETTLEMENT_ABI,
    policy: { minBlocks: 200, minTxs: 5, valueMultiplier: 3n, targets: [SETTLEMENT, TOKEN, STRANGER] },
    onEvent: (e) => events.push(`${e.kind}:${e.message}`),
  });
  return { trace, window, chain, sender, events };
}

describe("window error classification", () => {
  it("separates a scope refusal from a genuine exhaustion (both are code 27)", () => {
    expect(classifySendError(exhausted())).toBe("exhausted");
    expect(classifySendError(scope())).toBe("scope");
    expect(isScopeError(scope())).toBe(true);
    expect(isScopeError(exhausted())).toBe(false);
    expect(classifySendError(new Error("window admits listed recipients only, not contract creation"))).toBe(
      "scope",
    );
    expect(classifySendError(new Error("no open EVM authorisation window"))).toBe("no-window");
    expect(classifySendError(new Error("nonce too low: next nonce 12, tx nonce 11"))).toBe("nonce-too-low");
    expect(classifySendError(new Error("socket hang up"))).toBe("unknown");
  });

  it("decodes custom revert names", () => {
    const data = encodeErrorResult({ abi: EBB_SETTLEMENT_ABI, errorName: "Overfill" });
    const err = { message: "execution reverted", cause: { data } };
    expect(classifySendError(err)).toBe("revert");
    expect(revertName(err, EBB_SETTLEMENT_ABI)).toBe("Overfill");
  });
});

describe("WindowedSender", () => {
  it("uses explicit gas = estimate × 1.2 and stays serial", async () => {
    const { sender, trace } = setup();
    const res = await sender.send({ label: "a", to: SETTLEMENT, data: "0x01" });
    expect(res.ok && res.gas).toBe(120_000n);
    await sender.send({ label: "b", to: SETTLEMENT, data: "0x02" });
    expect(trace).toEqual(["send:10", "send:11"]);
  });

  it("exhausted mid-batch: pauses, awaits in-flight receipts, renews, resyncs and resumes", async () => {
    const { sender, trace, window, chain, events } = setup();
    const first = await sender.send({ label: "tx1", to: SETTLEMENT, data: "0x01" });
    expect(first.ok).toBe(true);
    let failOnce = true;
    chain.sendImpl = async ({ nonce }) => {
      if (failOnce) {
        failOnce = false;
        throw exhausted();
      }
      return `0x${nonce.toString(16).padStart(64, "0")}`;
    };
    // the chain will report nonce 12 after the open (tx1 = 10, open = 11)
    window.chainNonce = 12;
    const second = sender.send({ label: "tx2", to: SETTLEMENT, data: "0x02" });
    const third = sender.send({ label: "tx3", to: SETTLEMENT, data: "0x03" });
    // the renewal must wait for tx1's receipt before re-opening
    await new Promise((r) => setTimeout(r, 20));
    expect(trace).not.toContain("open");
    expect(sender.state).toBe("renewing");
    if (first.ok) chain.confirm(first.hash);
    const [r2, r3] = await Promise.all([second, third]);
    expect(r2.ok && r3.ok).toBe(true);
    const iOpen = trace.indexOf("open");
    expect(trace.indexOf("receipt:0a")).toBeLessThan(iOpen);
    // after the refused send the local nonce is resynced, then the window re-opened and resynced again
    expect(trace.slice(iOpen)).toEqual(["open", "resync", "send:12", "send:13"]);
    expect(sender.renewals).toBe(1);
    expect(sender.state).toBe("running");
    expect(events.some((e) => e.startsWith("window:window opened"))).toBe(true);
  });

  it("nonce too low (e.g. signed before an open): resync and retry", async () => {
    const { sender, trace, window, chain } = setup();
    window.nonce = 5; // stale local counter
    window.chainNonce = 10;
    chain.sendImpl = async ({ nonce }) => {
      if (nonce < 10) throw new Error("nonce too low: next nonce 10, tx nonce 5");
      return `0x${nonce.toString(16).padStart(64, "0")}`;
    };
    const res = await sender.send({ label: "a", to: SETTLEMENT, data: "0x01" });
    expect(res.ok).toBe(true);
    expect(trace).toEqual(["resync", "send:10"]);
  });

  it("a scope refusal is a config bug: no renewal loop, reported, nonce resynced", async () => {
    const { sender, trace, chain, events } = setup();
    chain.sendImpl = async () => {
      throw scope();
    };
    const res = await sender.send({ label: "a", to: STRANGER, data: "0x01" });
    expect(res).toMatchObject({ ok: false, kind: "scope", stage: "send" });
    expect(trace).toEqual(["resync"]);
    expect(trace).not.toContain("open");
    expect(events.some((e) => e.startsWith("error:"))).toBe(true);
  });

  it("refuses targets outside its own policy before touching the chain", async () => {
    const { sender, trace } = setup();
    const res = await sender.send({
      label: "a",
      to: "0x7000000000000000000000000000000000000007",
      data: "0x",
    });
    expect(res).toMatchObject({ ok: false, kind: "scope" });
    expect(trace).toEqual([]);
  });

  it("a revert at estimate costs nothing and is reported with its error name", async () => {
    const { sender, trace, chain } = setup();
    const data = encodeErrorResult({ abi: EBB_SETTLEMENT_ABI, errorName: "OrderExpired" });
    chain.estimateImpl = async () => {
      throw Object.assign(new Error("execution reverted"), { cause: { data } });
    };
    const res = await sender.send({ label: "a", to: SETTLEMENT, data: "0x01" });
    expect(res).toMatchObject({ ok: false, kind: "revert", stage: "estimate", reason: "OrderExpired" });
    expect(trace).toEqual([]);
  });

  it("renews proactively when the window is below policy (too few blocks left)", async () => {
    const { sender, trace, window } = setup();
    window.current = windowStatus({ remainingBlocks: 150n });
    window.chainNonce = 11;
    const res = await sender.send({ label: "a", to: SETTLEMENT, data: "0x01" });
    expect(res.ok).toBe(true);
    expect(trace).toEqual(["open", "resync", "send:11"]);
  });

  it("a second exhaustion after renewing is not retried forever", async () => {
    const { sender, trace, chain } = setup();
    chain.sendImpl = async () => {
      throw exhausted();
    };
    const res = await sender.send({ label: "a", to: SETTLEMENT, data: "0x01" });
    expect(res).toMatchObject({ ok: false, kind: "exhausted" });
    expect(trace.filter((t) => t === "open")).toHaveLength(1);
  });
});
