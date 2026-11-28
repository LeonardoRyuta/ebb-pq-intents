// SPDX-License-Identifier: MIT
/**
 * Cross-language test vectors (`contracts/test/fixtures/sdk-vectors.json`, written by
 * `pnpm --filter @ebb/sdk gen-vectors`). The Solidity tests assert that `EbbMessages`/`EbbSettlement` views
 * produce byte-identical hashes and messages, and `FixturePqcVerify` accepts exactly these (pk, msg, sig)
 * triples.
 *
 * The ML-DSA-87 key here is a PUBLIC TEST KEY derived from a fixed label. It protects nothing.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, keccak256 } from "viem";
import {
  cancelData,
  dataToText,
  epochData,
  type MessageDomain,
  orderData,
  ordersDigest,
  signedBytes,
  type WithdrawParams,
  withdrawData,
} from "./messages.js";
import { buyOwed, decayedBuyAmount, encodeOrder, hashOrder, ORDER_TYPEHASH } from "./order.js";
import { LocalPqcSigner, mlDsaKeygen } from "./signer.js";
import {
  type Address,
  type Hex,
  MAX_UINT32,
  MAX_UINT40,
  MAX_UINT128,
  MAX_UINT256,
  type Order,
  type OrderJSON,
  orderToJSON,
  ZERO_ADDRESS,
} from "./types.js";

export const VECTOR_COSMOS_CHAIN_ID = "qorechain-diana";
export const VECTOR_DOMAIN: MessageDomain = {
  chainId: 9800,
  /** Synthetic settlement address; deploy (or etch) the contract here in the vector test. */
  settlement: "0xebb0000000000000000000000000000000000001",
};

const TEST_KEY_LABEL = "ebb-sdk/test-vectors/v1: PUBLIC TEST KEY, NOT A SECRET";

/** The deterministic public test keypair the vectors are signed with. */
export function vectorTestKeypair(): { publicKey: Uint8Array; secretKey: Uint8Array } {
  return mlDsaKeygen(sha256(new TextEncoder().encode(TEST_KEY_LABEL)));
}

const MAKER: Address = "0x1000000000000000000000000000000000000001";
const QETH: Address = "0x2000000000000000000000000000000000000002";
const QUSD: Address = "0x3000000000000000000000000000000000000003";
const SOLVER: Address = "0x4000000000000000000000000000000000000004";
const RECIPIENT: Address = "0x5000000000000000000000000000000000000005";
const T0 = 1_800_000_000;
const E18 = 10n ** 18n;
const E6 = 10n ** 6n;

/** The order cases (edge cases per the W2 brief). */
export function vectorOrders(): { name: string; order: Order }[] {
  const base: Order = {
    maker: MAKER,
    sellToken: QETH,
    buyToken: QUSD,
    recipient: ZERO_ADDRESS,
    sellAmount: E18,
    startBuyAmount: 3200n * E6,
    endBuyAmount: 2900n * E6,
    startTime: T0,
    endTime: T0 + 120,
    deadline: T0 + 420,
    exclusiveFiller: ZERO_ADDRESS,
    exclusivityEnd: 0,
    epoch: 0,
    partiallyFillable: false,
    salt: 1n,
  };
  return [
    { name: "basic-zero-recipient", order: base },
    { name: "explicit-recipient", order: { ...base, recipient: RECIPIENT, salt: 2n } },
    {
      name: "max-values",
      order: {
        ...base,
        sellAmount: MAX_UINT128,
        startBuyAmount: MAX_UINT128,
        endBuyAmount: MAX_UINT128 - 1n,
        startTime: MAX_UINT40 - 2,
        endTime: MAX_UINT40 - 1,
        deadline: MAX_UINT40,
        exclusivityEnd: MAX_UINT40,
        exclusiveFiller: "0xffffffffffffffffffffffffffffffffffffffff",
        epoch: MAX_UINT32,
        partiallyFillable: true,
        salt: MAX_UINT256,
      },
    },
    { name: "start-equals-end", order: { ...base, endTime: T0, deadline: T0, salt: 4n } },
    {
      name: "exclusive-filler",
      order: { ...base, exclusiveFiller: SOLVER, exclusivityEnd: T0 + 30, salt: 5n },
    },
    { name: "partially-fillable", order: { ...base, partiallyFillable: true, salt: 6n } },
    {
      name: "rounding-small-amounts",
      order: {
        ...base,
        sellAmount: 3n,
        startBuyAmount: 10n,
        endBuyAmount: 7n,
        endTime: T0 + 7,
        deadline: T0 + 7,
        salt: 7n,
      },
    },
    {
      name: "epoch-and-zero-times",
      order: {
        ...base,
        startTime: 0,
        endTime: 60,
        deadline: 61,
        epoch: 7,
        partiallyFillable: true,
        salt: 0n,
      },
    },
  ];
}

function decayTimes(o: Order): number[] {
  const mid = Math.floor((o.startTime + o.endTime) / 2);
  const ts = [
    o.startTime - 1,
    o.startTime,
    o.startTime + 1,
    mid,
    o.endTime - 1,
    o.endTime,
    o.endTime + 1,
    o.deadline,
  ];
  return [...new Set(ts.filter((t) => t >= 0 && t <= MAX_UINT40))].sort((a, b) => a - b);
}

export interface OrderVector {
  name: string;
  order: OrderJSON;
  /** `abi.encode(order)`: decode with `abi.decode(data, (Order))`. */
  orderEncoded: Hex;
  orderHash: Hex;
  /** DATA as text. */
  orderData: string;
  /** SIGNED bytes (prefix ‖ DATA): what `orderMessage(order)` must return. */
  orderMessage: Hex;
  signature: Hex;
  decay: { t: number; buyAmount: string }[];
  buyOwed: { t: number; sellFill: string; buyOwed: string }[];
}

export interface CancelVector {
  maker: Address;
  orderHashes: Hex[];
  ordersDigest: Hex;
  data: string;
  message: Hex;
  signature: Hex;
}

export interface EpochVector {
  maker: Address;
  newEpoch: number;
  data: string;
  message: Hex;
  signature: Hex;
}

export interface WithdrawVector {
  maker: Address;
  token: Address;
  amount: string;
  to: Address;
  nonce: string;
  deadline: string;
  data: string;
  message: Hex;
  signature: Hex;
}

export interface SdkVectors {
  version: 1;
  note: string;
  cosmosChainId: string;
  chainId: number;
  settlement: Address;
  orderTypehash: Hex;
  pqc: { publicKey: Hex; keyHash: Hex };
  orders: OrderVector[];
  cancels: CancelVector[];
  epochs: EpochVector[];
  withdraws: WithdrawVector[];
}

/** Build every vector (deterministic: fixed inputs, deterministic ML-DSA signing). */
export async function buildSdkVectors(): Promise<SdkVectors> {
  const kp = vectorTestKeypair();
  const cid = VECTOR_COSMOS_CHAIN_ID;
  const domain = VECTOR_DOMAIN;
  const signer = new LocalPqcSigner({
    address: MAKER,
    secretKey: kp.secretKey,
    publicKey: kp.publicKey,
    cosmosChainId: cid,
  });
  const msg = (data: Uint8Array): Hex => bytesToHex(signedBytes(cid, data));

  const orders: OrderVector[] = [];
  for (const { name, order } of vectorOrders()) {
    const orderHash = hashOrder(order);
    const data = orderData(domain, orderHash);
    const times = decayTimes(order);
    const mid = Math.floor((order.startTime + order.endTime) / 2);
    const fills = [...new Set([1n, order.sellAmount / 3n, order.sellAmount].filter((f) => f > 0n))];
    orders.push({
      name,
      order: orderToJSON(order),
      orderEncoded: encodeOrder(order),
      orderHash,
      orderData: dataToText(data),
      orderMessage: msg(data),
      signature: await signer.signMessageData(data),
      decay: times.map((t) => ({ t, buyAmount: decayedBuyAmount(order, t).toString() })),
      buyOwed: fills.map((f) => ({
        t: mid,
        sellFill: f.toString(),
        buyOwed: buyOwed(order, f, mid).toString(),
      })),
    });
  }

  const allHashes = orders.map((o) => o.orderHash);
  const cancelCases: Hex[][] = [[allHashes[0] as Hex], allHashes.slice(0, 3), []];
  const cancels: CancelVector[] = [];
  for (const hashes of cancelCases) {
    const data = cancelData(domain, MAKER, hashes);
    cancels.push({
      maker: MAKER,
      orderHashes: hashes,
      ordersDigest: ordersDigest(hashes),
      data: dataToText(data),
      message: msg(data),
      signature: await signer.signMessageData(data),
    });
  }

  const epochs: EpochVector[] = [];
  for (const newEpoch of [1, 42, MAX_UINT32]) {
    const data = epochData(domain, MAKER, newEpoch);
    epochs.push({
      maker: MAKER,
      newEpoch,
      data: dataToText(data),
      message: msg(data),
      signature: await signer.signMessageData(data),
    });
  }

  const withdrawCases: WithdrawParams[] = [
    { maker: MAKER, token: QUSD, amount: 1234n * E6, to: MAKER, nonce: 0n, deadline: BigInt(T0 + 600) },
    { maker: MAKER, token: QETH, amount: 1n, to: RECIPIENT, nonce: 9n, deadline: 0n },
    {
      maker: MAKER,
      token: QETH,
      amount: MAX_UINT256,
      to: RECIPIENT,
      nonce: MAX_UINT256,
      deadline: MAX_UINT256,
    },
  ];
  const withdraws: WithdrawVector[] = [];
  for (const w of withdrawCases) {
    const data = withdrawData(domain, w);
    withdraws.push({
      maker: w.maker,
      token: w.token,
      amount: w.amount.toString(),
      to: w.to,
      nonce: w.nonce.toString(),
      deadline: w.deadline.toString(),
      data: dataToText(data),
      message: msg(data),
      signature: await signer.signMessageData(data),
    });
  }

  return {
    version: 1,
    note: "Generated by `pnpm --filter @ebb/sdk gen-vectors`. Do not edit. The ML-DSA-87 key is a public test key.",
    cosmosChainId: cid,
    chainId: Number(domain.chainId),
    settlement: domain.settlement,
    orderTypehash: ORDER_TYPEHASH,
    pqc: { publicKey: bytesToHex(kp.publicKey), keyHash: keccak256(kp.publicKey) },
    orders,
    cancels,
    epochs,
    withdraws,
  };
}

/** Stable serialisation of the vectors file. */
export function serializeVectors(v: SdkVectors): string {
  return `${JSON.stringify(v, null, 2)}\n`;
}
