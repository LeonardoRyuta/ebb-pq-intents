import { describe, expect, it } from "vitest";
import { parseAttackRun, parseDeployment } from "./deployments";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

describe("parseDeployment", () => {
  it("accepts flat and nested spellings", () => {
    expect(parseDeployment({ settlement: A(1), amm: A(2), tokens: { qUSD: A(3), qETH: { address: A(4) } } })).toEqual({
      settlement: A(1),
      amm: A(2),
      tokens: { qUSD: A(3), qETH: A(4) },
    });
    expect(parseDeployment({ contracts: { EbbSettlement: A(1), qUSDToken: A(3), qETHToken: A(4) } })?.settlement).toBe(A(1));
  });

  it("returns null without a settlement or tokens", () => {
    expect(parseDeployment(null)).toBeNull();
    expect(parseDeployment({ settlement: A(1) })).toBeNull();
  });
});

describe("parseAttackRun", () => {
  const run = {
    network: "qorechain-diana (9800)",
    settlement: A(1),
    attacker: A(9),
    victim: A(8),
    scenarios: [
      { id: "withdraw", title: "Withdraw", action: "withdraw(...)", expected: "BadSignatureLength()", result: "REFUSED", error: "BadSignatureLength()", txHash: H(1), mode: "tx", explorer: `https://dashboard.qorechain.io/explorer/tx/${H(1)}`, why: "needs ML-DSA" },
      { id: "forge", title: "Forge", action: "fill(...)", expected: "BadPqcSignature()", result: "REFUSED", error: "BadPqcSignature()", txHash: null, mode: "eth_call", explorer: null, why: "wrong key" },
    ],
    honestFill: { txHash: H(2), gasUsed: 197412 },
    summary: { refused: 2, total: 2, tokensMoved: "0" },
  };

  it("parses the recorded shape", () => {
    const r = parseAttackRun(run);
    expect(r?.scenarios).toHaveLength(2);
    expect(r?.scenarios[1]).toMatchObject({ mode: "eth_call", txHash: null, result: "REFUSED" });
    expect(r?.honestFill).toEqual({ txHash: H(2), gasUsed: 197412 });
    expect(r?.summary).toEqual({ refused: 2, total: 2, tokensMoved: "0" });
  });

  it("rejects missing or malformed files", () => {
    expect(parseAttackRun(null)).toBeNull();
    expect(parseAttackRun({ scenarios: [] })).toBeNull();
    expect(parseAttackRun({ scenarios: [{ id: "x", result: "MAYBE" }] })).toBeNull();
  });

  it("drops non-https explorer links", () => {
    const r = parseAttackRun({ ...run, scenarios: [{ ...run.scenarios[0], explorer: "javascript:alert(1)" }] });
    expect(r?.scenarios[0]?.explorer).toBeNull();
  });
});
