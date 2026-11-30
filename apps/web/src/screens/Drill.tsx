import { ArrowUpRight, ChevronDown, Play, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Skeleton, Spinner } from "../components/ui";
import { ebb } from "../data/client";
import { RECORDED_ATTACK } from "../data/deployments";
import { setSimulatedOnScreen, useEbb } from "../data/store";
import type { AttackPlan, AttackResult, AttackScenarioInfo } from "../data/types";
import { EXPLORER_TX, shortHex } from "../lib/format";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? Math.min(ms, 40) : ms));

/** Honest labels for how a result was produced. */
function modeLabel(r: AttackResult): string {
  if (r.kind === "simulation") return "eth_call";
  if (!r.hash) return "refused at admission";
  return r.outcome === "succeeded" ? "mined" : "mined+reverted";
}

const MODE_TIP: Record<string, string> = {
  eth_call: "Simulated with eth_call. No tx.",
  "refused at admission": "The chain refused it before inclusion. No tx, no fee.",
  "mined+reverted": "Mined on testnet, reverted by the contract.",
  mined: "Mined on testnet.",
};

/** The first sentence of a note. */
const firstSentence = (s: string) => s.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? s;
const shortError = (e: string) => {
  // Native-tx refusals carry the whole CometBFT log; show just the codes.
  const codes = [...e.matchAll(/code (\d+) \(codespace: (\w+)\)/g)].map((m) => m[1]);
  if (codes.length) return `code ${[...new Set(codes)].join(" / ")} · refused at admission`;
  const s = e.replace(/0x[0-9a-fA-F]{40}/g, (m) => shortHex(m, 6, 4));
  return s.length > 44 ? `${s.slice(0, 42)}…` : s;
};
const utc = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
};

export function DrillScreen() {
  const ready = useEbb((s) => s.status === "ready");
  const [plan, setPlan] = useState<AttackPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [all, setAll] = useState<Record<string, AttackResult>>({});
  const [shown, setShown] = useState<number>(Infinity);
  const [replaying, setReplaying] = useState(false);
  const stop = useRef(false);
  const rowRefs = useRef<(HTMLLIElement | null)[]>([]);

  // Load the plan, then every result at once (the recorded run is a replay: nothing is sent).
  useEffect(() => {
    if (!ready) return;
    let live = true;
    ebb
      .attackPlan()
      .then(async (p) => {
        if (!live) return;
        setPlan(p);
        const rs = await Promise.all(p.scenarios.map((s) => ebb.runAttack(s.id).catch(() => null)));
        if (!live) return;
        const m: Record<string, AttackResult> = {};
        p.scenarios.forEach((s, i) => {
          const r = rs[i];
          if (r) m[s.id] = r;
        });
        setAll(m);
      })
      .catch((e: unknown) => live && setPlanError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [ready]);

  // In live mode without a recorded run the drill is simulated: the header says "Mock data" too.
  useEffect(() => {
    setSimulatedOnScreen(plan?.source === "mock");
    return () => setSimulatedOnScreen(false);
  }, [plan]);

  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );

  const scenarios = plan?.scenarios ?? [];
  const loaded = scenarios.length > 0 && scenarios.every((s) => all[s.id]);
  const visible = (i: number) => loaded && i < shown;
  const attacks = scenarios.map((s, i) => ({ s, i })).filter(({ s }) => !s.honest);
  const total = attacks.length;
  const revealed = attacks.flatMap(({ s, i }) => {
    const r = all[s.id];
    return visible(i) && r ? [r] : [];
  });
  const refused = revealed.filter((r) => r.outcome === "refused").length;
  const leaked = revealed.filter((r) => r.outcome === "succeeded").length;
  const moved = revealed.reduce((a, r) => a + r.tokensMoved, 0n);
  const recorded = plan?.source === "recorded";

  const replay = async () => {
    stop.current = false;
    setReplaying(true);
    setShown(0);
    await wait(500);
    for (let i = 0; i < scenarios.length; i++) {
      if (stop.current) break;
      setShown(i + 1);
      rowRefs.current[i]?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
      await wait(scenarios[i]?.honest ? 700 : 420);
    }
    setShown(Infinity);
    setReplaying(false);
  };

  const meta = recorded
    ? `Testnet drill · ${RECORDED_ATTACK?.ranAt ? utc(RECORDED_ATTACK.ranAt) : plan?.network} · not a real incident`
    : plan
      ? "Simulated drill · mock data · not a real incident"
      : "…";

  return (
    <div className="mx-auto w-full max-w-[960px] pt-8 2xl:pt-14">
      <section className="flex flex-wrap items-end justify-between gap-6" aria-live="polite">
        <div className="flex flex-wrap items-end gap-x-7 gap-y-3" data-explain="tally">
          <p className={`big text-[96px] sm:text-[128px] ${leaked ? "text-bad" : "text-lime"}`} aria-label={`${refused} of ${total || 16} refused`}>
            {loaded ? refused : "–"}
            <span className="text-lime/45">/{total || 16}</span>
          </p>
          <div className="pb-3">
            <p className="text-[34px] font-extrabold leading-none tracking-[-0.04em]">refused</p>
            <p className={`mt-2 text-[20px] font-bold tracking-[-0.02em] ${leaked ? "text-bad" : "text-mut"}`}>{loaded ? moved.toString() : "–"} tokens moved</p>
          </div>
        </div>
        <button type="button" className="btn mb-3 h-12 rounded-[14px] px-5 text-[16px]" data-explain="replay" onClick={replaying ? () => (stop.current = true) : replay} disabled={!loaded}>
          {replaying ? <Square className="size-4" fill="currentColor" /> : <Play className="size-4" fill="currentColor" />}
          {replaying ? "Stop" : "Replay"}
        </button>
      </section>
      <p className="mono mt-3 text-[13px] text-dim">{meta}</p>

      {planError && <p className="mono mt-6 rounded-xl bg-bad-bg px-3 py-2 text-[12px] text-bad">{planError}</p>}

      <ol className="mt-8 space-y-1.5">
        {!plan && !planError
          ? Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-14" />)
          : scenarios.map((s, i) => (
              <Attempt
                key={s.id}
                n={i + 1}
                s={s}
                result={visible(i) ? all[s.id] : undefined}
                pending={!loaded || (replaying && i >= shown)}
                liRef={(el) => {
                  rowRefs.current[i] = el;
                }}
              />
            ))}
      </ol>
    </div>
  );
}

function Attempt({ n, s, result, pending, liRef }: { n: number; s: AttackScenarioInfo; result?: AttackResult; pending: boolean; liRef: (el: HTMLLIElement | null) => void }) {
  const [open, setOpen] = useState(false);
  const honest = !!s.honest;
  const leaked = !!result && !honest && result.outcome === "succeeded";
  const mode = result ? modeLabel(result) : null;
  const link = result?.hash && result.onChain ? EXPLORER_TX(result.hash) : null;

  return (
    <li ref={liRef} data-explain={honest ? "control" : "attempt"} className={`scroll-my-24 rounded-2xl ${honest ? "mt-6 bg-s1 shadow-[inset_3px_0_0_var(--color-fg)]" : "bg-s1"} ${leaked ? "!bg-bad-bg" : ""}`}>
      <div className="grid min-h-14 grid-cols-[34px_minmax(0,1fr)_auto_32px] items-center gap-x-3 pl-4 pr-2 sm:grid-cols-[40px_minmax(0,1fr)_auto_minmax(0,220px)_32px]">
        <span className={`mono text-[14px] ${pending ? "text-faint" : "text-dim"}`}>{honest ? "ctl" : String(n).padStart(2, "0")}</span>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={`flex min-w-0 items-center gap-2 py-3 text-left text-[15px] font-bold ${pending ? "text-dim" : ""}`}>
          <span className="truncate">{honest ? `Control: ${s.title}` : s.title}</span>
          <ChevronDown className={`size-3.5 shrink-0 text-dim transition-transform ${open ? "rotate-180" : ""}`} strokeWidth={2.5} />
        </button>
        <span className="justify-self-end">
          {result ? (
            <span
              className={`pill rise mono !h-7 !text-[12px] tracking-[0.04em] ${
                result.outcome === "refused" ? "!bg-lime-dim !text-lime" : leaked ? "!bg-bad !text-bg" : "!bg-fg !text-bg"
              }`}
            >
              {result.outcome === "refused" ? "REFUSED" : leaked ? "NOT REFUSED" : "SETTLED"}
            </span>
          ) : pending ? (
            <Spinner className="size-3.5 text-faint" />
          ) : null}
        </span>
        <code className="mono hidden truncate text-[12px] text-mut sm:block" title={result?.error}>
          {result?.error ? shortError(result.error) : ""}
        </code>
        <span className="grid place-items-center">
          {link ? (
            <a href={link} target="_blank" rel="noreferrer" className="grid size-8 place-items-center rounded-[10px] text-mut hover:bg-s3 hover:text-fg" aria-label={`Tx ${shortHex(result!.hash!, 8, 4)} in the explorer`} data-tip={shortHex(result!.hash!, 10, 6)} data-tip-pos="right">
              <ArrowUpRight className="size-4" />
            </a>
          ) : result ? (
            <span className="mono text-[12px] text-faint" data-tip={result.hash ? "Simulated hash, not on chain" : "No tx"} data-tip-pos="right">
              –
            </span>
          ) : null}
        </span>
      </div>
      {open && (
        <div className="rise space-y-2.5 px-4 pb-4 sm:pl-[68px]">
          <p className="text-[14px] text-mut">{firstSentence(s.why)}</p>
          {result && (
            <p className="mono flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-dim">
              <span className="text-fg" data-tip={mode ? MODE_TIP[mode] : undefined} data-tip-pos="left">
                {mode}
              </span>
              {result.gasUsed ? <span>gas {result.gasUsed.toLocaleString("en-US")}</span> : null}
              {result.hash && <span>{result.onChain ? shortHex(result.hash, 10, 6) : `${shortHex(result.hash, 8, 4)} (sim)`}</span>}
              {result.error && <span className={`basis-full text-mut [overflow-wrap:anywhere] ${result.error.length > 44 ? "" : "sm:hidden"}`}>{result.error}</span>}
            </p>
          )}
          <pre className="mono whitespace-pre-wrap rounded-xl bg-bg px-3.5 py-3 text-[12px] leading-[1.6] text-mut [overflow-wrap:anywhere]">{s.attempt}</pre>
        </div>
      )}
    </li>
  );
}
