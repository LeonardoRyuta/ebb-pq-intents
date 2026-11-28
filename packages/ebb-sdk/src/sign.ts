// SPDX-License-Identifier: MIT
/**
 * Convenience: build the DATA for an action and sign it with any {@link PqcSigner}. Each helper returns the
 * payload a relay endpoint or the settlement contract takes.
 */
import {
  cancelData,
  epochData,
  type MessageDomain,
  orderData,
  type WithdrawParams,
  withdrawData,
} from "./messages.js";
import { hashOrder, validateOrder } from "./order.js";
import type { PqcSigner } from "./signer.js";
import {
  type Address,
  canonicalAddress,
  canonicalHash,
  type Hex,
  type Order,
  orderToJSON,
  type SignedOrderJSON,
} from "./types.js";

function requireMaker(signer: PqcSigner, maker: Address): void {
  if (canonicalAddress(maker, "maker") !== signer.address) {
    throw new Error(`signer ${signer.address} is not the maker ${maker.toLowerCase()}`);
  }
}

export interface SignedOrder {
  order: Order;
  orderHash: Hex;
  signature: Hex;
}

/** Validate, hash and sign an order. */
export async function signOrder(
  signer: PqcSigner,
  domain: MessageDomain,
  order: Order,
): Promise<SignedOrder> {
  validateOrder(order);
  requireMaker(signer, order.maker);
  const orderHash = hashOrder(order);
  const signature = await signer.signMessageData(orderData(domain, orderHash));
  return { order, orderHash, signature };
}

/** The `POST /orders` body (SPEC §5). */
export function signedOrderToJSON(s: SignedOrder): SignedOrderJSON {
  return { order: orderToJSON(s.order), signature: s.signature };
}

/** `POST /relay/cancel` body and the `cancel(maker, orderHashes, sig)` arguments. */
export interface CancelPayload {
  maker: Address;
  orderHashes: Hex[];
  signature: Hex;
}

export async function signCancel(
  signer: PqcSigner,
  domain: MessageDomain,
  maker: Address,
  orderHashes: readonly Hex[],
): Promise<CancelPayload> {
  requireMaker(signer, maker);
  if (orderHashes.length === 0) throw new Error("nothing to cancel");
  const hashes = orderHashes.map((h, i) => canonicalHash(h, `orderHashes[${i}]`));
  const signature = await signer.signMessageData(cancelData(domain, maker, hashes));
  return { maker: canonicalAddress(maker), orderHashes: hashes, signature };
}

/** `POST /relay/epoch` body and the `bumpEpoch(maker, newEpoch, sig)` arguments. */
export interface EpochPayload {
  maker: Address;
  newEpoch: number;
  signature: Hex;
}

export async function signEpoch(
  signer: PqcSigner,
  domain: MessageDomain,
  maker: Address,
  newEpoch: number,
): Promise<EpochPayload> {
  requireMaker(signer, maker);
  const signature = await signer.signMessageData(epochData(domain, maker, newEpoch));
  return { maker: canonicalAddress(maker), newEpoch, signature };
}

/** The `withdraw(...)` arguments plus the signature. */
export interface WithdrawPayload extends WithdrawParams {
  signature: Hex;
}

/** JSON form of {@link WithdrawPayload} (`POST /relay/withdraw`): uint256 values as decimal strings. */
export interface WithdrawPayloadJSON {
  maker: Address;
  token: Address;
  amount: string;
  to: Address;
  nonce: string;
  deadline: string;
  signature: Hex;
}

export async function signWithdraw(
  signer: PqcSigner,
  domain: MessageDomain,
  params: WithdrawParams,
): Promise<WithdrawPayload> {
  requireMaker(signer, params.maker);
  const signature = await signer.signMessageData(withdrawData(domain, params));
  return {
    maker: canonicalAddress(params.maker),
    token: canonicalAddress(params.token),
    amount: params.amount,
    to: canonicalAddress(params.to),
    nonce: params.nonce,
    deadline: params.deadline,
    signature,
  };
}

export function withdrawPayloadToJSON(p: WithdrawPayload): WithdrawPayloadJSON {
  return {
    maker: p.maker,
    token: p.token,
    amount: p.amount.toString(),
    to: p.to,
    nonce: p.nonce.toString(),
    deadline: p.deadline.toString(),
    signature: p.signature,
  };
}
