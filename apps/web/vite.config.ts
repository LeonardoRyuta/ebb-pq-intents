import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      // Relay API (SPEC §5). `/relay/orders` -> `http://localhost:8787/orders`.
      "/relay": {
        target: "http://localhost:8787",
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
