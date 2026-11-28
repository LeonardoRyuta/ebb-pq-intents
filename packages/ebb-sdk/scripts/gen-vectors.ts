// SPDX-License-Identifier: MIT
/** Write contracts/test/fixtures/sdk-vectors.json. Usage: pnpm --filter @ebb/sdk gen-vectors [--check] */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSdkVectors, serializeVectors } from "../src/fixtures.js";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "../../../contracts/test/fixtures/sdk-vectors.json");
const text = serializeVectors(await buildSdkVectors());

if (process.argv.includes("--check")) {
  const current = existsSync(out) ? readFileSync(out, "utf8") : "";
  if (current !== text) {
    console.error(`${out} is stale: run pnpm --filter @ebb/sdk gen-vectors`);
    process.exit(1);
  }
  console.log("sdk-vectors.json is up to date");
} else {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  console.log(`wrote ${out} (${text.length} bytes)`);
}
