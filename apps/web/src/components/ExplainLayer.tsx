import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { EXPLAIN, setExplain, useExplain } from "../lib/explain";

type Spot = { key: string; title: string; body: string; n: number; top: number; left: number; width: number; height: number };

/** Finds the first visible element for each explained key, in DOM order. */
function measure(): Spot[] {
  const seen = new Set<string>();
  const out: Spot[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("[data-explain]")) {
    const key = el.dataset.explain!;
    const copy = EXPLAIN[key];
    if (seen.has(key) || !copy) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    seen.add(key);
    out.push({ key, title: copy.title, body: copy.body, n: out.length + 1, top: r.top + window.scrollY, left: r.left + window.scrollX, width: r.width, height: r.height });
  }
  return out;
}

const same = (a: Spot[], b: Spot[]) =>
  a.length === b.length && a.every((s, i) => {
    const o = b[i];
    return !!o && s.key === o.key && Math.abs(s.top - o.top) < 0.5 && Math.abs(s.left - o.left) < 0.5 && Math.abs(s.width - o.width) < 0.5 && Math.abs(s.height - o.height) < 0.5;
  });

export function ExplainButton() {
  const on = useExplain();
  return (
    <button
      type="button"
      onClick={() => setExplain(!on)}
      aria-pressed={on}
      aria-label={on ? "Hide explanations" : "Explain this screen"}
      data-tip={on ? undefined : "Explain this screen  ?"}
      className={`chip !size-10 !justify-center !p-0 text-[17px] font-extrabold ${on ? "!bg-lime !text-lime-ink" : ""}`}
    >
      ?
    </button>
  );
}

export function ExplainLayer() {
  const on = useExplain();
  const [spots, setSpots] = useState<Spot[]>([]);
  const [hot, setHot] = useState<string | null>(null);

  // "?" toggles, Esc closes (ignored while typing in a field).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "?") setExplain(!on);
      else if (e.key === "Escape" && on) setExplain(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);

  // Track the targets while open: they move with scrolling, route changes and live data.
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    let prev: Spot[] = [];
    const tick = () => {
      const next = measure();
      if (!same(prev, next)) {
        prev = next;
        setSpots(next);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [on]);

  if (!on) return null;
  return createPortal(
    <>
      <div className="pointer-events-none absolute left-0 top-0 z-40 w-full" aria-hidden>
        {spots.map((s) => (
          <div key={s.key}>
            {hot === s.key && (
              <div
                className="absolute rounded-[12px] shadow-[0_0_0_2px_var(--color-lime)]"
                style={{ top: s.top - 5, left: s.left - 5, width: s.width + 10, height: s.height + 10 }}
              />
            )}
            <span
              className={`absolute grid size-[22px] place-items-center rounded-full bg-lime text-[12px] font-extrabold text-lime-ink shadow-[0_0_0_3px_var(--color-bg)] ${hot && hot !== s.key ? "opacity-30" : ""}`}
              style={{ top: s.top - 17, left: s.left - 17 }}
            >
              {s.n}
            </span>
          </div>
        ))}
      </div>
      <aside
        aria-label="What's on this screen"
        className="rise fixed bottom-4 right-4 z-50 flex max-h-[min(560px,70vh)] w-[min(380px,calc(100vw-32px))] flex-col rounded-[20px] bg-s2 shadow-[0_18px_60px_rgba(0,0,0,.55)]"
      >
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <p className="text-[16px] font-extrabold tracking-[-0.02em]">On this screen</p>
          <button type="button" onClick={() => setExplain(false)} className="grid size-8 place-items-center rounded-[10px] text-mut hover:bg-s3 hover:text-fg" aria-label="Close">
            <X className="size-4" strokeWidth={2.5} />
          </button>
        </div>
        <ol className="overflow-y-auto px-3 pb-3">
          {spots.map((s) => (
            <li key={s.key}>
              <button
                type="button"
                onMouseEnter={() => setHot(s.key)}
                onMouseLeave={() => setHot(null)}
                onFocus={() => setHot(s.key)}
                onBlur={() => setHot(null)}
                onClick={() => document.querySelector(`[data-explain="${s.key}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" })}
                className="flex w-full gap-3 rounded-[12px] px-2 py-2 text-left hover:bg-s3"
              >
                <span className="mt-[1px] grid size-[22px] shrink-0 place-items-center rounded-full bg-lime text-[12px] font-extrabold text-lime-ink">{s.n}</span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-bold">{s.title}</span>
                  <span className="block text-[13px] leading-[1.45] text-mut">{s.body}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        <p className="mono px-5 pb-4 text-[11px] text-dim">? or Esc to close</p>
      </aside>
    </>,
    document.body,
  );
}
