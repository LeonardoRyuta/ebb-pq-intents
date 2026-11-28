// SPDX-License-Identifier: MIT
// TEST-ONLY. Usage: node ffi/verify.mjs <publicKeyHex> <messageHex> <signatureHex>
// Mirrors the pqcVerify precompile: pure ML-DSA-87, empty context, exact-length inputs.
// Malformed or wrong-length input yields false (never an error), like the precompile.
// stdout: 0x || abi.encode(bool valid)
import { ml_dsa87, fromHex, toHex, encodeBool, PUBLIC_KEY_LENGTH, SIGNATURE_LENGTH } from "./lib.mjs";

let valid = false;
try {
  const publicKey = fromHex(process.argv[2], "publicKey");
  const message = fromHex(process.argv[3] ?? "0x", "message");
  const signature = fromHex(process.argv[4], "signature");
  if (publicKey.length === PUBLIC_KEY_LENGTH && signature.length === SIGNATURE_LENGTH) {
    // noble 0.7.x argument order: verify(signature, message, publicKey).
    valid = ml_dsa87.verify(signature, message, publicKey);
  }
} catch {
  valid = false;
}
process.stdout.write(toHex(encodeBool(valid)));
