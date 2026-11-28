import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildSdkVectors, serializeVectors, VECTOR_COSMOS_CHAIN_ID } from "../src/fixtures.js";
import { decayedBuyAmount, hashOrder, orderFromJSON, verifyMessageData } from "../src/index.js";

const FILE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../contracts/test/fixtures/sdk-vectors.json",
);

describe("sdk-vectors.json", async () => {
  const v = await buildSdkVectors();

  it("is deterministic", async () => {
    expect(serializeVectors(await buildSdkVectors())).toBe(serializeVectors(v));
  });

  it("covers the required edge cases", () => {
    expect(v.orders.length).toBeGreaterThanOrEqual(8);
    const orders = v.orders.map((o) => orderFromJSON(o.order));
    expect(orders.some((o) => o.recipient === "0x0000000000000000000000000000000000000000")).toBe(true);
    expect(orders.some((o) => o.sellAmount === (1n << 128n) - 1n)).toBe(true);
    expect(orders.some((o) => o.startTime === o.endTime)).toBe(true);
    expect(orders.some((o) => o.exclusiveFiller !== "0x0000000000000000000000000000000000000000")).toBe(true);
    expect(orders.some((o) => o.partiallyFillable) && orders.some((o) => !o.partiallyFillable)).toBe(true);
  });

  it("is internally consistent and every signature verifies", () => {
    for (const o of v.orders) {
      const order = orderFromJSON(o.order);
      expect(hashOrder(order)).toBe(o.orderHash);
      for (const d of o.decay) expect(decayedBuyAmount(order, d.t).toString()).toBe(d.buyAmount);
      const data = new TextEncoder().encode(o.orderData);
      expect(verifyMessageData(v.pqc.publicKey, VECTOR_COSMOS_CHAIN_ID, data, o.signature)).toBe(true);
    }
    for (const m of [...v.cancels, ...v.epochs, ...v.withdraws]) {
      expect(
        verifyMessageData(
          v.pqc.publicKey,
          VECTOR_COSMOS_CHAIN_ID,
          new TextEncoder().encode(m.data),
          m.signature,
        ),
      ).toBe(true);
    }
  });

  it.runIf(existsSync(FILE))("the committed file is up to date (run gen-vectors)", () => {
    expect(readFileSync(FILE, "utf8").replace(/\r\n/g, "\n")).toBe(serializeVectors(v));
  });
});
