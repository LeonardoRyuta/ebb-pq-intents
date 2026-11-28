import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type KeyStatus, LocalPqcSigner, mlDsaKeygen, QORE_TESTNET, verifyMessageData } from "@ebb/sdk";
import { bytesToHex, hexToBytes, keccak256 } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { type DemoKeyInput, demoKeyFileBody, writeDemoKeyFile } from "../src/demokey.js";

const kp = mlDsaKeygen(new Uint8Array(32).fill(5));
const other = mlDsaKeygen(new Uint8Array(32).fill(6));
const ADDRESS = "0x1000000000000000000000000000000000000001" as const;
const status = (pk: Uint8Array, usable = true): KeyStatus => ({
  registered: true,
  algorithmId: 1,
  publicKey: bytesToHex(pk),
  possessionProven: usable,
  usable,
  ...(usable ? { keyHash: keccak256(pk) } : {}),
});
const input: DemoKeyInput = {
  address: ADDRESS,
  publicKey: kp.publicKey,
  secretKey: kp.secretKey,
  network: QORE_TESTNET,
  rpcChainId: 9800,
  status: status(kp.publicKey),
};
const dir = mkdtempSync(join(tmpdir(), "ebb-demokey-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("export-demo-key", () => {
  it("writes the web loader's format, and the key signs for the registered pubkey", async () => {
    const json = JSON.parse(demoKeyFileBody(input)) as Record<string, string>;
    expect(Object.keys(json).sort()).toEqual(["address", "cosmosChainId", "secretKey"]);
    expect(json.address).toBe(ADDRESS);
    expect(json.cosmosChainId).toBe("qorechain-diana");
    const sk = hexToBytes(json.secretKey as `0x${string}`);
    expect(sk).toHaveLength(4896);
    const signer = new LocalPqcSigner({ address: ADDRESS, secretKey: sk, cosmosChainId: "qorechain-diana" });
    const data = new TextEncoder().encode("Ebb demo signer check");
    expect(verifyMessageData(kp.publicKey, "qorechain-diana", data, await signer.signMessageData(data))).toBe(
      true,
    );
  });

  it("refuses off testnet, unproven keys and a key that is not the registered one", () => {
    expect(() => demoKeyFileBody({ ...input, rpcChainId: 9801 })).toThrow(/testnet only/);
    expect(() =>
      demoKeyFileBody({ ...input, network: { ...QORE_TESTNET, cosmosChainId: "qorechain-vladi" } }),
    ).toThrow(/testnet only/);
    expect(() => demoKeyFileBody({ ...input, status: status(kp.publicKey, false) })).toThrow(/no proven/);
    expect(() => demoKeyFileBody({ ...input, status: status(other.publicKey) })).toThrow(
      /not the one registered/,
    );
  });

  it("never puts key material in error messages", () => {
    const skHex = bytesToHex(kp.secretKey).slice(2, 42);
    for (const bad of [
      { ...input, rpcChainId: 1 },
      { ...input, status: status(other.publicKey) },
    ]) {
      try {
        demoKeyFileBody(bad);
      } catch (e) {
        expect((e as Error).message).not.toContain(skHex);
      }
    }
  });

  it("writes mode 600 and refuses to overwrite without force", () => {
    const p = join(dir, "demo.json");
    writeDemoKeyFile(p, demoKeyFileBody(input));
    expect(() => writeDemoKeyFile(p, "x")).toThrow();
    writeDemoKeyFile(p, demoKeyFileBody(input), true);
    expect(JSON.parse(readFileSync(p, "utf8")).address).toBe(ADDRESS);
    if (process.platform !== "win32") expect(statSync(p).mode & 0o777).toBe(0o600);
  });
});
