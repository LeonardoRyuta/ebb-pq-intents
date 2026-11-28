import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
const FORBIDDEN = [
  /^node:/,
  /^(fs|path|os|crypto|child_process|util|stream|buffer)$/,
  /^@qorechain\/sdk/,
  /^@cosmjs\//,
];

/** Collect every module reachable from an entry through relative imports, plus the bare specifiers used. */
function graph(entry: string): { files: Set<string>; bare: Set<string> } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(
      /(?:import|export)\s[^"']*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
    )) {
      const spec = m[1] ?? m[2];
      if (!spec) continue;
      if (spec.startsWith(".")) visit(join(dirname(file), spec.replace(/\.js$/, ".ts")));
      else bare.add(spec);
    }
    if (/\b(Buffer|process|require)\s*[.(]/.test(src.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ""))) {
      bare.add(`<global use in ${file}>`);
    }
  };
  visit(entry);
  return { files, bare };
}

describe("browser safety", () => {
  for (const entry of ["index.ts", "fixtures.ts"]) {
    it(`${entry} reaches no Node built-ins, no @qorechain/sdk, no cosmjs`, () => {
      const { files, bare } = graph(join(SRC, entry));
      expect(files.size).toBeGreaterThan(1);
      for (const f of files) expect(f).not.toMatch(/[\\/]node[\\/]/);
      for (const spec of bare) for (const re of FORBIDDEN) expect(spec, spec).not.toMatch(re);
      for (const spec of bare) expect(spec).not.toMatch(/^<global use/);
    });
  }
});
