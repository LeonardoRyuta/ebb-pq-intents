/** A tiny bus that lets UI moments (sign, fill, refusal) light up nodes in the lattice background. */
export type PulseKind = "sign" | "fill" | "refuse";

export interface Pulse {
  kind: PulseKind;
  /** viewport coordinates; omitted = somewhere random */
  x?: number;
  y?: number;
}

const subs = new Set<(p: Pulse) => void>();

export function emitPulse(p: Pulse) {
  for (const s of subs) s(p);
}

/** Pulse from the centre of an element. */
export function pulseFrom(el: Element | null | undefined, kind: PulseKind) {
  if (!el) return emitPulse({ kind });
  const r = el.getBoundingClientRect();
  emitPulse({ kind, x: r.left + r.width / 2, y: r.top + r.height / 2 });
}

export function onPulse(cb: (p: Pulse) => void) {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}
