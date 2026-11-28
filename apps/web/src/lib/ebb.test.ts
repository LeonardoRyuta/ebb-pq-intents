import { decayedBuyAmount } from "@ebb/sdk";
import { describe, expect, it } from "vitest";
import { decayedBuyAmountAtMs, decayProgress, orderText, signedPrefix } from "./ebb";

const o = { startBuyAmount: 5_300_000_000n, endBuyAmount: 5_040_000_000n, startTime: 1_800_000_000, endTime: 1_800_000_120 };

describe("display decay", () => {
  it("equals the SDK value at whole seconds", () => {
    for (const dt of [-5, 0, 1, 37, 60, 119, 120, 500]) {
      const t = o.startTime + dt;
      expect(decayedBuyAmountAtMs(o, t * 1000)).toBe(decayedBuyAmount(o, t));
    }
  });

  it("never increases and stays within [floor, start]", () => {
    let prev = o.startBuyAmount;
    for (let ms = (o.startTime - 1) * 1000; ms <= (o.endTime + 1) * 1000; ms += 333) {
      const v = decayedBuyAmountAtMs(o, ms);
      expect(v <= prev).toBe(true);
      expect(v >= o.endBuyAmount && v <= o.startBuyAmount).toBe(true);
      prev = v;
    }
  });

  it("reports progress from 0 to 1", () => {
    expect(decayProgress(o, o.startTime * 1000)).toBe(0);
    expect(decayProgress(o, (o.startTime + 60) * 1000)).toBeCloseTo(0.5);
    expect(decayProgress(o, (o.endTime + 9) * 1000)).toBe(1);
  });
});

describe("message text", () => {
  it("is the SPEC §2 ORDER DATA", () => {
    const hash = `0x${"ab".repeat(32)}` as const;
    const settlement = "0xEbB0000000000000000000000000000000000001" as const;
    expect(orderText({ chainId: 9800, settlement }, hash)).toBe(
      `Ebb order v1\nchain:9800\nsettlement:0xebb0000000000000000000000000000000000001\norder:${hash}`,
    );
    expect(signedPrefix("qorechain-diana")).toBe("qorechain-msg-v1|qorechain-diana|");
  });
});
