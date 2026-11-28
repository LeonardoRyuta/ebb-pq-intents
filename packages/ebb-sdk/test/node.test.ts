import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { verifyMessageData } from "../src/index.js";
import {
  accountPath,
  generateAccount,
  InsecureKeyFileError,
  loadAccount,
  parseDeployments,
  parseEnvFile,
} from "../src/node/index.js";

const dir = mkdtempSync(join(tmpdir(), "ebb-sdk-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("account files", () => {
  it("parses env files", () => {
    expect(parseEnvFile("# c\n\nA=1\nB = 'two words'\r\nC=\"x\"\nbad line\n")).toEqual({
      A: "1",
      B: "two words",
      C: "x",
    });
  });

  it("rejects path-escaping names", () => {
    for (const n of ["../x", "a/b", "", ".hidden", "a".repeat(33)])
      expect(() => accountPath(n, dir)).toThrow();
  });

  it("generates, refuses to overwrite, loads, and never exposes secrets", async () => {
    const g = await generateAccount("alice", dir);
    expect(g.evm).toMatch(/^0x[0-9a-f]{40}$/);
    expect(g.cosmos).toMatch(/^qor1/);
    expect(JSON.stringify(g)).not.toMatch(/EBB_|QRC1-/);
    await expect(generateAccount("alice", dir)).rejects.toThrow(/already exists/);

    const file = readFileSync(g.path, "utf8");
    const env = parseEnvFile(file);
    expect(env.EBB_MNEMONIC?.split(" ")).toHaveLength(24);
    expect(env.EBB_RECOVERY_CODE).toMatch(/^QRC1-/);

    const acc = await loadAccount("alice", dir);
    expect(acc.evm).toBe(g.evm);
    expect(acc.cosmos).toBe(g.cosmos);
    for (const s of [JSON.stringify(acc), String(acc), inspect(acc), inspect({ nested: acc })]) {
      expect(s).not.toContain(env.EBB_MNEMONIC?.split(" ")[0] ?? "x");
      expect(s).not.toContain(acc.evmPrivateKey.slice(2, 20));
      expect(s).not.toMatch(/QRC1-/);
    }

    // The PQC signer signs with the account's ML-DSA key.
    const data = new TextEncoder().encode("Ebb epoch v1\nx");
    const sig = await acc.pqcSigner().signMessageData(data);
    expect(verifyMessageData(acc.pqcPublicKey, "qorechain-diana", data, sig)).toBe(true);
  });

  it("without a recovery code, uses the canonical mnemonic key", async () => {
    const g = await generateAccount("bob", dir);
    const env = parseEnvFile(readFileSync(g.path, "utf8"));
    writeFileSync(join(dir, "bob2.env"), `EBB_MNEMONIC=${env.EBB_MNEMONIC}\n`, { mode: 0o600 });
    const withCode = await loadAccount("bob", dir);
    const canonical = await loadAccount("bob2", dir);
    expect(canonical.evm).toBe(withCode.evm); // same secp256k1 key
    expect(Buffer.from(canonical.pqcPublicKey).equals(Buffer.from(withCode.pqcPublicKey))).toBe(false);
  });

  it.skipIf(process.platform === "win32")("refuses group/world-readable key files", async () => {
    const g = await generateAccount("carol", dir);
    chmodSync(g.path, 0o644);
    await expect(loadAccount("carol", dir)).rejects.toThrow(InsecureKeyFileError);
  });

  it("reports a missing account helpfully", async () => {
    await expect(loadAccount("nobody", dir)).rejects.toThrow(/ebb account new nobody/);
  });
});

describe("deployments", () => {
  it("accepts the likely shapes", () => {
    const a = parseDeployments(
      {
        settlement: "0xEBB0000000000000000000000000000000000001",
        tokens: {
          qUSD: "0x3000000000000000000000000000000000000003",
          qETH: { address: "0x2000000000000000000000000000000000000002" },
        },
        amm: "0x6000000000000000000000000000000000000006",
      },
      9800,
      "x",
    );
    expect(a.settlement).toBe("0xebb0000000000000000000000000000000000001");
    expect(a.tokens.qETH).toBe("0x2000000000000000000000000000000000000002");
    expect(a.amm).toBe("0x6000000000000000000000000000000000000006");
    const b = parseDeployments(
      {
        contracts: {
          EbbSettlement: "0xebb0000000000000000000000000000000000001",
          qUSD: "0x3000000000000000000000000000000000000003",
        },
      },
      9800,
      "y",
    );
    expect(b.settlement).toBe("0xebb0000000000000000000000000000000000001");
    expect(b.tokens.qUSD).toBe("0x3000000000000000000000000000000000000003");
    expect(parseDeployments({}, 9800, "z").tokens).toEqual({});
    expect(parseDeployments({}, 9800, "z").deployBlock).toBeUndefined();
    expect(parseDeployments({ block: 10937094 }, 9800, "z").deployBlock).toBe(10937094n);
    expect(parseDeployments({ deployBlock: "0x10" }, 9800, "z").deployBlock).toBe(16n);
    expect(parseDeployments({ deployBlock: -1 }, 9800, "z").deployBlock).toBeUndefined();
  });
});
