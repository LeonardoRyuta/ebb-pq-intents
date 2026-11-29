/**
 * Build-time deployment data (see the `virtual:ebb-deployments` plugin in vite.config.ts), validated here.
 * Both files may be missing; then the app relies on the relay's `/config` or falls back to the mock.
 */
import { attack as rawAttack, deployment as rawDeployment } from "virtual:ebb-deployments";
import type { Address, Hex } from "./types";

const isAddr = (v: unknown): v is string => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
const isHash = (v: unknown): v is string => typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v);
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const lower = (v: string) => v.toLowerCase() as Address;

export interface DeploymentAddresses {
  settlement: Address;
  amm?: Address;
  tokens: { qUSD: Address; qETH: Address };
}

/** Same spellings the SDK's node-side `parseDeployments` accepts (it can't be imported in the browser). */
export function parseDeployment(json: unknown): DeploymentAddresses | null {
  const j = obj(json);
  const contracts = obj(j.contracts);
  const get = (...keys: string[]): Address | undefined => {
    for (const k of keys) {
      for (const src of [j, contracts]) {
        const v = src[k];
        if (isAddr(v)) return lower(v);
        const nested = obj(v).address;
        if (isAddr(nested)) return lower(nested);
      }
    }
    return undefined;
  };
  const tokens = obj(j.tokens);
  const tok = (sym: string): Address | undefined => {
    const v = tokens[sym];
    if (isAddr(v)) return lower(v);
    const nested = obj(v).address;
    if (isAddr(nested)) return lower(nested);
    return get(sym, `${sym}Token`);
  };
  const settlement = get("settlement", "EbbSettlement", "Settlement");
  const qUSD = tok("qUSD");
  const qETH = tok("qETH");
  if (!settlement || !qUSD || !qETH) return null;
  const amm = get("amm", "MiniAMM", "AMM");
  return { settlement, tokens: { qUSD, qETH }, ...(amm ? { amm } : {}) };
}

export interface RecordedScenario {
  id: string;
  title: string;
  action: string;
  expected: string;
  result: "REFUSED" | "SUCCEEDED";
  error: string | null;
  txHash: Hex | null;
  mode: "tx" | "eth_call";
  explorer: string | null;
  why: string;
}

export interface RecordedAttackRun {
  network: string;
  settlement: Address | null;
  attacker: Address | null;
  victim: Address | null;
  /** ISO time the run finished, for display only */
  ranAt: string | null;
  scenarios: RecordedScenario[];
  honestFill: { txHash: Hex | null; gasUsed: number | null } | null;
  summary: { refused: number; total: number; tokensMoved: string };
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

/** Validate `deployments/attack-latest.json`. Returns null if it is missing or unusable. */
export function parseAttackRun(json: unknown): RecordedAttackRun | null {
  const j = obj(json);
  if (!Array.isArray(j.scenarios) || j.scenarios.length === 0) return null;
  const scenarios: RecordedScenario[] = [];
  for (const raw of j.scenarios) {
    const s = obj(raw);
    const id = str(s.id);
    if (!id) return null;
    const result = s.result === "SUCCEEDED" ? "SUCCEEDED" : s.result === "REFUSED" ? "REFUSED" : null;
    if (!result) return null;
    scenarios.push({
      id,
      title: str(s.title, id),
      action: str(s.action),
      expected: str(s.expected),
      result,
      error: typeof s.error === "string" && s.error ? s.error : null,
      txHash: isHash(s.txHash) ? (s.txHash.toLowerCase() as Hex) : null,
      mode: s.mode === "tx" ? "tx" : "eth_call",
      explorer: typeof s.explorer === "string" && s.explorer.startsWith("https://") ? s.explorer : null,
      why: str(s.why),
    });
  }
  const hf = obj(j.honestFill);
  const sum = obj(j.summary);
  const tokensMoved = sum.tokensMoved;
  return {
    network: str(j.network, "unknown network"),
    settlement: isAddr(j.settlement) ? lower(j.settlement) : null,
    attacker: isAddr(j.attacker) ? lower(j.attacker) : null,
    victim: isAddr(j.victim) ? lower(j.victim) : null,
    ranAt: typeof j.ranAt === "string" && !Number.isNaN(Date.parse(j.ranAt)) ? j.ranAt : null,
    scenarios,
    honestFill:
      Object.keys(hf).length > 0
        ? {
            txHash: isHash(hf.txHash) ? (hf.txHash.toLowerCase() as Hex) : null,
            gasUsed: typeof hf.gasUsed === "number" ? hf.gasUsed : typeof hf.gasUsed === "string" ? Number(hf.gasUsed) : null,
          }
        : null,
    summary: {
      refused: typeof sum.refused === "number" ? sum.refused : scenarios.filter((s) => s.result === "REFUSED").length,
      total: typeof sum.total === "number" ? sum.total : scenarios.length,
      tokensMoved: typeof tokensMoved === "string" || typeof tokensMoved === "number" ? String(tokensMoved) : "0",
    },
  };
}

export const BUILD_DEPLOYMENT = parseDeployment(rawDeployment);
export const RECORDED_ATTACK = parseAttackRun(rawAttack);
