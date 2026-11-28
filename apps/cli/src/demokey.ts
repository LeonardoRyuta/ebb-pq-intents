// SPDX-License-Identifier: MIT
/**
 * `ebb account export-demo-key`: the key file the web app's "Demo signer (local test key)" loads
 * (`apps/web/src/data/signer.ts` `loadDemoSigner`):
 * `{ "address": "0x…", "secretKey": "0x<4896-byte ML-DSA-87 secret key>", "cosmosChainId": "qorechain-diana" }`.
 */
import { chmodSync, writeFileSync } from "node:fs";
import {
  type Address,
  type EbbNetwork,
  type KeyStatus,
  ML_DSA_87_SECRET_KEY_LENGTH,
  QORE_TESTNET,
} from "@ebb/sdk";
import { bytesToHex, keccak256 } from "viem";

export const DEMO_KEY_WARNING =
  "WARNING: this file holds a raw ML-DSA-87 SECRET KEY. Throwaway TESTNET key only; never use it for a real " +
  "wallet, never commit it, delete it after the demo.";

export interface DemoKeyInput {
  address: Address;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
  network: EbbNetwork;
  /** `eth_chainId` as reported by the RPC actually in use. */
  rpcChainId: number;
  /** `readKeyStatus(address)` on that RPC. */
  status: KeyStatus;
}

/** Validate everything and return the file body. Throws (without key material in the message) on any mismatch. */
export function demoKeyFileBody(i: DemoKeyInput): string {
  if (
    i.network.chainId !== QORE_TESTNET.chainId ||
    i.network.cosmosChainId !== QORE_TESTNET.cosmosChainId ||
    i.rpcChainId !== QORE_TESTNET.chainId
  ) {
    throw new Error(
      `refusing: demo keys are exported for QoreChain testnet only (9800 / ${QORE_TESTNET.cosmosChainId}); ` +
        `this RPC reports chain ${i.rpcChainId}`,
    );
  }
  if (i.secretKey.length !== ML_DSA_87_SECRET_KEY_LENGTH)
    throw new Error("unexpected ML-DSA-87 secret key length");
  if (!i.status.usable || !i.status.keyHash) {
    throw new Error(
      `refusing: ${i.address} has no proven ML-DSA-87 key on chain (run: ebb register <name>); the web app would reject it`,
    );
  }
  const localHash = keccak256(i.publicKey);
  if (localHash !== i.status.keyHash) {
    throw new Error(
      `refusing: the key in this account file (keyHash ${localHash}) is not the one registered on chain for ` +
        `${i.address} (keyHash ${i.status.keyHash})`,
    );
  }
  const body = {
    address: i.address,
    secretKey: bytesToHex(i.secretKey),
    cosmosChainId: i.network.cosmosChainId,
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

/** Write the file with mode 600; refuses to overwrite unless `force`. */
export function writeDemoKeyFile(path: string, body: string, force = false): void {
  writeFileSync(path, body, { mode: 0o600, flag: force ? "w" : "wx" });
  // `mode` applies only on creation (and through the umask): enforce it for an overwritten file too.
  if (process.platform !== "win32") chmodSync(path, 0o600);
}
