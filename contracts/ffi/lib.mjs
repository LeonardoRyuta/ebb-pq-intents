// SPDX-License-Identifier: MIT
// Shared helpers for the vm.ffi scripts. TEST-ONLY tooling: never point these at a real key.
//
// Every script prints a single 0x-prefixed hex string on stdout. Foundry's vm.ffi decodes a
// 0x-prefixed stdout as raw bytes, which the Solidity side then abi.decode()s.
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";

export { ml_dsa87 };

export const PUBLIC_KEY_LENGTH = 2592;
export const SECRET_KEY_LENGTH = 4896;
export const SIGNATURE_LENGTH = 4627;
export const SEED_LENGTH = 32;

/** Parses a 0x-prefixed (or bare) hex string into bytes. Throws on malformed input. */
export function fromHex(value, label) {
  if (typeof value !== "string") throw new Error(`missing ${label}`);
  const hex = value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : value;
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error(`${label} is not valid hex`);
  return Uint8Array.from(Buffer.from(hex, "hex"));
}

export function toHex(bytes) {
  return "0x" + Buffer.from(bytes).toString("hex");
}

/** ABI-encodes a tuple of dynamic `bytes` values, i.e. abi.encode(bytes, bytes, ...). */
export function encodeBytesTuple(...values) {
  const head = [];
  const tail = [];
  let offset = 32 * values.length;
  for (const v of values) {
    head.push(word(BigInt(offset)));
    const padded = Math.ceil(v.length / 32) * 32;
    const body = new Uint8Array(32 + padded);
    body.set(word(BigInt(v.length)), 0);
    body.set(v, 32);
    tail.push(body);
    offset += body.length;
  }
  return concat([...head, ...tail]);
}

/** ABI-encodes a single bool, i.e. abi.encode(bool). */
export function encodeBool(value) {
  return word(value ? 1n : 0n);
}

function word(n) {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0 && n > 0n; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

function concat(parts) {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function fail(message) {
  process.stderr.write(`ffi error: ${message}\n`);
  process.exit(1);
}
