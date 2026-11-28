import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const sdk = (p: string) => fileURLToPath(new URL(`../../packages/ebb-sdk/src/${p}`, import.meta.url));

export default defineConfig({
  resolve: {
    // Test against the SDK sources so `pnpm test` does not depend on a prior build.
    alias: [
      { find: /^@ebb\/sdk\/node$/, replacement: sdk("node/index.ts") },
      { find: /^@ebb\/sdk\/fixtures$/, replacement: sdk("fixtures.ts") },
      { find: /^@ebb\/sdk$/, replacement: sdk("index.ts") },
    ],
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
  },
});
