import { hashOrder } from "@ebb/sdk";
import { describe, expect, it } from "vitest";
import { RECORDED_ATTACK } from "./deployments";
import { createMockClient, DEMO_MAKER } from "./mockClient";

describe("mock client", () => {
  const ebb = createMockClient();

  it("prepares an order whose DATA commits to the SDK hash", async () => {
    const p = await ebb.prepareOrder(DEMO_MAKER, {
      sell: "qETH",
      buy: "qUSD",
      sellAmount: 10n ** 18n,
      startBuyAmount: 3_500_000_000n,
      endBuyAmount: 3_300_000_000n,
      decaySeconds: 120,
      deadlineExtensionSeconds: 60,
      partiallyFillable: true,
    });
    expect(p.orderHash).toBe(hashOrder(p.order));
    expect(p.data.split("\n")).toEqual(["Ebb order v1", "chain:9800", expect.stringMatching(/^settlement:0x[0-9a-f]{40}$/), `order:${p.orderHash}`]);
    expect(p.order.deadline - p.order.endTime).toBe(60);
  });

  it.runIf(RECORDED_ATTACK !== null)("uses the same scenario ids and order as deployments/attack-latest.json", async () => {
    const plan = await ebb.attackPlan();
    expect(plan.scenarios.filter((s) => !s.honest).map((s) => s.id)).toEqual(RECORDED_ATTACK?.scenarios.map((s) => s.id));
  });

  it("mirrors the 16 recorded attacks plus the honest fill, and never claims a real tx", async () => {
    const plan = await ebb.attackPlan();
    expect(plan.source).toBe("mock");
    expect(plan.scenarios.filter((s) => !s.honest)).toHaveLength(16);
    expect(plan.scenarios.at(-1)?.honest).toBe(true);
    const r = await ebb.runAttack("withdraw");
    expect(r).toMatchObject({ outcome: "refused", error: "BadSignatureLength()", onChain: false, tokensMoved: 0n });
  }, 10_000);
});
