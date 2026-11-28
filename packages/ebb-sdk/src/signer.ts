// SPDX-License-Identifier: MIT
/**
 * ML-DSA-87 signers for Ebb messages. Both produce the raw 4627-byte FIPS 204 signature (pure ML-DSA, empty
 * context) over `signedBytes(cosmosChainId, data)`, which is what the settlement contract verifies with the
 * `pqcVerify` precompile against the maker's registered key.
 *
 * Browser-safe: uses `@noble/post-quantum` directly, never the full `@qorechain/sdk`.
 */
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { base64 } from "@scure/base";
import { bytesToHex, hexToBytes, isHex } from "viem";
import { qorToEvm } from "./address.js";
import { checkCosmosChainId, dataToText, signedBytes } from "./messages.js";
import { type Address, canonicalAddress, type Hex } from "./types.js";

export const ML_DSA_87_PUBLIC_KEY_LENGTH = 2592;
export const ML_DSA_87_SECRET_KEY_LENGTH = 4896;
export const ML_DSA_87_SIGNATURE_LENGTH = 4627;
export const ML_DSA_87_SEED_LENGTH = 32;
/** `algorithmId` of ML-DSA-87 in QoreChain's PQC registry. */
export const ALGORITHM_ML_DSA_87 = 1;

/** Something that can produce an Ebb ML-DSA-87 signature for `address`. */
export interface PqcSigner {
  /** The EVM address whose registered PQC key signs (lowercase). */
  readonly address: Address;
  /**
   * Sign message DATA (from `orderData`/`cancelData`/`epochData`/`withdrawData`). The signer adds the
   * `qorechain-msg-v1|<chain>|` prefix itself. Resolves to the 4627-byte signature as `0x` hex.
   */
  signMessageData(data: Uint8Array): Promise<Hex>;
}

/** An ML-DSA-87 key pair (raw FIPS 204 encodings). */
export interface MlDsaKeypair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

/** Deterministic key generation from a 32-byte FIPS 204 seed ξ. Same output as `@qorechain/pqc` keygen. */
export function mlDsaKeygen(seed: Uint8Array): MlDsaKeypair {
  if (seed.length !== ML_DSA_87_SEED_LENGTH) throw new RangeError("ML-DSA-87 seed must be 32 bytes");
  const { publicKey, secretKey } = ml_dsa87.keygen(seed);
  return { publicKey, secretKey };
}

export interface LocalPqcSignerOptions {
  address: Address;
  /** The raw 4896-byte ML-DSA-87 secret key. It is copied; the caller may wipe its buffer. */
  secretKey: Uint8Array;
  /** The public key, if known (exposed for convenience; not needed to sign). */
  publicKey?: Uint8Array;
  /** e.g. `"qorechain-diana"`. */
  cosmosChainId: string;
  /** Randomised (hedged) signing. Default false: deterministic, byte-identical to `@qorechain/sdk` pqcSign. */
  hedged?: boolean;
}

/** Signs with a raw ML-DSA-87 secret key held in memory (CLI, bots, tests). */
export class LocalPqcSigner implements PqcSigner {
  readonly address: Address;
  readonly cosmosChainId: string;
  readonly publicKey: Uint8Array | undefined;
  readonly #secretKey: Uint8Array;
  readonly #hedged: boolean;
  #destroyed = false;

  constructor(opts: LocalPqcSignerOptions) {
    if (opts.secretKey.length !== ML_DSA_87_SECRET_KEY_LENGTH) {
      throw new RangeError(`ML-DSA-87 secret key must be ${ML_DSA_87_SECRET_KEY_LENGTH} bytes`);
    }
    if (opts.publicKey !== undefined && opts.publicKey.length !== ML_DSA_87_PUBLIC_KEY_LENGTH) {
      throw new RangeError(`ML-DSA-87 public key must be ${ML_DSA_87_PUBLIC_KEY_LENGTH} bytes`);
    }
    this.address = canonicalAddress(opts.address);
    this.cosmosChainId = checkCosmosChainId(opts.cosmosChainId);
    this.publicKey = opts.publicKey ? Uint8Array.from(opts.publicKey) : undefined;
    this.#secretKey = Uint8Array.from(opts.secretKey);
    this.#hedged = opts.hedged ?? false;
  }

  async signMessageData(data: Uint8Array): Promise<Hex> {
    if (this.#destroyed) throw new Error("LocalPqcSigner was destroyed");
    const msg = signedBytes(this.cosmosChainId, data);
    const sig = this.#hedged
      ? ml_dsa87.sign(msg, this.#secretKey)
      : ml_dsa87.sign(msg, this.#secretKey, { extraEntropy: false });
    return bytesToHex(sig);
  }

  /** Overwrite the in-memory secret key. The signer is unusable afterwards. */
  destroy(): void {
    this.#secretKey.fill(0);
    this.#destroyed = true;
  }

  /** Never serialise key material. */
  toJSON(): { address: Address; cosmosChainId: string } {
    return { address: this.address, cosmosChainId: this.cosmosChainId };
  }
}

/** The subset of `window.qorex.native` this SDK uses (QoreX ≥ 0.4.0). */
export interface QorexNativeProvider {
  capabilities?: readonly string[];
  enable?(chainId: string): Promise<unknown>;
  getKey?(chainId: string): Promise<{ bech32Address: string; algo?: string }>;
  signArbitrary(chainId: string, signer: string, data: string | Uint8Array): Promise<unknown>;
}

/** Whether a QoreX native provider can sign arbitrary data with an ML-DSA-87 half. */
export function supportsSignArbitrary(provider: Partial<QorexNativeProvider> | undefined | null): boolean {
  if (!provider) return false;
  if (Array.isArray(provider.capabilities)) return provider.capabilities.includes("signArbitrary");
  // App 1.2.0 has the method but declares no capabilities.
  return typeof provider.signArbitrary === "function";
}

/** The QoreX answer did not have the shape we expect (see {@link parseQorexSignArbitrary}). */
export class QorexSignatureFormatError extends Error {
  override readonly name = "QorexSignatureFormatError";
}

/**
 * Extract the raw ML-DSA-87 signature from a QoreX `signArbitrary` result.
 *
 * Expected shape (qoresign message-signing-v1, docs/research/R4-R7-wallet-audit.md):
 * ```json
 * { "signatureType": "ml-dsa-87-hybrid",
 *   "classical": { "keyType": <secp256k1 or eth_secp256k1>, "publicKey": "<b64>", "signature": "<b64>" },
 *   "pq": { "algorithmId": 1, "signature": "<b64, 4627 bytes>" },
 *   "pub_key": { … }, "signature": "<b64 ADR-36>" }   // Keplr-compatible extras, ignored
 * ```
 *
 * TODO(qorex-probe): PROVISIONAL. The real QoreX output has not been captured yet (R4 "by hand" step 3).
 * Confirm against a probe: (1) the result is an object, not a JSON string; (2) `pq.signature` is base64 (not
 * hex); (3) the PQ half signs `"qorechain-msg-v1|<chain>|" || UTF8(data)` when `data` is a string. Until then
 * this accepts an object or JSON string, base64 or `0x` hex, and checks length and algorithm strictly. Keep all
 * wallet-format knowledge in this one function.
 */
export function parseQorexSignArbitrary(result: unknown): Hex {
  let value: unknown = result;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new QorexSignatureFormatError("signArbitrary returned a string that is not JSON");
    }
  }
  if (typeof value !== "object" || value === null) {
    throw new QorexSignatureFormatError("signArbitrary returned no object");
  }
  const v = value as Record<string, unknown>;
  if (v.signatureType !== undefined && v.signatureType !== "ml-dsa-87-hybrid") {
    throw new QorexSignatureFormatError(
      `signature type ${String(v.signatureType)} carries no ML-DSA-87 half`,
    );
  }
  const pq = v.pq;
  if (typeof pq !== "object" || pq === null) {
    throw new QorexSignatureFormatError("signArbitrary result has no pq part (QoreX older than 0.4.0?)");
  }
  const p = pq as Record<string, unknown>;
  if (p.algorithmId !== undefined && p.algorithmId !== ALGORITHM_ML_DSA_87) {
    throw new QorexSignatureFormatError(`unsupported PQ algorithm ${String(p.algorithmId)}`);
  }
  if (typeof p.signature !== "string" || p.signature.length === 0) {
    throw new QorexSignatureFormatError("pq.signature is missing");
  }
  let sig: Uint8Array;
  if (p.signature.startsWith("0x")) {
    if (!isHex(p.signature)) throw new QorexSignatureFormatError("pq.signature is not valid hex");
    sig = hexToBytes(p.signature);
  } else {
    try {
      sig = base64.decode(p.signature);
    } catch {
      throw new QorexSignatureFormatError("pq.signature is not valid base64");
    }
  }
  if (sig.length !== ML_DSA_87_SIGNATURE_LENGTH) {
    throw new QorexSignatureFormatError(
      `pq.signature is ${sig.length} bytes, expected ${ML_DSA_87_SIGNATURE_LENGTH}`,
    );
  }
  return bytesToHex(sig);
}

export interface QorexPqcSignerOptions {
  provider: QorexNativeProvider;
  cosmosChainId: string;
  /** The coin-60 account's `qor1…` address (from `getKey`). */
  bech32Address: string;
}

/**
 * Signs through the QoreX wallet: `window.qorex.native.signArbitrary(chainId, qor1, data)`. The key never
 * leaves the wallet and the user sees the full ASCII message. DATA is passed as a string (it is pure ASCII,
 * so its UTF-8 bytes are DATA exactly).
 */
export class QorexPqcSigner implements PqcSigner {
  readonly address: Address;
  readonly bech32Address: string;
  readonly cosmosChainId: string;
  readonly #provider: QorexNativeProvider;

  constructor(opts: QorexPqcSignerOptions) {
    this.cosmosChainId = checkCosmosChainId(opts.cosmosChainId);
    this.bech32Address = opts.bech32Address;
    this.address = qorToEvm(opts.bech32Address);
    this.#provider = opts.provider;
  }

  /** `enable` + `getKey`, then build a signer. Throws if QoreX cannot sign arbitrary data. */
  static async connect(provider: QorexNativeProvider, cosmosChainId: string): Promise<QorexPqcSigner> {
    if (!supportsSignArbitrary(provider)) {
      throw new Error("QoreX cannot sign messages with ML-DSA-87 here: update QoreX to 0.4.0 or later");
    }
    if (!provider.enable || !provider.getKey) throw new Error("QoreX provider lacks enable/getKey");
    await provider.enable(cosmosChainId);
    const key = await provider.getKey(cosmosChainId);
    if (key.algo !== undefined && key.algo !== "ethsecp256k1") {
      throw new Error("the selected QoreX account is not an Ethereum (coin 60) account");
    }
    return new QorexPqcSigner({ provider, cosmosChainId, bech32Address: key.bech32Address });
  }

  async signMessageData(data: Uint8Array): Promise<Hex> {
    const result = await this.#provider.signArbitrary(
      this.cosmosChainId,
      this.bech32Address,
      dataToText(data),
    );
    return parseQorexSignArbitrary(result);
  }
}
