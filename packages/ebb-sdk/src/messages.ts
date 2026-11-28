// SPDX-License-Identifier: MIT
/**
 * The signed-message format (docs/SPEC.md §2). THIS IS THE ONLY PLACE IT LIVES in TypeScript; its Solidity
 * twin is `contracts/src/lib/EbbMessages.sol`, and `contracts/test/fixtures/sdk-vectors.json` pins both.
 *
 *   SIGNED = UTF8("qorechain-msg-v1|" + COSMOS_CHAIN_ID + "|") || DATA
 *
 * DATA is ASCII, lines joined with "\n", no trailing newline; addresses and hashes are lowercase `0x` hex;
 * integers are base-10 without leading zeros.
 *
 * ⚠ The wallet encoding is pending the QoreX `signArbitrary` probe (SPEC §2). A change touches this file,
 * EbbMessages.sol and the vectors only.
 */
import { concatHex, keccak256 } from "viem";
import {
  type Address,
  canonicalAddress,
  canonicalHash,
  checkSmallUint,
  checkUint,
  EbbEncodingError,
  type Hex,
  MAX_UINT32,
  MAX_UINT256,
} from "./types.js";

/** qoresign message-signing-v1 domain. */
export const MESSAGE_DOMAIN_PREFIX = "qorechain-msg-v1|";

/** ML-DSA domains reserved by QoreChain; our DATA must never start with one (qoresign RESERVED_PQ_DOMAINS). */
export const RESERVED_PQ_DOMAINS = [
  "qorechain-pqc-hybrid-v2",
  "qorechain-pqc-pop-v1|",
  "qorechain:pqc:recovery:v1",
  "qorechain-svm-auth-v2",
  "qorechain-siwq-v1|",
  "qorechain-msg-v1|",
] as const;

/** Where a message is valid: the EVM chain id (`block.chainid`) and the settlement contract. */
export interface MessageDomain {
  chainId: number | bigint;
  settlement: Address;
}

/** Fields of a WITHDRAW message. */
export interface WithdrawParams {
  maker: Address;
  token: Address;
  amount: bigint;
  to: Address;
  nonce: bigint;
  deadline: bigint;
}

const COSMOS_CHAIN_ID_RE = /^[A-Za-z0-9._-]+$/;
const encoder = new TextEncoder();

function ascii(text: string): Uint8Array {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 0x7e || (c < 0x20 && c !== 0x0a))
      throw new EbbEncodingError("message DATA must be printable ASCII");
  }
  return encoder.encode(text);
}

/** Decode DATA (ASCII) back to text, e.g. to show it to the user or pass it to a wallet as a string. */
export function dataToText(data: Uint8Array): string {
  let s = "";
  for (const b of data) {
    if (b > 0x7e || (b < 0x20 && b !== 0x0a))
      throw new EbbEncodingError("message DATA must be printable ASCII");
    s += String.fromCharCode(b);
  }
  return s;
}

function uintText(value: bigint | number, max: bigint, field: string): string {
  const v = typeof value === "number" ? BigInt(checkSmallUint(value, Number.MAX_SAFE_INTEGER, field)) : value;
  return checkUint(v, max, field).toString(10);
}

function header(kind: string, domain: MessageDomain): string[] {
  return [
    `Ebb ${kind} v1`,
    `chain:${uintText(domain.chainId, MAX_UINT256, "chainId")}`,
    `settlement:${canonicalAddress(domain.settlement, "settlement")}`,
  ];
}

const join = (lines: string[]): Uint8Array => ascii(lines.join("\n"));

/** ORDER DATA: `Ebb order v1\nchain:<CHAIN>\nsettlement:<SETTLEMENT>\norder:<orderHash>`. */
export function orderData(domain: MessageDomain, orderHash: Hex): Uint8Array {
  return join([...header("order", domain), `order:${canonicalHash(orderHash, "orderHash")}`]);
}

/** `keccak256(abi.encodePacked(bytes32[] orderHashes))`: the plain concatenation of the hashes. */
export function ordersDigest(orderHashes: readonly Hex[]): Hex {
  const hashes = orderHashes.map((h, i) => canonicalHash(h, `orderHashes[${i}]`));
  return keccak256(hashes.length === 0 ? "0x" : concatHex(hashes));
}

/** CANCEL DATA: `…\nmaker:<maker>\norders:<keccak256(abi.encodePacked(bytes32[]))>`. */
export function cancelData(domain: MessageDomain, maker: Address, orderHashes: readonly Hex[]): Uint8Array {
  return join([
    ...header("cancel", domain),
    `maker:${canonicalAddress(maker, "maker")}`,
    `orders:${ordersDigest(orderHashes)}`,
  ]);
}

/** EPOCH DATA: `…\nmaker:<maker>\nepoch:<newEpoch>`. */
export function epochData(domain: MessageDomain, maker: Address, newEpoch: number): Uint8Array {
  return join([
    ...header("epoch", domain),
    `maker:${canonicalAddress(maker, "maker")}`,
    `epoch:${checkSmallUint(newEpoch, MAX_UINT32, "newEpoch").toString(10)}`,
  ]);
}

/** WITHDRAW DATA: `…\nmaker:\ntoken:\namount:\nto:\nnonce:\ndeadline:`. */
export function withdrawData(domain: MessageDomain, p: WithdrawParams): Uint8Array {
  return join([
    ...header("withdraw", domain),
    `maker:${canonicalAddress(p.maker, "maker")}`,
    `token:${canonicalAddress(p.token, "token")}`,
    `amount:${uintText(p.amount, MAX_UINT256, "amount")}`,
    `to:${canonicalAddress(p.to, "to")}`,
    `nonce:${uintText(p.nonce, MAX_UINT256, "nonce")}`,
    `deadline:${uintText(p.deadline, MAX_UINT256, "deadline")}`,
  ]);
}

/** Validate a Cosmos chain id the way qoresign does (letters, digits, `.`, `_`, `-`). */
export function checkCosmosChainId(cosmosChainId: string): string {
  if (!COSMOS_CHAIN_ID_RE.test(cosmosChainId)) throw new EbbEncodingError("invalid Cosmos chain id");
  return cosmosChainId;
}

/**
 * The exact bytes ML-DSA-87 signs: `UTF8("qorechain-msg-v1|" + cosmosChainId + "|") || data`. Refuses DATA
 * that starts with a reserved QoreChain domain.
 */
export function signedBytes(cosmosChainId: string, data: Uint8Array): Uint8Array {
  checkCosmosChainId(cosmosChainId);
  if (data.length === 0) throw new EbbEncodingError("message DATA is empty");
  const head = dataHead(data);
  for (const d of RESERVED_PQ_DOMAINS) {
    if (head.startsWith(d)) throw new EbbEncodingError(`message DATA starts with reserved domain ${d}`);
  }
  const prefix = encoder.encode(`${MESSAGE_DOMAIN_PREFIX}${cosmosChainId}|`);
  const out = new Uint8Array(prefix.length + data.length);
  out.set(prefix, 0);
  out.set(data, prefix.length);
  return out;
}

function dataHead(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < Math.min(32, data.length); i++) s += String.fromCharCode(data[i] as number);
  return s;
}
