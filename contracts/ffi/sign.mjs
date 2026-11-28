// SPDX-License-Identifier: MIT
// TEST-ONLY. Usage: node ffi/sign.mjs <secretKeyHex> <messageHex>
// Pure ML-DSA-87 (FIPS 204 sec. 5.2) with an EMPTY context, deterministic variant (rnd = 0^32),
// which matches the default of @qorechain/sdk pqcSign. The chain accepts hedged signatures too.
// stdout: 0x || abi.encode(bytes signature)
import { ml_dsa87, fromHex, toHex, encodeBytesTuple, fail, SECRET_KEY_LENGTH, SIGNATURE_LENGTH } from "./lib.mjs";

const secretKey = fromHex(process.argv[2], "secretKey");
const message = fromHex(process.argv[3] ?? "0x", "message");
if (secretKey.length !== SECRET_KEY_LENGTH) fail(`secretKey must be ${SECRET_KEY_LENGTH} bytes`);

// noble 0.7.x argument order: sign(message, secretKey, opts).
const signature = ml_dsa87.sign(message, secretKey, { extraEntropy: false });
if (signature.length !== SIGNATURE_LENGTH) fail(`unexpected signature length ${signature.length}`);
process.stdout.write(toHex(encodeBytesTuple(signature)));
