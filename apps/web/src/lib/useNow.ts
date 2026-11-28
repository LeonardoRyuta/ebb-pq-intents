import { useSyncExternalStore } from "react";

/**
 * A shared animation clock. One requestAnimationFrame loop drives every ticking price.
 * `useNow(50)` re-renders at most every 50 ms; with prefers-reduced-motion it slows to 1 s steps.
 */
const subs = new Set<() => void>();
let raf = 0;
let now = Date.now();

const reduced = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

function loop() {
  now = Date.now();
  for (const s of subs) s();
  raf = subs.size ? requestAnimationFrame(loop) : 0;
}

function subscribe(cb: () => void) {
  subs.add(cb);
  if (!raf) raf = requestAnimationFrame(loop);
  return () => {
    subs.delete(cb);
    if (!subs.size && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };
}

export function useNow(stepMs = 50): number {
  const step = reduced() ? Math.max(stepMs, 1000) : stepMs;
  return useSyncExternalStore(subscribe, () => Math.floor(now / step) * step);
}
