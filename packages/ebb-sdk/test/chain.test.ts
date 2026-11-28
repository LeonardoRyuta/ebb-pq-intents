import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeAbiParameters, type Hex, keccak256, toFunctionSignature } from "viem";
import { describe, expect, it } from "vitest";
import { EBB_SETTLEMENT_ABI, PqcUnavailableError, readKeyStatus, requireUsableKey } from "../src/index.js";

const ADDR = "0x1000000000000000000000000000000000000001" as const;
const fakeClient = (data: Hex | undefined) => ({ call: async () => ({ data }) });
const status = (registered: boolean, alg: number, pk: Hex, proven: boolean) =>
  encodeAbiParameters(
    [{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }],
    [registered, alg, pk, proven],
  );
const PK = `0x${"11".repeat(2592)}` as Hex;

describe("readKeyStatus (4-output ABI, strict)", () => {
  it("decodes a usable key", async () => {
    const s = await readKeyStatus(fakeClient(status(true, 1, PK, true)), ADDR);
    expect(s).toMatchObject({ registered: true, algorithmId: 1, possessionProven: true, usable: true });
    expect(s.keyHash).toBe(keccak256(PK));
    expect(await requireUsableKey(fakeClient(status(true, 1, PK, true)), ADDR)).toBe(PK);
  });

  it("marks unusable keys", async () => {
    for (const enc of [
      status(false, 0, "0x", false),
      status(true, 2, PK, true),
      status(true, 1, PK, false),
      status(true, 1, "0x1234", true),
    ]) {
      const s = await readKeyStatus(fakeClient(enc), ADDR);
      expect(s.usable).toBe(false);
      expect(s.keyHash).toBeUndefined();
      await expect(requireUsableKey(fakeClient(enc), ADDR)).rejects.toThrow(/no proven ML-DSA-87 key/);
    }
  });

  it("fails closed on empty / short return data (inactive precompile)", async () => {
    await expect(readKeyStatus(fakeClient(undefined), ADDR)).rejects.toThrow(PqcUnavailableError);
    await expect(readKeyStatus(fakeClient("0x"), ADDR)).rejects.toThrow(PqcUnavailableError);
    // 3-output answer (what the @qorechain/evm 0.14 ABI assumes) is too short / undecodable
    const three = encodeAbiParameters(
      [{ type: "bool" }, { type: "uint8" }, { type: "bytes" }],
      [false, 0, "0x"],
    );
    await expect(readKeyStatus(fakeClient(three), ADDR)).rejects.toThrow(PqcUnavailableError);
  });
});

const ARTIFACT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../contracts/out/EbbSettlement.sol/EbbSettlement.json",
);

describe("settlement ABI", () => {
  it("has the SPEC §4 functions", () => {
    const sigs = EBB_SETTLEMENT_ABI.filter((x) => x.type === "function").map((f) => toFunctionSignature(f));
    expect(sigs).toContain(
      "fill((address,address,address,address,uint128,uint128,uint128,uint40,uint40,uint40,address,uint40,uint32,bool,uint256),bytes,uint128)",
    );
    expect(sigs).toContain("withdraw(address,address,uint256,address,uint256,uint256,bytes)");
    expect(sigs).toContain("cancel(address,bytes32[],bytes)");
  });

  it.runIf(existsSync(ARTIFACT))(
    "matches the Foundry artifact (every hand-written item exists there)",
    () => {
      const art = JSON.parse(readFileSync(ARTIFACT, "utf8")) as { abi: { type: string; name?: string }[] };
      const have = new Set(
        art.abi
          .filter((x) => x.type === "function")
          .map((f) => toFunctionSignature(f as Parameters<typeof toFunctionSignature>[0])),
      );
      const missing = EBB_SETTLEMENT_ABI.filter((x) => x.type === "function" && x.name !== "hashOrder")
        .map((f) => toFunctionSignature(f))
        .filter((s) => !have.has(s));
      expect(missing).toEqual([]);
    },
  );
});

describe.runIf(process.env.EBB_LIVE === "1")("live testnet (read-only)", async () => {
  const { createEbbPublicClient } = await import("../src/index.js");
  it("readKeyStatus against 0x…0a02", async () => {
    const s = await readKeyStatus(createEbbPublicClient(), "0x0000000000000000000000000000000000000001");
    expect(s.registered).toBe(false);
  });
});
