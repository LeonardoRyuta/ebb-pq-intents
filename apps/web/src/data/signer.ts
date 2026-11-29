/**
 * The active ML-DSA-87 signer for maker actions (relay mode only; the mock signs nothing).
 *
 * - **QoreX** (`QorexPqcSigner`): the wallet's own registered key, via `window.qorex.native.signArbitrary`.
 *   The page never sees a secret.
 * - **Demo signer (local test key)**: a throwaway TESTNET key loaded from a JSON file the user picks, for
 *   recording the demo before the QoreX probe is done. Safety rules:
 *   - memory only: never written to storage, never logged, wiped (`destroy()`) on "Forget" and on page unload;
 *   - testnet only: refused unless the deployment is chain 9800 / qorechain-diana;
 *   - checked before use: it must sign a probe that verifies against the key `pqcKeyStatus` reports on chain for
 *     the file's address, so a wrong or foreign key is rejected up front;
 *   - file only (no paste box), so it never passes through the clipboard;
 *   - it is never the user's wallet key: QoreX keys are derived inside the wallet and cannot be exported here.
 */
import {
  type Address,
  dataToText,
  LocalPqcSigner,
  ML_DSA_87_SECRET_KEY_LENGTH,
  type PqcSigner,
  QorexPqcSigner,
  type QorexNativeProvider,
  readKeyStatus,
  supportsSignArbitrary,
  verifyMessageData,
} from "@ebb/sdk";
import { useSyncExternalStore } from "react";
import type { PublicClient } from "viem";
import type { SignerInfo } from "./types";

export const TESTNET_COSMOS_CHAIN_ID = "qorechain-diana";
export const TESTNET_CHAIN_ID = 9800;

interface SignerState {
  signer: PqcSigner | null;
  info: SignerInfo | null;
}

let state: SignerState = { signer: null, info: null };
const subs = new Set<() => void>();
const set = (s: SignerState) => {
  state = s;
  for (const f of subs) f();
};

export function currentSigner(): PqcSigner | null {
  return state.signer;
}

export function useSignerInfo(): SignerInfo | null {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state.info,
  );
}

export function qorexNative(): QorexNativeProvider | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { qorex?: { native?: QorexNativeProvider } }).qorex?.native;
}

/** True when the installed QoreX can sign arbitrary data with ML-DSA-87 (0.4.0+). */
export function qorexCanSign(): boolean {
  return supportsSignArbitrary(qorexNative());
}

export function forgetSigner(): void {
  const s = state.signer;
  if (s instanceof LocalPqcSigner) s.destroy();
  set({ signer: null, info: null });
}

if (typeof window !== "undefined") window.addEventListener("pagehide", forgetSigner);

export async function connectQorexSigner(cosmosChainId: string): Promise<SignerInfo> {
  const provider = qorexNative();
  if (!provider || !supportsSignArbitrary(provider)) {
    throw new Error("QoreX 0.4.0 or newer is needed to sign with ML-DSA-87. Update QoreX and reload.");
  }
  const signer = await QorexPqcSigner.connect(provider, cosmosChainId);
  forgetSigner();
  const info: SignerInfo = { kind: "qorex", address: signer.address, label: "QoreX (ML-DSA-87)" };
  set({ signer, info });
  return info;
}

const hexBytes = (v: unknown, field: string): Uint8Array => {
  if (typeof v !== "string" || !/^(0x)?[0-9a-fA-F]+$/.test(v) || v.replace(/^0x/, "").length % 2) {
    throw new Error(`${field}: expected hex`);
  }
  const h = v.replace(/^0x/, "");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
};

/**
 * Expected file (exported by the CLI for a throwaway testnet account):
 * `{ "address": "0x…", "secretKey": "0x<4896-byte ML-DSA-87 secret key>", "cosmosChainId": "qorechain-diana" }`.
 * `mlDsa87SecretKey` is accepted as an alias of `secretKey`; extra fields are ignored.
 */
export async function loadDemoSigner(
  fileText: string,
  ctx: { cosmosChainId: string; chainId: number; publicClient: Pick<PublicClient, "call"> },
): Promise<SignerInfo> {
  if (ctx.chainId !== TESTNET_CHAIN_ID || ctx.cosmosChainId !== TESTNET_COSMOS_CHAIN_ID) {
    throw new Error("The demo signer works on QoreChain testnet (9800 / qorechain-diana) only.");
  }
  if (fileText.length > 64 * 1024) throw new Error("That file is too large to be a demo key file.");
  let json: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(fileText);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
    json = parsed as Record<string, unknown>;
  } catch {
    throw new Error("That file isn't a demo key file (expected a JSON object from `ebb account export-demo-key`).");
  }
  const nested = (typeof json.pqc === "object" && json.pqc !== null ? json.pqc : {}) as Record<string, unknown>;
  if (typeof json.cosmosChainId === "string" && json.cosmosChainId !== TESTNET_COSMOS_CHAIN_ID) {
    throw new Error(`The key file is for ${json.cosmosChainId}, not ${TESTNET_COSMOS_CHAIN_ID}.`);
  }
  const rawAddress = json.address ?? json.evm;
  if (typeof rawAddress !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(rawAddress)) {
    throw new Error("The file has no valid 0x address field.");
  }
  const address = rawAddress.toLowerCase() as Address;
  const rawKey = json.secretKey ?? json.mlDsa87SecretKey ?? json.pqcSecretKey ?? nested.secretKey;
  if (rawKey === undefined) throw new Error("The file has no secretKey field.");
  const secretKey = hexBytes(rawKey, "secretKey");
  if (secretKey.length !== ML_DSA_87_SECRET_KEY_LENGTH) {
    secretKey.fill(0);
    throw new Error(`secretKey must be ${ML_DSA_87_SECRET_KEY_LENGTH} bytes (ML-DSA-87)`);
  }
  const signer = new LocalPqcSigner({ address, secretKey, cosmosChainId: ctx.cosmosChainId });
  secretKey.fill(0);
  try {
    const status = await readKeyStatus(ctx.publicClient, address).catch((e: unknown) => {
      const why = e instanceof Error ? (e as Error & { shortMessage?: string }).shortMessage ?? e.message : String(e);
      throw new Error(`Couldn't read the registered key for ${address}: ${why.split("\n")[0]}`);
    });
    if (!status.usable) throw new Error(`${address} has no proven ML-DSA-87 key on chain, so its orders would be refused.`);
    const probe = new TextEncoder().encode(`Ebb demo signer check\naddress:${address}`);
    const sig = await signer.signMessageData(probe);
    if (!verifyMessageData(status.publicKey, ctx.cosmosChainId, probe, sig)) {
      throw new Error(`This key is not the one registered on chain for ${address}.`);
    }
  } catch (e) {
    signer.destroy();
    throw e;
  }
  forgetSigner();
  const info: SignerInfo = { kind: "demo", address, label: "Demo signer (local test key)" };
  set({ signer, info });
  return info;
}

/** For error messages and logs: never includes key material. */
export const describeData = (data: Uint8Array) => dataToText(data);
