// SPDX-License-Identifier: MIT
/**
 * `0x` ⇄ `qor1…` conversion. For an eth-native (coin-60) QoreChain account both forms are the same 20 bytes
 * (bech32 HRP `qor`). Browser-safe.
 */
import { bech32 } from "@scure/base";
import { bytesToHex, hexToBytes } from "viem";
import { type Address, canonicalAddress, EbbEncodingError } from "./types.js";

export const QOR_BECH32_PREFIX = "qor";

/** `0x…` → `qor1…`. */
export function evmToQor(address: Address, prefix = QOR_BECH32_PREFIX): string {
  const bytes = hexToBytes(canonicalAddress(address));
  return bech32.encode(prefix, bech32.toWords(bytes));
}

/** `qor1…` → lowercase `0x…`. Throws unless it is a valid bech32 string of 20 bytes with the given prefix. */
export function qorToEvm(qor: string, prefix = QOR_BECH32_PREFIX): Address {
  let decoded: { prefix: string; words: number[] };
  try {
    decoded = bech32.decode(qor as `${string}1${string}`);
  } catch {
    throw new EbbEncodingError("not a valid bech32 address");
  }
  if (decoded.prefix !== prefix) throw new EbbEncodingError(`expected the ${prefix} prefix`);
  const bytes = bech32.fromWords(decoded.words);
  if (bytes.length !== 20) throw new EbbEncodingError("bech32 address is not 20 bytes");
  return bytesToHex(bytes) as Address;
}
