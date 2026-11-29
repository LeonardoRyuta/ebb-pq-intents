import { AnimatePresence, motion } from "motion/react";
import { CircleCheck, FlaskConical, KeyRound, Play, RotateCcw, ShieldAlert, ShieldX, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Skeleton, Spinner, TxLink } from "../components/ui";
import { ebb } from "../data/client";
import { setSimulatedOnScreen, useEbb } from "../data/store";
import type { AttackPlan, AttackResult, AttackScenarioInfo } from "../data/types";
import { shortHex } from "../lib/format";
import { pulseFrom } from "../lib/pulse";

type Line = { id: number; text: string; tone: "cmd" | "dim" | "bad" | "ok" | "why" | "head" };

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, reducedMotion() ? Math.min(ms, 60) : ms));

/** Honest labels for how a result was produced. */
function modeLabel(r: AttackResult): string {
  if (r.kind === "simulation") return "eth_call (simulated)";
  if (!r.hash) return "refused at admission (no tx, no fee)";
  return r.outcome === "succeeded" ? "tx (mined)" : "tx (mined, reverted)";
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
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});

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
      cardRefs.current[s.id]?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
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
      if (r.outcome === "refused") print(`  ✗ REFUSED  ${err}  ${ref}${gas}`, "bad");
      else if (s.honest) print(`  ✓ FILLED  ${ref}${gas}`, "ok");
      else print(`  ! NOT REFUSED  ${ref}${gas}`, "bad");
      print(`    ${s.why}`, "why");
      setResults((x) => ({ ...x, [s.id]: r }));
      pulseFrom(cardRefs.current[s.id], r.outcome === "refused" ? "refuse" : "fill");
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
    print(`# ${refused}/${total} attacks refused · ${moved.toString()} tokens moved`, gotThrough ? "bad" : "ok");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  return (
    <div className="flex flex-col gap-5">
      <section className="panel relative overflow-hidden" aria-labelledby="drill-h">
        <div className="grid items-center gap-5 px-5 py-4 lg:grid-cols-[1.25fr_1fr_auto] lg:px-6">
          <div>
            <h1 id="drill-h" className="text-[26px] font-bold leading-tight tracking-[-0.03em]">
              Q-Day drill
            </h1>
            <p className="mt-1 max-w-[58ch] text-[14px] text-mist">
              Assume a quantum computer has recovered this maker's ECDSA key, and the attacker has an open window. Watch what the contract lets
              through.
            </p>
            {plan && <SourceNote plan={plan} />}
          </div>
          <div className="rounded-xl border border-bad/30 bg-bad-soft/60 px-4 py-3">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-foam">
              <KeyRound className="size-4 text-bad" aria-hidden /> Stolen ECDSA key
            </p>
            <dl className="hash mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px]">
              <dt className="text-mist">curve</dt>
              <dd className="text-foam">secp256k1</dd>
              <dt className="text-mist">victim</dt>
              <dd className="text-foam">{plan?.victim ? shortHex(plan.victim, 8, 6) : "–"}</dd>
              <dt className="text-mist">secret</dt>
              <dd className="tracking-[0.2em] text-bad" aria-label="masked">●●●●●●●●●●●●</dd>
              <dt className="text-mist">window</dt>
              <dd className="text-foam">open · any calldata</dd>
            </dl>
          </div>
          <div className="flex flex-col items-stretch gap-3 lg:items-end">
            <Score refused={refused} total={total} moved={moved} />
            {phase === "running" ? (
              <button type="button" className="btn btn-ghost h-12 px-5" onClick={() => (stopRef.current = true)}>
                <Square className="size-4" aria-hidden /> Stop
              </button>
            ) : (
              <button type="button" className="btn btn-primary h-12 px-6 text-[15px]" onClick={run} disabled={!plan}>
                {phase === "done" ? <RotateCcw className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
                {phase === "done" ? "Run it again" : recorded ? "Replay recorded drill" : "Run Q-Day drill"}
              </button>
            )}
          </div>
        </div>
      </section>

      {planError && <p className="panel px-5 py-4 text-sm text-bad">Couldn't load the drill: {planError}</p>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <Terminal lines={lines} termRef={termRef} running={phase === "running"} recorded={recorded} />
        </div>
        <div className="flex flex-col gap-3">
          <AnimatePresence>
            {phase === "done" && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: "spring", stiffness: 300, damping: 30 }}
                className={`flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border px-5 py-4 ${
                  gotThrough ? "border-bad/45 bg-bad-soft" : "border-ok/35 bg-ok-soft"
                }`}
                role="status"
              >
                <p className="num text-[24px] font-bold tracking-[-0.025em] text-foam">
                  {refused}/{total} attacks refused <span className="text-mist">·</span> {moved.toString()} tokens moved
                </p>
                <p className="text-[13.5px] text-mist">
                  {gotThrough
                    ? `${gotThrough} attack${gotThrough === 1 ? "" : "s"} were not refused. See the cards below.`
                    : "The honest fill still settled. Post-quantum signatures guard every exit; the ECDSA key alone moves nothing."}
                </p>
              </motion.div>
            )}
          </AnimatePresence>
          {!plan && !planError ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-28" />
              ))}
            </div>
          ) : (
            <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {plan?.scenarios.map((s, i) => (
                <ScenarioCard
                  key={s.id}
                  index={i + 1}
                  s={s}
                  result={results[s.id]}
                  active={active === s.id}
                  cardRef={(el) => {
                    cardRefs.current[s.id] = el;
                  }}
                />
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

function SourceNote({ plan }: { plan: AttackPlan }) {
  if (plan.source === "mock")
    return (
      <p className="mt-2 inline-flex items-center gap-2 rounded-md border border-warn/40 bg-warn-soft px-2.5 py-1 text-[12.5px] font-medium text-warn">
        <FlaskConical className="size-3.5" aria-hidden />
        Simulated in your browser (mock data). Hashes are random and link nowhere.
      </p>
    );
  return (
    <p className="mt-2 inline-flex flex-wrap items-center gap-x-2 rounded-md border border-ok/35 bg-ok-soft px-2.5 py-1 text-[12.5px] text-foam">
      <ShieldAlert className="size-3.5 text-ok" aria-hidden />
      <span>
        Recorded run of scripts/attack.ts on {plan.network}
        {plan.settlement && (
          <>
            {" "}
            against <span className="hash text-mist">{shortHex(plan.settlement, 8, 4)}</span>
          </>
        )}
        . This page replays it and sends nothing; every tx hash opens on the explorer.
      </span>
    </p>
  );
}

function Score({ refused, total, moved }: { refused: number; total: number; moved: bigint }) {
  return (
    <div className="flex items-center gap-5" aria-live="polite">
      <div className="text-right">
        <p className="num text-[28px] font-bold leading-none tracking-[-0.03em]">
          <motion.span key={refused} initial={{ opacity: 0.3, y: -6 }} animate={{ opacity: 1, y: 0 }} className="inline-block text-bad">
            {refused}
          </motion.span>
          <span className="text-haze">/{total}</span>
        </p>
        <p className="mt-1 text-[12px] text-mist">refused</p>
      </div>
      <div className="h-10 w-px bg-line" />
      <div className="text-right">
        <p className="num text-[28px] font-bold leading-none tracking-[-0.03em] text-foam">{moved.toString()}</p>
        <p className="mt-1 text-[12px] text-mist">tokens moved</p>
      </div>
    </div>
  );
}

const TONE: Record<Line["tone"], string> = {
  head: "text-haze",
  cmd: "text-foam",
  dim: "text-mist",
  bad: "text-bad font-semibold",
  ok: "text-ok font-semibold",
  why: "text-tide-bright/90",
};

function Terminal({
  lines,
  termRef,
  running,
  recorded,
}: {
  lines: Line[];
  termRef: React.RefObject<HTMLDivElement | null>;
  running: boolean;
  recorded: boolean;
}) {
  return (
    <section className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-[#03070d]/95 shadow-[0_30px_80px_-40px_rgb(0_0_0/0.9)]" aria-label="Attacker terminal">
      <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="size-2.5 rounded-full bg-bad/70" aria-hidden />
        <span className="size-2.5 rounded-full bg-warn/60" aria-hidden />
        <span className="size-2.5 rounded-full bg-ok/50" aria-hidden />
        <span className="hash ml-2 text-[12px] text-mist">attacker@q-day — scripts/attack.ts{recorded ? " (recorded)" : " (simulated)"}</span>
      </div>
      <div ref={termRef} className="hash h-[min(62vh,520px)] overflow-y-auto px-4 py-3 text-[12.5px] leading-[1.7]" role="log" aria-live="polite">
        {lines.length === 0 && (
          <p className="text-mist">
            Press <span className="text-moon">{recorded ? "Replay recorded drill" : "Run Q-Day drill"}</span>. The attacker tries every way it has to
            move the maker's funds or orders.
          </p>
        )}
        {lines.map((l) => (
          <motion.div
            key={l.id}
            initial={{ opacity: 0, x: -4 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.18 }}
            className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${TONE[l.tone]}`}
          >
            {l.text || " "}
          </motion.div>
        ))}
        {running && <span className="caret inline-block h-[1.1em] w-[0.55em] translate-y-[3px] bg-moon" aria-hidden />}
      </div>
    </section>
  );
}

function ScenarioCard({
  index,
  s,
  result,
  active,
  cardRef,
}: {
  index: number;
  s: AttackScenarioInfo;
  result?: AttackResult;
  active: boolean;
  cardRef: (el: HTMLElement | null) => void;
}) {
  const honest = !!s.honest;
  const leaked = !!result && !honest && result.outcome === "succeeded";
  const state = result ? result.outcome : active ? "active" : "idle";
  const border = leaked
    ? "border-bad"
    : state === "refused"
      ? "border-bad/40"
      : state === "succeeded"
        ? "border-ok/45"
        : state === "active"
          ? "border-moon/60"
          : "border-line";
  return (
    <li
      ref={cardRef}
      className={`relative flex min-w-0 flex-col rounded-xl border bg-deep/90 p-3.5 transition-colors duration-300 ${border} ${
        honest ? "sm:col-span-2 xl:col-span-3" : ""
      } ${state === "idle" ? "opacity-75" : ""}`}
    >
      <div className="flex items-start gap-3">
        <span className={`num mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-[11.5px] font-semibold ${honest ? "border-ok/40 text-ok" : "border-line-strong text-mist"}`}>
          {honest ? "✓" : index}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold leading-snug text-foam">{s.title}</h3>
          <p className="mt-0.5 line-clamp-3 text-[12.5px] leading-snug text-mist [overflow-wrap:anywhere]" title={s.attempt}>
            {s.attempt}
          </p>
        </div>
        {state === "active" && <Spinner className="size-4 text-moon" />}
      </div>
      <AnimatePresence initial={false}>
        {result && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
              {result.outcome === "refused" ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-bad px-1.5 py-0.5 text-[11.5px] font-bold tracking-[0.02em] text-abyss">
                  <ShieldX className="size-3.5" aria-hidden /> REFUSED
                </span>
              ) : leaked ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-bad px-1.5 py-0.5 text-[11.5px] font-bold tracking-[0.02em] text-bad">
                  <ShieldAlert className="size-3.5" aria-hidden /> NOT REFUSED
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md bg-ok px-1.5 py-0.5 text-[11.5px] font-bold tracking-[0.02em] text-abyss">
                  <CircleCheck className="size-3.5" aria-hidden /> SETTLED
                </span>
              )}
              {result.error && (
                <code className="hash line-clamp-2 min-w-0 text-[12.5px] font-medium text-bad [overflow-wrap:anywhere]" title={result.error}>
                  {result.error}
                </code>
              )}
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px]">
              <span className="text-haze">{modeLabel(result)}</span>
              {result.hash && result.onChain ? (
                <TxLink hash={result.hash} label={shortHex(result.hash, 8, 4)} />
              ) : result.hash ? (
                <span className="hash text-haze" title="Simulated: this hash does not exist on chain">
                  {shortHex(result.hash, 8, 4)} (sim)
                </span>
              ) : (
                <span className="text-haze">{result.kind === "tx" ? "no hash" : "no tx (eth_call)"}</span>
              )}
            </div>
            <p className="mt-1.5 text-[12.5px] leading-snug text-tide-bright/90 [overflow-wrap:anywhere]">{s.why}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}
