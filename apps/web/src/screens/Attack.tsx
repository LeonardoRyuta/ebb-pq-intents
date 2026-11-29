import { useEffect, useRef, useState } from "react";
import { Skeleton, Spinner, TxLink } from "../components/ui";
import { ebb } from "../data/client";
import { RECORDED_ATTACK } from "../data/deployments";
import { setSimulatedOnScreen, useEbb } from "../data/store";
import type { AttackPlan, AttackResult, AttackScenarioInfo } from "../data/types";
import { shortHex } from "../lib/format";

type Tone = "cmd" | "dim" | "refused" | "bad" | "ok" | "why" | "head";
type Line = { id: number; text: string; tone: Tone; entry?: string };

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? Math.min(ms, 60) : ms));

/** Honest labels for how a result was produced. */
function modeLabel(r: AttackResult): string {
  if (r.kind === "simulation") return "eth_call, simulated";
  if (!r.hash) return "refused at admission: no tx, no fee";
  return r.outcome === "succeeded" ? "mined" : "mined, reverted";
}

/** The first sentence of a note; the rest stays behind the disclosure. */
const firstSentence = (s: string) => {
  const m = s.match(/^.*?[.!?](?=\s|$)/);
  return m ? m[0] : s;
};

/** The decoded error as it fits a log column: addresses shortened, long node messages cut. Full text stays in the tooltip. */
const shortError = (e: string) => {
  const s = e.replace(/0x[0-9a-fA-F]{40}/g, (m) => shortHex(m, 6, 4));
  return s.length > 54 ? `${s.slice(0, 52)}…` : s;
};

const utc = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
};

export function AttackScreen() {
  const ready = useEbb((s) => s.status === "ready");
  const [plan, setPlan] = useState<AttackPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [results, setResults] = useState<Record<string, AttackResult>>({});
  const [active, setActive] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const stopRef = useRef(false);
  const seq = useRef(0);
  const termRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});
  const summaryRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    ebb
      .attackPlan()
      .then((p) => live && setPlan(p))
      .catch((e: unknown) => live && setPlanError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [ready]);

  // In live mode without a recorded run the drill is simulated: make the header say "mock data" too.
  useEffect(() => {
    setSimulatedOnScreen(plan?.source === "mock");
    return () => setSimulatedOnScreen(false);
  }, [plan]);

  useEffect(() => {
    const el = termRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  useEffect(
    () => () => {
      stopRef.current = true;
    },
    [],
  );

  const attacks = plan?.scenarios.filter((s) => !s.honest) ?? [];
  const total = attacks.length;
  const attackResults = attacks.map((s) => results[s.id]).filter((r): r is AttackResult => !!r);
  const refused = attackResults.filter((r) => r.outcome === "refused").length;
  const gotThrough = attackResults.filter((r) => r.outcome === "succeeded").length;
  const moved = attackResults.reduce((a, r) => a + r.tokensMoved, 0n);
  const recorded = plan?.source === "recorded";
  const honest = plan?.scenarios.find((s) => s.honest);
  const honestResult = honest ? results[honest.id] : undefined;
  const indexOf = (id: string | null) => (id && plan ? plan.scenarios.findIndex((s) => s.id === id) : -1);

  const print = (text: string, tone: Tone, entry?: string) => setLines((ls) => [...ls, { id: ++seq.current, text, tone, entry }]);

  const run = async () => {
    if (!plan) return;
    stopRef.current = false;
    setResults({});
    setLines([]);
    setPhase("running");
    print(
      recorded ? `# replay of the recorded run against ${plan.settlement ? shortHex(plan.settlement, 8, 4) : "the settlement"}, ${plan.network}` : "# simulated drill, mock data, nothing is sent",
      "head",
    );
    if (plan.victim) print(`# attacker holds the secp256k1 key of ${shortHex(plan.victim, 6, 4)}`, "head");
    await wait(500);

    for (const s of plan.scenarios) {
      if (stopRef.current) break;
      setActive(s.id);
      rowRefs.current[s.id]?.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
      let r: AttackResult;
      try {
        r = await ebb.runAttack(s.id);
      } catch (e) {
        print(`  ! ${e instanceof Error ? e.message : String(e)}`, "bad", s.id);
        continue;
      }
      for (const [i, t] of r.trace.entries()) {
        if (stopRef.current) break;
        print(t, i === 0 ? "cmd" : "dim", s.id);
        await wait(150);
      }
      if (stopRef.current) break;
      await wait(260);
      const ref = r.hash ? `${r.kind === "tx" ? "tx" : "eth_call"} ${shortHex(r.hash, 6, 4)}` : r.kind === "tx" ? "at admission, no tx" : "eth_call";
      const gas = r.gasUsed ? `  gas ${r.gasUsed.toLocaleString("en-US")}` : "";
      const err = r.error && r.error.length > 140 ? `${r.error.slice(0, 137)}…` : (r.error ?? "reverted");
      if (r.outcome === "refused") print(`  ✗ REFUSED  ${err}  ${ref}${gas}`, "refused", s.id);
      else if (s.honest) print(`  ✓ FILLED  ${ref}${gas}`, "ok", s.id);
      else print(`  ! NOT REFUSED  ${ref}${gas}`, "bad", s.id);
      setResults((x) => ({ ...x, [s.id]: r }));
      await wait(s.honest ? 300 : 520);
    }
    setActive(null);
    if (!stopRef.current) setPhase("done");
    else {
      print("# drill stopped", "head");
      setPhase("idle");
    }
  };

  useEffect(() => {
    if (phase !== "done") return;
    print(`# ${refused}/${total} attacks refused, ${moved.toString()} tokens moved`, gotThrough ? "bad" : "ok");
    requestAnimationFrame(() => summaryRef.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const runLabel = phase === "done" ? "Run it again" : recorded ? "Replay the recorded run" : "Run the drill";
  const ranAt = recorded && RECORDED_ATTACK?.ranAt ? utc(RECORDED_ATTACK.ranAt) : null;
  const recordedMoved = recorded ? (RECORDED_ATTACK?.summary.tokensMoved ?? null) : null;

  return (
    <div className="flex flex-col gap-7">
      <section aria-labelledby="drill-h" className="neatline pb-5">
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
          <div className="min-w-0">
            <h1 id="drill-h" className="title text-[40px]">
              Q-Day drill
            </h1>
            <p className="mt-1 text-[15px] font-semibold text-ink">{recorded ? "Drill report, not a real incident." : "Simulated drill, not a real incident."}</p>
          </div>
          {phase === "running" ? (
            <button type="button" className="btn btn-quiet h-12 px-5" onClick={() => (stopRef.current = true)}>
              Stop the replay
            </button>
          ) : (
            <button type="button" className="btn btn-primary h-12 px-6 text-[15px]" onClick={run} disabled={!plan}>
              {runLabel}
            </button>
          )}
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-x-8 gap-y-2 border-y border-rule py-3 text-[14px] sm:grid-cols-3 xl:grid-cols-6">
          <Fact k="Network" v={plan?.network ?? "…"} mono />
          <Fact k="Recorded" v={ranAt ?? (plan?.source === "mock" ? "not recorded, mock data" : "…")} />
          <Fact k="Status" v={recorded ? "closed" : plan ? "simulated in this browser" : "…"} />
          <Fact k="Attempts" v={total ? `${total}, plus 1 control fill` : "…"} />
          <Fact k="Tokens moved" v={recordedMoved ?? (plan ? "0, simulated" : "…")} strong />
          <Fact k="Settlement" v={plan?.settlement ? shortHex(plan.settlement, 8, 6) : "…"} mono />
        </dl>

        <p className="mt-3 max-w-[96ch] text-[14.5px] leading-relaxed text-ink-2">
          The attacker holds the victim's secp256k1 private key, which is what Q-Day hands out, and a second stolen key belonging to a solver. The victim has
          left an unscoped EVM window open. That is the worst case we could arrange.{" "}
          {recorded && "This page replays the recorded run of scripts/attack.ts and sends nothing; every tx hash opens on the explorer."}
        </p>
        {plan?.source === "mock" && (
          <p className="mt-3 border-l-[4px] border-ochre bg-amber px-3 py-2 text-[13.5px] font-semibold text-ochre">
            Mock data. This drill runs in your browser: nothing is sent, and its hashes are random and link nowhere.
          </p>
        )}
      </section>

      {planError && (
        <p className="border-l-[4px] border-red pl-4 text-[14px] text-ink">
          The drill didn't load: <span className="font-semibold text-red">{planError}</span>
        </p>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-12">
        <section aria-labelledby="log-h" className="min-w-0">
          <div className={`${ROW} border-b border-ink pb-2 text-[12.5px] font-bold text-ink-2`}>
            <span id="log-h">No.</span>
            <span>Attempt</span>
            <span>Outcome</span>
            <span className="hidden 2xl:block">Tx</span>
          </div>
          {!plan && !planError ? (
            <div className="space-y-px pt-2">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-12" />
              ))}
            </div>
          ) : (
            <ol>
              {plan?.scenarios.map((s, i) => (
                <LogEntry
                  key={s.id}
                  index={i + 1}
                  s={s}
                  result={results[s.id]}
                  active={active === s.id}
                  rowRef={(el) => {
                    rowRefs.current[s.id] = el;
                  }}
                />
              ))}
            </ol>
          )}
          {phase === "done" && (
            <div ref={summaryRef} className="neatline stamp-in scroll-mb-8 border-t border-ink pb-4 pt-4" role="status">
              <p className="title text-[28px]">
                Result: {refused} of {total} refused, {moved.toString()} tokens moved.
              </p>
              <p className="mt-1 text-[14.5px] text-ink-2">
                {gotThrough
                  ? `${gotThrough} attempt${gotThrough === 1 ? " was" : "s were"} not refused. They are marked in red above.`
                  : honestResult?.outcome === "succeeded"
                    ? "Victim state unchanged. The control fill, signed by the maker's ML-DSA-87 key, settled on the curve."
                    : "Victim state unchanged."}
              </p>
            </div>
          )}
        </section>

        <div className="flex flex-col gap-4 lg:sticky lg:top-24 lg:self-start">
          <Tally refused={refused} total={total} moved={moved} gotThrough={gotThrough} />
          <Console
            lines={lines}
            termRef={termRef}
            phase={phase}
            active={active}
            activeIndex={indexOf(active)}
            count={plan?.scenarios.length ?? 0}
            title={active ? plan?.scenarios.find((s) => s.id === active)?.title : undefined}
            recorded={recorded}
            runLabel={runLabel}
            numberOf={(id) => String(indexOf(id) + 1).padStart(2, "0")}
          />
        </div>
      </div>
    </div>
  );
}

const ROW = "grid grid-cols-[34px_minmax(0,1fr)_minmax(170px,250px)] gap-x-4 2xl:grid-cols-[38px_minmax(0,1fr)_minmax(200px,260px)_140px]";

function Fact({ k, v, mono, strong }: { k: string; v: string; mono?: boolean; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12.5px] text-ink-2">{k}</dt>
      <dd className={`truncate ${mono ? "hash text-ink" : strong ? "fig text-[18px] font-semibold leading-tight text-ink" : "text-ink"}`}>{v}</dd>
    </div>
  );
}

function Tally({ refused, total, moved, gotThrough }: { refused: number; total: number; moved: bigint; gotThrough: number }) {
  return (
    <div className="flex items-end gap-8 border-b border-ink pb-3" aria-live="polite">
      <div>
        <p className="fig text-[56px] font-semibold leading-[0.9] text-ink">
          <span key={refused} className={`inline-block ${refused ? "stamp-in text-magenta" : ""}`}>
            {refused}
          </span>
          <span className="text-ink-3">/{total || "16"}</span>
        </p>
        <p className="mt-1.5 text-[13px] font-semibold text-ink-2">refused</p>
      </div>
      <div className="border-l border-rule pl-8">
        <p className={`fig text-[56px] font-semibold leading-[0.9] ${gotThrough ? "text-red" : "text-ink"}`}>{moved.toString()}</p>
        <p className="mt-1.5 text-[13px] font-semibold text-ink-2">tokens moved</p>
      </div>
    </div>
  );
}

const TONE: Record<Tone, string> = {
  head: "text-ink-3",
  cmd: "text-ink font-medium",
  dim: "text-ink-2",
  refused: "text-magenta font-medium",
  bad: "text-red font-medium",
  ok: "text-fix font-medium",
  why: "text-ink-3",
};

/**
 * The attacker's side of the log. At rest it shows one line. During a replay it prints the current entry's
 * transcript in full, in step with the highlighted log entry, and folds finished entries to their result line.
 */
function Console({
  lines,
  termRef,
  phase,
  active,
  activeIndex,
  count,
  title,
  recorded,
  runLabel,
  numberOf,
}: {
  numberOf: (id: string) => string;
  lines: Line[];
  termRef: React.RefObject<HTMLDivElement | null>;
  phase: "idle" | "running" | "done";
  active: string | null;
  activeIndex: number;
  count: number;
  title?: string;
  recorded: boolean;
  runLabel: string;
}) {
  const last = lines.at(-1);
  const resting = phase !== "running";
  const shown = lines.filter((l) => !l.entry || l.entry === active || l.tone === "refused" || l.tone === "ok" || l.tone === "bad");

  return (
    <section className="border border-ink-3 bg-sheet" aria-label="Attacker's console">
      <div className="flex items-baseline justify-between gap-2 border-b border-ink-3 px-4 py-2">
        <span className="text-[13px] font-bold text-ink">Attacker's console</span>
        <span className="hash whitespace-nowrap text-[11.5px] text-ink-2">attack.ts, {recorded ? "recorded" : "simulated"}</span>
      </div>
      {phase === "running" && activeIndex >= 0 && (
        <p className="border-b border-rule bg-magenta-wash px-4 py-1.5 text-[12.5px] text-ink">
          <span className="fig font-semibold text-magenta">{String(activeIndex + 1).padStart(2, "0")}</span> of {count}: {title}
        </p>
      )}
      {resting ? (
        <p className={`hash px-4 py-3 text-[12px] leading-[1.6] ${last ? TONE[last.tone] : "text-ink-2"}`}>
          {last ? last.text.trim() : `Ready. Press ${runLabel}; the transcript plays here in step with the log.`}
        </p>
      ) : (
        <div ref={termRef} className="hash h-[min(46vh,420px)] overflow-y-auto px-4 py-3 text-[12px] leading-[1.65]" role="log" aria-live="polite">
          {shown.map((l) => {
            const current = l.entry && l.entry === active;
            // Finished entries fold to one numbered result line.
            if (l.entry && !current)
              return (
                <div key={l.id} className={`truncate ${TONE[l.tone]}`} title={l.text.trim()}>
                  <span className="text-ink-3">{numberOf(l.entry)} </span>
                  {l.text.trim()}
                </div>
              );
            return (
              <div key={l.id} className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${TONE[l.tone]} ${current ? "-mx-4 bg-magenta-wash/60 px-4" : ""}`}>
                {l.text || " "}
              </div>
            );
          })}
          <span className="caret inline-block h-[1.1em] w-[0.55em] translate-y-[3px] bg-ink" aria-hidden />
        </div>
      )}
    </section>
  );
}

function LogEntry({
  index,
  s,
  result,
  active,
  rowRef,
}: {
  index: number;
  s: AttackScenarioInfo;
  result?: AttackResult;
  active: boolean;
  rowRef: (el: HTMLElement | null) => void;
}) {
  const honest = !!s.honest;
  const leaked = !!result && !honest && result.outcome === "succeeded";
  const pending = !result && !active;
  const short = firstSentence(s.why);
  const [open, setOpen] = useState(false);
  return (
    <li
      ref={rowRef}
      className={`${ROW} scroll-my-24 border-b py-2.5 ${honest ? "border-t-2 border-b-ink border-t-ink" : "border-rule"} ${
        active ? "bg-magenta-wash shadow-[inset_3px_0_0_var(--color-magenta)]" : ""
      } ${leaked ? "bg-red-wash" : ""}`}
    >
      {honest ? (
        <svg viewBox="0 0 16 16" className="ml-1 mt-1 size-4" role="img" aria-label="Control">
          <circle cx="8" cy="8" r="6" fill="none" stroke="var(--color-fix)" strokeWidth="1.8" />
          <circle cx="8" cy="8" r="1.8" fill="var(--color-fix)" />
        </svg>
      ) : (
        <span className={`fig pl-1 text-[17px] leading-[1.4] ${pending ? "text-ink-3" : "text-ink"}`}>{String(index).padStart(2, "0")}</span>
      )}
      <div className="min-w-0">
        <div className="flex items-baseline gap-3">
          <h3 className={`min-w-0 flex-1 text-[15px] font-bold leading-snug ${pending ? "text-ink-2" : "text-ink"}`}>
            {honest && <span className="mr-1.5 text-fix">Control:</span>}
            {s.title}
          </h3>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="shrink-0 text-[12px] text-ink-3 underline decoration-dotted underline-offset-2 hover:text-ink"
          >
            {open ? "hide calldata" : "calldata"}
          </button>
        </div>
        <p className={`mt-0.5 text-[13px] leading-snug [overflow-wrap:anywhere] ${result ? "text-ink-2" : "text-ink-3"}`}>{open ? s.why : short}</p>
        {open && <p className="hash mt-1 border-l-2 border-rule pl-2 text-[11.5px] leading-snug text-ink-2 [overflow-wrap:anywhere]">{s.attempt}</p>}
      </div>
      <div className="min-w-0">
        {result ? (
          <div className="stamp-in flex origin-left flex-wrap items-center gap-x-2 gap-y-1">
            {result.outcome === "refused" ? (
              <span className="border-2 border-magenta px-1.5 pt-0.5 text-[12.5px] font-extrabold tracking-[0.06em] text-magenta">REFUSED</span>
            ) : leaked ? (
              <span className="border-2 border-red bg-red px-1.5 pt-0.5 text-[12.5px] font-extrabold tracking-[0.06em] text-paper">NOT REFUSED</span>
            ) : (
              <span className="border-2 border-fix px-1.5 pt-0.5 text-[12.5px] font-extrabold tracking-[0.06em] text-fix">SETTLED</span>
            )}
            {result.error && (
              <code className="hash min-w-0 text-[12.5px] font-medium text-ink [overflow-wrap:anywhere]" title={result.error}>
                {shortError(result.error)}
              </code>
            )}
          </div>
        ) : active ? (
          <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-magenta">
            <Spinner className="size-3.5" /> trying
          </span>
        ) : (
          <span className="text-[13px] text-ink-3">–</span>
        )}
        {/* below 2xl the tx column folds under the outcome */}
        {result && (
          <div className="mt-1 2xl:hidden">
            <TxCell result={result} />
          </div>
        )}
      </div>
      <div className="hidden min-w-0 2xl:block">{result && <TxCell result={result} />}</div>
    </li>
  );
}

function TxCell({ result }: { result: AttackResult }) {
  return (
    <div className="text-[12.5px] leading-snug">
      {result.hash && result.onChain ? (
        <TxLink hash={result.hash} label={shortHex(result.hash, 8, 4)} />
      ) : result.hash ? (
        <span className="hash text-ink-2" title="Simulated: this hash does not exist on chain">
          {shortHex(result.hash, 8, 4)} (sim)
        </span>
      ) : (
        <span className="text-ink-2">{result.kind === "tx" ? "no tx" : "no tx, eth_call"}</span>
      )}
      <p className="text-ink-2">
        {modeLabel(result)}
        {result.gasUsed ? (
          <span className="text-ink-3">
            , gas <span className="fig">{result.gasUsed.toLocaleString("en-US")}</span>
          </span>
        ) : null}
      </p>
    </div>
  );
}
