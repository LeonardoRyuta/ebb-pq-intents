import { bytesToHex, keccak256, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import {
  cancelData,
  dataToText,
  EbbEncodingError,
  epochData,
  type MessageDomain,
  orderData,
  ordersDigest,
  signedBytes,
  withdrawData,
} from "../src/index.js";

const domain: MessageDomain = { chainId: 9800, settlement: "0xEBB0000000000000000000000000000000000001" };
const MAKER = "0x1000000000000000000000000000000000000ABC";
const H1 = `0x${"ab".repeat(32)}` as const;
const H2 = `0x${"CD".repeat(32)}` as const;

const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe("message DATA (SPEC §2), byte-exact", () => {
  it("ORDER", () => {
    expect(text(orderData(domain, H1))).toBe(
      "Ebb order v1\nchain:9800\nsettlement:0xebb0000000000000000000000000000000000001\norder:0xabababababababababababababababababababababababababababababababab",
    );
  });

  it("CANCEL", () => {
    const d = keccak256(`0x${"ab".repeat(32)}${"cd".repeat(32)}`);
    expect(text(cancelData(domain, MAKER, [H1, H2]))).toBe(
      `Ebb cancel v1\nchain:9800\nsettlement:0xebb0000000000000000000000000000000000001\nmaker:0x1000000000000000000000000000000000000abc\norders:${d}`,
    );
  });

  it("CANCEL digest: empty list and single hash", () => {
    expect(ordersDigest([])).toBe("0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
    expect(ordersDigest([H1])).toBe(keccak256(H1));
    expect(ordersDigest([H2])).toBe(ordersDigest([H2.toLowerCase() as `0x${string}`]));
  });

  it("EPOCH", () => {
    expect(text(epochData(domain, MAKER, 0))).toBe(
      "Ebb epoch v1\nchain:9800\nsettlement:0xebb0000000000000000000000000000000000001\nmaker:0x1000000000000000000000000000000000000abc\nepoch:0",
    );
    expect(text(epochData(domain, MAKER, 4294967295))).toMatch(/\nepoch:4294967295$/);
    expect(() => epochData(domain, MAKER, 4294967296)).toThrow(EbbEncodingError);
  });

  it("WITHDRAW", () => {
    expect(
      text(
        withdrawData(domain, {
          maker: MAKER,
          token: "0x3000000000000000000000000000000000000003",
          amount: 1234000000n,
          to: "0x5000000000000000000000000000000000000005",
          nonce: 0n,
          deadline: 1800000600n,
        }),
      ),
    ).toBe(
      "Ebb withdraw v1\nchain:9800\nsettlement:0xebb0000000000000000000000000000000000001\nmaker:0x1000000000000000000000000000000000000abc\ntoken:0x3000000000000000000000000000000000000003\namount:1234000000\nto:0x5000000000000000000000000000000000000005\nnonce:0\ndeadline:1800000600",
    );
  });

  it("uses decimal without leading zeros and bigint chain ids", () => {
    expect(text(orderData({ chainId: 9801n, settlement: domain.settlement }, H1))).toContain(
      "\nchain:9801\n",
    );
    const max = (1n << 256n) - 1n;
    const w = text(
      withdrawData(domain, { maker: MAKER, token: MAKER, amount: max, to: MAKER, nonce: max, deadline: max }),
    );
    expect(w).toContain(`amount:${max.toString()}`);
    expect(() =>
      withdrawData(domain, {
        maker: MAKER,
        token: MAKER,
        amount: max + 1n,
        to: MAKER,
        nonce: 0n,
        deadline: 0n,
      }),
    ).toThrow(EbbEncodingError);
    expect(() =>
      withdrawData(domain, { maker: MAKER, token: MAKER, amount: -1n, to: MAKER, nonce: 0n, deadline: 0n }),
    ).toThrow(EbbEncodingError);
  });

  it("has no trailing newline and is pure ASCII", () => {
    for (const d of [orderData(domain, H1), cancelData(domain, MAKER, [H1]), epochData(domain, MAKER, 1)]) {
      expect(d[d.length - 1]).not.toBe(0x0a);
      expect([...d].every((b) => b === 0x0a || (b >= 0x20 && b <= 0x7e))).toBe(true);
      expect(dataToText(d)).toBe(text(d));
    }
  });

  it("rejects malformed addresses and hashes", () => {
    expect(() => orderData(domain, "0x1234")).toThrow(EbbEncodingError);
    expect(() => orderData({ ...domain, settlement: "0x12" }, H1)).toThrow(EbbEncodingError);
    expect(() => cancelData(domain, "0xzz00000000000000000000000000000000000001", [H1])).toThrow(
      EbbEncodingError,
    );
  });
});

describe("signedBytes", () => {
  it("is prefix || data, exactly", () => {
    const data = orderData(domain, H1);
    const signed = signedBytes("qorechain-diana", data);
    expect(bytesToHex(signed)).toBe(
      stringToHex(
        "qorechain-msg-v1|qorechain-diana|Ebb order v1\nchain:9800\nsettlement:0xebb0000000000000000000000000000000000001\norder:0xabababababababababababababababababababababababababababababababab",
      ),
    );
    expect(bytesToHex(signedBytes("qorechain-diana", new Uint8Array([0x41])))).toBe(
      "0x716f7265636861696e2d6d73672d76317c716f7265636861696e2d6469616e617c41",
    );
  });

  it("refuses bad chain ids, empty data and reserved domains", () => {
    expect(() => signedBytes("bad chain", new Uint8Array([1]))).toThrow(EbbEncodingError);
    expect(() => signedBytes("bad|chain", new Uint8Array([1]))).toThrow(EbbEncodingError);
    expect(() => signedBytes("qorechain-diana", new Uint8Array())).toThrow(EbbEncodingError);
    for (const d of ["qorechain-pqc-hybrid-v2xyz", "qorechain-msg-v1|x", "qorechain-siwq-v1|"]) {
      expect(() => signedBytes("qorechain-diana", new TextEncoder().encode(d))).toThrow(/reserved domain/);
    }
  });
});
