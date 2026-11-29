import { mlDsaKeygen, PQC_KEY_STATUS_ABI } from "@ebb/sdk";
import { encodeFunctionResult, type Hex, toHex } from "viem";
import { afterEach, describe, expect, it } from "vitest";
import { currentSigner, forgetSigner, loadDemoSigner } from "./signer";

const address = "0x00000000000000000000000000000000000000d1";
const seed = (b: number) => new Uint8Array(32).fill(b);
const keyA = mlDsaKeygen(seed(1));
const keyB = mlDsaKeygen(seed(2));

/** A `call` that answers pqcKeyStatus with `pubkey` registered and proven. */
const chainWith = (pubkey: Uint8Array) => ({
  call: async () => ({
    data: encodeFunctionResult({ abi: PQC_KEY_STATUS_ABI, functionName: "pqcKeyStatus", result: [true, 1, toHex(pubkey), true] }) as Hex,
  }),
});

const file = (sk: Uint8Array, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ address, secretKey: toHex(sk), cosmosChainId: "qorechain-diana", ...extra });

const ctx = (pubkey: Uint8Array) => ({ cosmosChainId: "qorechain-diana", chainId: 9800, publicClient: chainWith(pubkey) });

afterEach(() => forgetSigner());

describe("demo signer", () => {
  it("loads a key that matches the on-chain registration", async () => {
    const info = await loadDemoSigner(file(keyA.secretKey), ctx(keyA.publicKey));
    expect(info).toEqual({ kind: "demo", address, label: "Demo signer (local test key)" });
    expect(currentSigner()?.address).toBe(address);
  });

  it("refuses a key that isn't the registered one", async () => {
    await expect(loadDemoSigner(file(keyB.secretKey), ctx(keyA.publicKey))).rejects.toThrow(/not the one registered/);
    expect(currentSigner()).toBeNull();
  });

  it("refuses anything but testnet", async () => {
    await expect(loadDemoSigner(file(keyA.secretKey), { ...ctx(keyA.publicKey), chainId: 9801 })).rejects.toThrow(/testnet/);
    await expect(loadDemoSigner(file(keyA.secretKey, { cosmosChainId: "qorechain-vladi" }), ctx(keyA.publicKey))).rejects.toThrow(/qorechain-vladi/);
  });

  it("gives clear errors for malformed files", async () => {
    const c = ctx(keyA.publicKey);
    await expect(loadDemoSigner("not json", c)).rejects.toThrow(/isn't a demo key file/);
    await expect(loadDemoSigner("[]", c)).rejects.toThrow(/isn't a demo key file/);
    await expect(loadDemoSigner(JSON.stringify({ secretKey: "0x00" }), c)).rejects.toThrow(/no valid 0x address/);
    await expect(loadDemoSigner(JSON.stringify({ address }), c)).rejects.toThrow(/no secretKey/);
    await expect(loadDemoSigner(JSON.stringify({ address, secretKey: "0xzz" }), c)).rejects.toThrow(/expected hex/);
    await expect(loadDemoSigner(JSON.stringify({ address, secretKey: "0xabcd" }), c)).rejects.toThrow(/4896 bytes/);
    expect(currentSigner()).toBeNull();
  });

  it("explains an unreachable chain or an unregistered address", async () => {
    const down = { cosmosChainId: "qorechain-diana", chainId: 9800, publicClient: { call: async () => Promise.reject(new Error("fetch failed\nstack…")) } };
    await expect(loadDemoSigner(file(keyA.secretKey), down)).rejects.toThrow(/Couldn't read the registered key .*: fetch failed$/);
    const unregistered = {
      cosmosChainId: "qorechain-diana",
      chainId: 9800,
      publicClient: {
        call: async () => ({
          data: encodeFunctionResult({ abi: PQC_KEY_STATUS_ABI, functionName: "pqcKeyStatus", result: [false, 0, "0x", false] }) as Hex,
        }),
      },
    };
    await expect(loadDemoSigner(file(keyA.secretKey), unregistered)).rejects.toThrow(/no proven ML-DSA-87 key/);
  });

  it("forgets the key on request", async () => {
    await loadDemoSigner(file(keyA.secretKey), ctx(keyA.publicKey));
    forgetSigner();
    expect(currentSigner()).toBeNull();
  });
});
