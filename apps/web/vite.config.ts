import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const DEPLOYMENTS = here("../../deployments/");
const SDK_ENTRY = here("../../packages/ebb-sdk/src/index.ts");

/**
 * `virtual:ebb-deployments` exports the raw JSON of `deployments/9800.json` and `deployments/attack-latest.json`
 * at build time, or `null` for a file that doesn't exist yet. The app parses and validates them itself.
 */
function ebbDeployments(): Plugin {
  const id = "virtual:ebb-deployments";
  const resolved = "\0" + id;
  const files = { deployment: "9800.json", attack: "attack-latest.json" } as const;
  const read = (name: string): unknown => {
    const p = DEPLOYMENTS + name;
    if (!existsSync(p)) return null;
    try {
      return JSON.parse(readFileSync(p, "utf8"));
    } catch {
      return null;
    }
  };
  return {
    name: "ebb-deployments",
    resolveId: (source) => (source === id ? resolved : undefined),
    load(source) {
      if (source !== resolved) return undefined;
      // Watch only files that exist: in dev, a watched path is treated as an import and must resolve.
      for (const f of Object.values(files)) if (existsSync(DEPLOYMENTS + f)) this.addWatchFile(DEPLOYMENTS + f);
      return `export const deployment = ${JSON.stringify(read(files.deployment))};\nexport const attack = ${JSON.stringify(read(files.attack))};\n`;
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), ebbDeployments()],
  resolve: {
    // Use the SDK's TypeScript source (browser-safe entry only; `@ebb/sdk/node` is never aliased).
    alias: [{ find: /^@ebb\/sdk$/, replacement: SDK_ENTRY }],
  },
  server: {
    port: 5173,
    proxy: {
      // Relay API (SPEC §5). `/relay/orders` -> `http://localhost:8787/orders`.
      "/relay": {
        target: process.env.EBB_RELAY_PROXY ?? "http://localhost:8787",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/relay/, ""),
      },
    },
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2500,
  },
});
