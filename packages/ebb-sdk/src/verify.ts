// SPDX-License-Identifier: MIT
/**
 * Off-chain ML-DSA-87 verification of Ebb signatures, mirroring what the settlement contract does with the
 * `pqcVerify` precompile. Verify against the key REGISTERED ON CHAIN for the maker (`readKeyStatus`), never a
 * key supplied by the client. Never throws on malformed input: returns false.
 */
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { hexToBytes, isHex } from "viem";
import {
  cancelData,
  epochData,
  type MessageDomain,
  orderData,
  signedBytes,
  type WithdrawParams,
  withdrawData,
} from "./messages.js";
import { hashOrder } from "./order.js";
import { ML_DSA_87_PUBLIC_KEY_LENGTH, ML_DSA_87_SIGNATURE_LENGTH } from "./signer.js";
import type { Address, Hex, Order } from "./types.js";

const toBytes = (v: Uint8Array | Hex): Uint8Array | undefined => {
  if (v instanceof Uint8Array) return v;
  if (typeof v !== "string" || !isHex(v, { strict: true })) return undefined;
  return hexToBytes(v);
};

/** Verify a signature over `signedBytes(cosmosChainId, data)` (exact lengths, empty FIPS 204 context). */
export function verifyMessageData(
  publicKey: Uint8Array | Hex,
  cosmosChainId: string,
  data: Uint8Array,
  signature: Uint8Array | Hex,
): boolean {
  try {
    const pk = toBytes(publicKey);
    const sig = toBytes(signature);
    if (!pk || !sig) return false;
    if (pk.length !== ML_DSA_87_PUBLIC_KEY_LENGTH || sig.length !== ML_DSA_87_SIGNATURE_LENGTH) return false;
    return ml_dsa87.verify(sig, signedBytes(cosmosChainId, data), pk);
  } catch {
    return false;
  }
}

export interface VerifyContext {
  publicKey: Uint8Array | Hex;
  cosmosChainId: string;
  domain: MessageDomain;
}

/** Verify an ORDER signature. */
export function verifyOrderSignature(ctx: VerifyContext, order: Order, signature: Uint8Array | Hex): boolean {
  try {
    return verifyMessageData(
      ctx.publicKey,
      ctx.cosmosChainId,
      orderData(ctx.domain, hashOrder(order)),
      signature,
    );
  } catch {
    return false;
  }
}

/** Verify a CANCEL signature. */
export function verifyCancelSignature(
  ctx: VerifyContext,
  maker: Address,
  orderHashes: readonly Hex[],
  signature: Uint8Array | Hex,
): boolean {
  try {
    return verifyMessageData(
      ctx.publicKey,
      ctx.cosmosChainId,
      cancelData(ctx.domain, maker, orderHashes),
      signature,
    );
  } catch {
    return false;
  }
}

/** Verify an EPOCH signature. */
export function verifyEpochSignature(
  ctx: VerifyContext,
  maker: Address,
  newEpoch: number,
  signature: Uint8Array | Hex,
): boolean {
  try {
    return verifyMessageData(
      ctx.publicKey,
      ctx.cosmosChainId,
      epochData(ctx.domain, maker, newEpoch),
      signature,
    );
  } catch {
    return false;
  }
}

/** Verify a WITHDRAW signature. */
export function verifyWithdrawSignature(
  ctx: VerifyContext,
  params: WithdrawParams,
  signature: Uint8Array | Hex,
): boolean {
  try {
    return verifyMessageData(ctx.publicKey, ctx.cosmosChainId, withdrawData(ctx.domain, params), signature);
  } catch {
    return false;
  }
}
