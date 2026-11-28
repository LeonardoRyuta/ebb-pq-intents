// SPDX-License-Identifier: MIT
// TEST-ONLY. Usage: node ffi/keygen.mjs <seedHex32>
// Deterministic ML-DSA-87 (FIPS 204) keypair from a 32-byte seed.
// stdout: 0x || abi.encode(bytes publicKey, bytes secretKey)
import { ml_dsa87, fromHex, toHex, encodeBytesTuple, fail, SEED_LENGTH } from "./lib.mjs";

const seed = fromHex(process.argv[2], "seed");
if (seed.length !== SEED_LENGTH) fail(`seed must be ${SEED_LENGTH} bytes, got ${seed.length}`);

const { publicKey, secretKey } = ml_dsa87.keygen(seed);
process.stdout.write(toHex(encodeBytesTuple(publicKey, secretKey)));
