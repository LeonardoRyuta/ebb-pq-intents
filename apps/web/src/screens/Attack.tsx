import { useEffect, useRef, useState } from "react";
import { Skeleton, Spinner, TxLink } from "../components/ui";
import { ebb } from "../data/client";
import { setSimulatedOnScreen, useEbb } from "../data/store";
import type { AttackPlan, AttackResult, AttackScenarioInfo } from "../data/types";
import { shortHex } from "../lib/format";

type Line = { id: number; text: string; tone: "cmd" | "dim" | "refused" | "bad" | "ok" | "why" | "head" };

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? Math.min(ms, 60) : ms));

/** Honest labels for how a result was produced. */
function modeLabel(r: AttackResult): string {
  if (r.kind === "simulation") return "eth_call, simulated";
  if (!r.hash) return "refused at admission: no tx, no fee";
  return r.outcome === "succeeded" ? "tx, mined" : "tx, mined and reverted";
}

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

  const print = (text: string, tone: Line["tone"]) => setLines((ls) => [...ls, { id: ++seq.current, text, tone }]);

  const run = async () => {
    if (!plan) return;
    stopRef.current = false;
    setResults({});
    setLines([]);
    setPhase("running");
    print(
      recorded
        ? `# replaying the recorded drill against ${plan.settlement ? shortHex(plan.settlement, 8, 4) : "the settlement"} on ${plan.network}`
        : "# simulated drill (mock data, nothing is sent)",
      "head",
    );
    if (plan.victim) print(`# attacker holds the maker's secp256k1 key: ${shortHex(plan.victim, 6, 4)}`, "head");
    await wait(500);

    for (const s of plan.scenarios) {
      if (stopRef.current) break;
      setActive(s.id);
      rowRefs.current[s.id]?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
      let r: AttackResult;
      try {
        r = await ebb.runAttack(s.id);
      } catch (e) {
        print(`  ! ${e instanceof Error ? e.message : String(e)}`, "bad");
        continue;
      }
      for (const [i, t] of r.trace.entries()) {
        if (stopRef.current) break;
        print(t, i === 0 ? "cmd" : "dim");
        await wait(150);
      }
      if (stopRef.current) break;
      await wait(260);
      const ref = r.hash ? `${r.kind === "tx" ? "tx" : "eth_call"} ${shortHex(r.hash, 6, 4)}` : r.kind === "tx" ? "at admission, no tx" : "eth_call";
      const gas = r.gasUsed ? `  gas ${r.gasUsed.toLocaleString("en-US")}` : "";
      const err = r.error && r.error.length > 140 ? `${r.error.slice(0, 137)}…` : (r.error ?? "reverted");
      if (r.outcome === "refused") print(`  ✗ REFUSED  ${err}  ${ref}${gas}`, "refused");
      else if (s.honest) print(`  ✓ FILLED  ${ref}${gas}`, "ok");
      else print(`  ! NOT REFUSED  ${ref}${gas}`, "bad");
      print(`    ${s.why}`, "why");
      setResults((x) => ({ ...x, [s.id]: r }));
      await wait(s.honest ? 300 : 520);
    }
    setActive(null);
    if (!stopRef.current) {
      print("", "dim");
      setPhase("done");
    } else {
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

  const runLabel = phase === "done" ? "Run it again" : recorded ? "Replay the recorded drill" : "Run the drill";

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="drill-h" className="neatline pb-5">
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
          <div className="min-w-0 max-w-[80ch]">
            <h1 id="drill-h" className="title text-[40px]">
              Q-Day drill
            </h1>
            <p className="mt-2 text-[15.5px] leading-relaxed text-ink-2">
              Suppose a quantum computer has recovered this maker's ECDSA key, and the attacker already has an open EVM window. Below is every way it tries to
              move the maker's funds or orders, and what the contract did with each attempt.
            </p>
            <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-[13.5px]">
              <div className="flex gap-2">
                <dt className="text-ink-2">Victim</dt>
                <dd className="hash text-ink">{plan?.victim ? shortHex(plan.victim, 8, 6) : "…"}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-ink-2">Stolen key</dt>
                <dd className="text-ink">secp256k1 (ECDSA), full secret</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-ink-2">Attacker's window</dt>
                <dd className="text-ink">open, any calldata</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-ink-2">Settlement</dt>
                <dd className="hash text-ink">{plan?.settlement ? shortHex(plan.settlement, 8, 6) : "…"}</dd>
              </div>
            </dl>
          </div>
          {phase === "running" ? (
            <button type="button" className="btn btn-quiet h-12 px-5" onClick={() => (stopRef.current = true)}>
              Stop
            </button>
          ) : (
            <button type="button" className="btn btn-primary h-12 px-6 text-[15px]" onClick={run} disabled={!plan}>
              {runLabel}
            </button>
          )}
        </div>
        {plan && <SourceNote plan={plan} />}
      </section>

      {planError && (
        <p className="border-l-[4px] border-red pl-4 text-[14px] text-ink">
          Couldn't load the drill: <span className="font-semibold text-red">{planError}</span>
        </p>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] xl:gap-12">
        <section aria-labelledby="log-h" className="min-w-0">
          <div className="grid grid-cols-[44px_minmax(0,1fr)_minmax(200px,270px)] gap-x-4 border-b border-ink pb-2 text-[12.5px] font-bold text-ink-2">
            <span id="log-h">No.</span>
            <span>Attempt, and why it fails</span>
            <span>Outcome, how, tx</span>
          </div>
          {!plan && !planError ? (
            <div className="space-y-px pt-2">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-14" />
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
            <div ref={summaryRef} className="neatline stamp-in mt-0 scroll-mb-8 border-t border-ink pb-4 pt-4" role="status">
              <p className="title text-[30px]">
                {refused} of {total} attacks refused. {moved.toString()} tokens moved.
              </p>
              <p className="mt-1 text-[14.5px] text-ink-2">
                {gotThrough
                  ? `${gotThrough} attack${gotThrough === 1 ? " was" : "s were"} not refused. Those entries are marked in red above.`
                  : honestResult?.outcome === "succeeded"
                    ? "The honest fill still settled on the curve. Without the maker's ML-DSA-87 key, the stolen ECDSA key moved nothing."
                    : "Without the maker's ML-DSA-87 key, the stolen ECDSA key moved nothing."}
              </p>
            </div>
          )}
        </section>

        <div className="flex flex-col gap-5 lg:sticky lg:top-24 lg:self-start">
          <Tally refused={refused} total={total} moved={moved} gotThrough={gotThrough} />
          <Teletype lines={lines} termRef={termRef} running={phase === "running"} recorded={recorded} runLabel={runLabel} />
        </div>
      </div>
    </div>
  );
}

function SourceNote({ plan }: { plan: AttackPlan }) {
  if (plan.source === "mock")
    return (
      <p className="mt-4 border-l-[4px] border-ochre bg-amber px-3 py-2 text-[13.5px] font-semibold text-ochre">
        Mock data. This drill is simulated in your browser: nothing is sent, and its hashes are random and link nowhere.
      </p>
    );
  return (
    <p className="mt-4 text-[13.5px] text-ink-2">
      A recorded run of <span className="hash text-ink">scripts/attack.ts</span> on {plan.network}. This page replays it and sends nothing. Every tx hash opens on the
      explorer.
    </p>
  );
}

function Tally({ refused, total, moved, gotThrough }: { refused: number; total: number; moved: bigint; gotThrough: number }) {
  return (
    <div className="flex items-end gap-8 border-b border-ink pb-4" aria-live="polite">
      <div>
        <p className="fig text-[64px] font-semibold leading-[0.9] text-ink">
          <span key={refused} className={`inline-block ${refused ? "stamp-in text-magenta" : ""}`}>
            {refused}
          </span>
          <span className="text-ink-3">/{total || "16"}</span>
        </p>
        <p className="mt-1.5 text-[13px] font-semibold text-ink-2">attacks refused</p>
      </div>
      <div className="border-l border-rule pl-8">
        <p className={`fig text-[64px] font-semibold leading-[0.9] ${gotThrough ? "text-red" : "text-ink"}`}>{moved.toString()}</p>
        <p className="mt-1.5 text-[13px] font-semibold text-ink-2">tokens moved</p>
      </div>
    </div>
  );
}

const TONE: Record<Line["tone"], string> = {
  head: "text-ink-3",
  cmd: "text-ink font-medium",
  dim: "text-ink-2",
  refused: "text-magenta font-medium",
  bad: "text-red font-medium",
  ok: "text-fix font-medium",
  why: "text-ink-3",
};

function Teletype({
  lines,
  termRef,
  running,
  recorded,
  runLabel,
}: {
  lines: Line[];
  termRef: React.RefObject<HTMLDivElement | null>;
  running: boolean;
  recorded: boolean;
  runLabel: string;
}) {
  return (
    <section className="border border-ink-3 bg-sheet" aria-label="Attacker's console">
      <div className="flex items-baseline justify-between gap-2 border-b border-ink-3 px-4 py-2">
        <span className="text-[13px] font-bold text-ink">Attacker's console</span>
        <span className="hash text-[11.5px] text-ink-2">scripts/attack.ts, {recorded ? "recorded" : "simulated"}</span>
      </div>
      <div ref={termRef} className="hash h-[min(50vh,460px)] overflow-y-auto px-4 py-3 text-[12px] leading-[1.7]" role="log" aria-live="polite">
        {lines.length === 0 && (
          <p className="font-sans text-[13.5px] text-ink-2">
            Press <span className="font-semibold text-ink">{runLabel}</span>. The attacker's own view prints here, one call at a time.
          </p>
        )}
        {lines.map((l) => (
          <div key={l.id} className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${TONE[l.tone]}`}>
            {l.text || " "}
          </div>
        ))}
        {running && <span className="caret inline-block h-[1.1em] w-[0.55em] translate-y-[3px] bg-ink" aria-hidden />}
      </div>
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
  return (
    <li
      ref={rowRef}
      className={`grid grid-cols-[44px_minmax(0,1fr)_minmax(200px,270px)] gap-x-4 border-b py-3 ${honest ? "border-ink border-t-2 border-t-ink" : "border-rule"} ${
        active ? "bg-magenta-wash shadow-[inset_3px_0_0_var(--color-magenta)]" : ""
      } ${leaked ? "bg-red-wash" : ""}`}
    >
      {honest ? (
        <svg viewBox="0 0 16 16" className="ml-1 mt-0.5 size-4" aria-label="Control">
          <circle cx="8" cy="8" r="6" fill="none" stroke="var(--color-fix)" strokeWidth="1.8" />
          <circle cx="8" cy="8" r="1.8" fill="var(--color-fix)" />
        </svg>
      ) : (
        <span className={`fig pl-1 text-[17px] ${pending ? "text-ink-3" : "text-ink"}`}>{String(index).padStart(2, "0")}</span>
      )}
      <div className="min-w-0">
        <h3 className={`text-[14.5px] font-bold leading-snug ${pending ? "text-ink-2" : "text-ink"}`}>
          {honest && <span className="mr-1.5 font-semibold text-fix">Control:</span>}
          {s.title}
        </h3>
        <p className="hash mt-0.5 text-[12px] leading-snug text-ink-2 [overflow-wrap:anywhere]">{s.attempt}</p>
        {result && <p className="settle mt-1.5 text-[13px] leading-snug text-ink [overflow-wrap:anywhere]">{s.why}</p>}
      </div>
      <div className="min-w-0 text-[12.5px]">
        {result ? (
          <div className="stamp-in origin-left">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {result.outcome === "refused" ? (
                <span className="border-2 border-magenta px-1.5 pt-0.5 text-[12.5px] font-extrabold tracking-[0.06em] text-magenta">REFUSED</span>
              ) : leaked ? (
                <span className="border-2 border-red bg-red px-1.5 pt-0.5 text-[12.5px] font-extrabold tracking-[0.06em] text-paper">NOT REFUSED</span>
              ) : (
                <span className="border-2 border-fix px-1.5 pt-0.5 text-[12.5px] font-extrabold tracking-[0.06em] text-fix">SETTLED</span>
              )}
              {result.error && (
                <code className="hash min-w-0 font-medium text-ink [overflow-wrap:anywhere]" title={result.error}>
                  {result.error.length > 90 ? `${result.error.slice(0, 88)}…` : result.error}
                </code>
              )}
            </div>
            <p className="mt-1 text-ink-2">{modeLabel(result)}</p>
            <p className="mt-0.5 flex flex-wrap gap-x-3">
              {result.hash && result.onChain ? (
                <TxLink hash={result.hash} label={shortHex(result.hash, 8, 4)} />
              ) : result.hash ? (
                <span className="hash text-ink-2" title="Simulated: this hash does not exist on chain">
                  {shortHex(result.hash, 8, 4)} (sim)
                </span>
              ) : (
                <span className="text-ink-2">{result.kind === "tx" ? "no tx hash" : "no tx, eth_call"}</span>
              )}
              {result.gasUsed ? (
                <span className="text-ink-3">
                  gas <span className="fig">{result.gasUsed.toLocaleString("en-US")}</span>
                </span>
              ) : null}
            </p>
          </div>
        ) : active ? (
          <span className="inline-flex items-center gap-2 font-semibold text-magenta">
            <Spinner className="size-3.5" /> Trying
          </span>
        ) : (
          <span className="text-ink-3">Not yet run</span>
        )}
      </div>
    </li>
  );
}
