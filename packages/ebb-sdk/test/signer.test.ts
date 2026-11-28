import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { base64 } from "@scure/base";
import { bytesToHex, hexToBytes } from "viem";
import { beforeAll, describe, expect, it } from "vitest";
import {
  epochData,
  evmToQor,
  hashOrder,
  LocalPqcSigner,
  type MessageDomain,
  ML_DSA_87_SIGNATURE_LENGTH,
  mlDsaKeygen,
  type Order,
  orderData,
  parseQorexSignArbitrary,
  QorexPqcSigner,
  QorexSignatureFormatError,
  qorToEvm,
  signCancel,
  signEpoch,
  signedBytes,
  signOrder,
  signWithdraw,
  supportsSignArbitrary,
  verifyCancelSignature,
  verifyEpochSignature,
  verifyMessageData,
  verifyOrderSignature,
  verifyWithdrawSignature,
  ZERO_ADDRESS,
} from "../src/index.js";

const CID = "qorechain-diana";
const domain: MessageDomain = { chainId: 9800, settlement: "0xebb0000000000000000000000000000000000001" };
const MAKER = "0x1000000000000000000000000000000000000001";
const kp = mlDsaKeygen(new Uint8Array(32).fill(7));
const other = mlDsaKeygen(new Uint8Array(32).fill(8));

const order: Order = {
  maker: MAKER,
  sellToken: "0x2000000000000000000000000000000000000002",
  buyToken: "0x3000000000000000000000000000000000000003",
  recipient: ZERO_ADDRESS,
  sellAmount: 10n ** 18n,
  startBuyAmount: 3200n * 10n ** 6n,
  endBuyAmount: 2900n * 10n ** 6n,
  startTime: 1000,
  endTime: 1120,
  deadline: 1420,
  exclusiveFiller: ZERO_ADDRESS,
  exclusivityEnd: 0,
  epoch: 0,
  partiallyFillable: true,
  salt: 42n,
};

let signer: LocalPqcSigner;
beforeAll(() => {
  signer = new LocalPqcSigner({
    address: MAKER,
    secretKey: kp.secretKey,
    publicKey: kp.publicKey,
    cosmosChainId: CID,
  });
});

describe("LocalPqcSigner (real ML-DSA-87)", () => {
  it("signs signedBytes(cid, data) with an empty context, deterministically", async () => {
    const data = orderData(domain, hashOrder(order));
    const sig = await signer.signMessageData(data);
    expect(hexToBytes(sig)).toHaveLength(ML_DSA_87_SIGNATURE_LENGTH);
    expect(await signer.signMessageData(data)).toBe(sig);
    // Raw noble verify over the full signed bytes, empty context: what the precompile does.
    expect(ml_dsa87.verify(hexToBytes(sig), signedBytes(CID, data), kp.publicKey)).toBe(true);
    // A context string would make it a different signature scheme.
    expect(
      ml_dsa87.verify(hexToBytes(sig), signedBytes(CID, data), kp.publicKey, {
        context: new Uint8Array([1]),
      }),
    ).toBe(false);
  });

  it("hedged signatures differ but verify", async () => {
    const h = new LocalPqcSigner({
      address: MAKER,
      secretKey: kp.secretKey,
      cosmosChainId: CID,
      hedged: true,
    });
    const data = epochData(domain, MAKER, 1);
    const [a, b] = [await h.signMessageData(data), await h.signMessageData(data)];
    expect(a).not.toBe(b);
    expect(verifyMessageData(kp.publicKey, CID, data, a)).toBe(true);
    expect(verifyMessageData(kp.publicKey, CID, data, b)).toBe(true);
  });

  it("never serialises the key and can be destroyed", async () => {
    const s = new LocalPqcSigner({ address: MAKER, secretKey: kp.secretKey, cosmosChainId: CID });
    expect(JSON.stringify(s)).not.toContain(bytesToHex(kp.secretKey).slice(2, 40));
    s.destroy();
    await expect(s.signMessageData(epochData(domain, MAKER, 1))).rejects.toThrow(/destroyed/);
  });

  it("checks key length", () => {
    expect(
      () => new LocalPqcSigner({ address: MAKER, secretKey: new Uint8Array(10), cosmosChainId: CID }),
    ).toThrow(RangeError);
  });
});

describe("sign → verify round trips", () => {
  const ctx = { publicKey: kp.publicKey, cosmosChainId: CID, domain };

  it("order", async () => {
    const s = await signOrder(signer, domain, order);
    expect(s.orderHash).toBe(hashOrder(order));
    expect(verifyOrderSignature(ctx, order, s.signature)).toBe(true);
    expect(verifyOrderSignature({ ...ctx, publicKey: bytesToHex(kp.publicKey) }, order, s.signature)).toBe(
      true,
    );
    // tampered order / domain / chain / key → false
    expect(verifyOrderSignature(ctx, { ...order, endBuyAmount: order.endBuyAmount - 1n }, s.signature)).toBe(
      false,
    );
    expect(verifyOrderSignature({ ...ctx, domain: { ...domain, chainId: 9801 } }, order, s.signature)).toBe(
      false,
    );
    expect(
      verifyOrderSignature({ ...ctx, domain: { ...domain, settlement: MAKER } }, order, s.signature),
    ).toBe(false);
    expect(verifyOrderSignature({ ...ctx, cosmosChainId: "qorechain-vladi" }, order, s.signature)).toBe(
      false,
    );
    expect(verifyOrderSignature({ ...ctx, publicKey: other.publicKey }, order, s.signature)).toBe(false);
  });

  it("tampered message bytes or signature → false, never throws", async () => {
    const data = orderData(domain, hashOrder(order));
    const sig = hexToBytes(await signer.signMessageData(data));
    const flipped = Uint8Array.from(data);
    flipped[flipped.length - 1] = (flipped[flipped.length - 1] ?? 0) ^ 1;
    expect(verifyMessageData(kp.publicKey, CID, flipped, sig)).toBe(false);
    const badSig = Uint8Array.from(sig);
    badSig[100] = (badSig[100] ?? 0) ^ 0x80;
    expect(verifyMessageData(kp.publicKey, CID, data, badSig)).toBe(false);
    expect(verifyMessageData(kp.publicKey, CID, data, sig.slice(0, -1))).toBe(false);
    expect(verifyMessageData(kp.publicKey, CID, data, new Uint8Array([...sig, 0]))).toBe(false);
    expect(verifyMessageData(kp.publicKey.slice(1), CID, data, sig)).toBe(false);
    expect(verifyMessageData("0xnothex", CID, data, sig)).toBe(false);
    expect(verifyMessageData(kp.publicKey, "bad chain", data, sig)).toBe(false);
  });

  it("cancel, epoch, withdraw", async () => {
    const hashes = [hashOrder(order), hashOrder({ ...order, salt: 43n })];
    const c = await signCancel(signer, domain, MAKER, hashes);
    expect(verifyCancelSignature(ctx, MAKER, hashes, c.signature)).toBe(true);
    expect(verifyCancelSignature(ctx, MAKER, [...hashes].reverse(), c.signature)).toBe(false);
    expect(verifyCancelSignature(ctx, MAKER, hashes.slice(0, 1), c.signature)).toBe(false);

    const e = await signEpoch(signer, domain, MAKER, 5);
    expect(verifyEpochSignature(ctx, MAKER, 5, e.signature)).toBe(true);
    expect(verifyEpochSignature(ctx, MAKER, 6, e.signature)).toBe(false);

    const wp = {
      maker: MAKER,
      token: order.buyToken,
      amount: 7n,
      to: MAKER,
      nonce: 0n,
      deadline: 2000n,
    } as const;
    const w = await signWithdraw(signer, domain, wp);
    expect(verifyWithdrawSignature(ctx, wp, w.signature)).toBe(true);
    expect(verifyWithdrawSignature(ctx, { ...wp, nonce: 1n }, w.signature)).toBe(false);
    expect(verifyWithdrawSignature(ctx, { ...wp, to: order.sellToken }, w.signature)).toBe(false);
  });

  it("refuses to sign for a different maker", async () => {
    await expect(signOrder(signer, domain, { ...order, maker: order.sellToken })).rejects.toThrow(
      /not the maker/,
    );
    await expect(signCancel(signer, domain, MAKER, [])).rejects.toThrow(/nothing to cancel/);
  });
});

describe("QoreX (provisional format, R4 message-signing-v1)", () => {
  const sigBytes = new Uint8Array(ML_DSA_87_SIGNATURE_LENGTH).fill(3);
  const documented = {
    signatureType: "ml-dsa-87-hybrid",
    classical: {
      keyType: "eth_secp256k1", // gitleaks:allow (not a secret: a key-type name)
      publicKey: base64.encode(new Uint8Array(33)),
      signature: base64.encode(new Uint8Array(64)),
    },
    pq: { algorithmId: 1, signature: base64.encode(sigBytes) },
    pub_key: { type: "ethermint/PubKeyEthSecp256k1", value: "AA==" },
    signature: base64.encode(new Uint8Array(64)),
  };

  it("extracts the ML-DSA half from the documented shape (object or JSON string)", () => {
    expect(parseQorexSignArbitrary(documented)).toBe(bytesToHex(sigBytes));
    expect(parseQorexSignArbitrary(JSON.stringify(documented))).toBe(bytesToHex(sigBytes));
    expect(parseQorexSignArbitrary({ pq: { signature: bytesToHex(sigBytes) } })).toBe(bytesToHex(sigBytes));
  });

  it("rejects anything else", () => {
    const bad: unknown[] = [
      undefined,
      "not json",
      { ...documented, signatureType: "secp256k1" },
      { ...documented, pq: undefined },
      { ...documented, pq: { algorithmId: 2, signature: documented.pq.signature } },
      { ...documented, pq: { algorithmId: 1, signature: base64.encode(sigBytes.slice(1)) } },
      { ...documented, pq: { algorithmId: 1, signature: "***" } },
      { ...documented, pq: { algorithmId: 1, signature: "0xzz" } },
    ];
    for (const b of bad) expect(() => parseQorexSignArbitrary(b)).toThrow(QorexSignatureFormatError);
  });

  it("QorexPqcSigner passes DATA as text and returns the parsed signature", async () => {
    const qor = evmToQor(MAKER);
    expect(qorToEvm(qor)).toBe(MAKER);
    const calls: [string, string, string | Uint8Array][] = [];
    const provider = {
      capabilities: ["signArbitrary"],
      enable: async () => undefined,
      getKey: async () => ({ bech32Address: qor, algo: "ethsecp256k1" }),
      signArbitrary: async (c: string, s: string, d: string | Uint8Array) => {
        calls.push([c, s, d]);
        // Emulate the wallet with the real key, per message-signing-v1.
        const msg = signedBytes(c, new TextEncoder().encode(d as string));
        return {
          ...documented,
          pq: { algorithmId: 1, signature: base64.encode(ml_dsa87.sign(msg, kp.secretKey)) },
        };
      },
    };
    expect(supportsSignArbitrary(provider)).toBe(true);
    expect(supportsSignArbitrary({ capabilities: [] })).toBe(false);
    expect(supportsSignArbitrary(undefined)).toBe(false);
    const q = await QorexPqcSigner.connect(provider, CID);
    expect(q.address).toBe(MAKER);
    const s = await signOrder(q, domain, order);
    expect(calls[0]?.[0]).toBe(CID);
    expect(calls[0]?.[1]).toBe(qor);
    expect(calls[0]?.[2]).toBe(new TextDecoder().decode(orderData(domain, s.orderHash)));
    expect(
      verifyOrderSignature({ publicKey: kp.publicKey, cosmosChainId: CID, domain }, order, s.signature),
    ).toBe(true);
  });

  it("refuses a non-coin-60 account", async () => {
    const provider = {
      capabilities: ["signArbitrary"],
      enable: async () => undefined,
      getKey: async () => ({ bech32Address: evmToQor(MAKER), algo: "secp256k1" }),
      signArbitrary: async () => documented,
    };
    await expect(QorexPqcSigner.connect(provider, CID)).rejects.toThrow(/coin 60/);
  });
});
