/**
 * The segmented ebb: N blocks from the floor (left) to the start price (right). Lit blocks are the distance
 * still left above the floor, so the bar loses a block each time the price steps down. `amm` marks the
 * AMM level on the same scale (0 = floor, 1 = start).
 */
export function EbbBar({ remaining, amm, blocks = 30, live = true }: { remaining: number; amm?: number; blocks?: number; live?: boolean }) {
  const k = Math.max(0, Math.min(1, remaining));
  const on = Math.ceil(k * blocks);
  return (
    <div className="relative grid h-[22px] gap-[3px]" style={{ gridTemplateColumns: `repeat(${blocks}, minmax(0, 1fr))` }} aria-hidden>
      {Array.from({ length: blocks }, (_, i) => (
        <i key={i} className={`rounded-[3px] ${i < on - 1 ? "bg-lime" : i === on - 1 ? `bg-lime ${live ? "blink" : ""}` : "bg-s3"}`} />
      ))}
      {amm !== undefined && amm >= 0 && amm <= 1 && (
        <span className="absolute -bottom-[5px] -top-[5px] w-[2px] -translate-x-1/2 rounded-[1px] bg-fg" style={{ left: `${amm * 100}%` }} />
      )}
    </div>
  );
}

/** The small version in book rows: twelve blocks of distance left to the floor. */
export function MiniBar({ remaining, tone = "mut" }: { remaining: number; tone?: "mut" | "lime" | "dim" }) {
  const on = Math.round(Math.max(0, Math.min(1, remaining)) * 12);
  const lit = tone === "lime" ? "bg-lime" : tone === "dim" ? "bg-s4" : "bg-mut";
  return (
    <div className="grid h-3 w-full max-w-[144px] grid-cols-12 gap-[2px]" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <i key={i} className={`rounded-[2px] ${i < on ? lit : "bg-s3"}`} />
      ))}
    </div>
  );
}
