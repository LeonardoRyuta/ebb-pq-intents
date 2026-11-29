import { useId } from "react";
import { fmtDuration } from "../lib/format";

export interface TideChartProps {
  /** price per 1 sell token, display units */
  start: number;
  floor: number;
  startTime: number;
  endTime: number;
  deadline: number;
  /** unix ms where the sounding line and the water level sit */
  nowMs: number;
  /** Reference AMM price, same units */
  market?: number;
  unit: string;
  fills?: { t: number; price: number }[];
  /** Label above the sounding figure */
  nowLabel?: string;
  height?: number;
  /** Width of the drawing in user units; wider plots keep their type at a readable size */
  viewWidth?: number;
  format?: (n: number) => string;
  className?: string;
  /** Exact value at unix second `t`. Defaults to a straight line from start to floor. */
  valueAt?: (t: number) => number;
  /**
   * Draw the value scale upside down. For a qUSD seller the price per qETH rises to a ceiling, which is the
   * worse direction for them; reversing the scale keeps "worse" downward, so the curve still ebbs to its datum.
   */
  reversed?: boolean;
  /** Caption for the value scale, e.g. "qUSD per qETH". Defaults to `unit`. */
  axisLabel?: string;
}


/** 1, 2 or 5 times a power of ten, giving about `target` divisions of `range`. */
function niceStep(range: number, target: number) {
  const raw = range / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}
const TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];

/**
 * The decay curve drawn like a tide plot on graph paper. The water stands at the price owed right now and
 * drains as the order ebbs. The floor is chart datum: the water never goes below it. "Now" is a sounding
 * line dropped to the curve and read off in italic, the way charts print depths. Fills are position fixes.
 */
export function TideChart({
  start,
  floor,
  startTime,
  endTime,
  deadline,
  nowMs,
  market,
  unit,
  fills = [],
  nowLabel = "now",
  height = 300,
  format = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 }),
  className = "",
  viewWidth = 760,
  valueAt,
  reversed = false,
  axisLabel,
}: TideChartProps) {
  const id = useId().replace(/:/g, "");
  const H = height;
  const W = viewWidth;
  const P = { l: 66, r: 14, t: 30, b: 42 };
  const right = W - P.r;
  const bottom = H - P.b;

  const span = Math.max(1, deadline - startTime);
  const lead = Math.max(3, span * 0.05);
  const x0 = startTime - lead;
  const x1 = deadline;
  const hi = Math.max(start, floor, market ?? -Infinity);
  const lo = Math.min(start, floor, market ?? Infinity);
  const pad = Math.max((hi - lo) * 0.16, Math.abs(hi) * 0.002, 1e-9);
  // Extra room on the datum side, so there is always deep water under the floor.
  const y0 = lo - pad * (reversed ? 1.1 : 1.7);
  const y1 = hi + pad * (reversed ? 1.7 : 1.1);

  const X = (t: number) => P.l + ((t - x0) / (x1 - x0)) * (right - P.l);
  const Y = (v: number) => {
    const f = (v - y0) / (y1 - y0);
    return P.t + (reversed ? f : 1 - f) * (bottom - P.t);
  };

  const nowS = nowMs / 1000;
  const priceAt = (t: number) => {
    if (t >= endTime) return floor;
    if (t <= startTime) return start;
    return valueAt ? valueAt(t) : start - (start - floor) * ((t - startTime) / (endTime - startTime));
  };
  const level = priceAt(nowS);
  const nowX = Math.min(right, Math.max(P.l, X(Math.min(nowS, x1))));
  const levelY = Y(level);
  const datumY = Y(floor);

  // Graph paper: price lines on a 1-2-5 step, time lines on a clock step.
  const pMajor = niceStep(y1 - y0, 5);
  const pMinor = pMajor / 5;
  const priceLines: { v: number; major: boolean }[] = [];
  for (let v = Math.ceil(y0 / pMinor) * pMinor; v <= y1 + 1e-9; v += pMinor) {
    priceLines.push({ v, major: Math.abs(v / pMajor - Math.round(v / pMajor)) < 1e-6 });
  }
  const tMajor = TIME_STEPS.find((s) => span / s <= 8) ?? 7200;
  const tMinor = tMajor / (tMajor % 5 === 0 ? 5 : tMajor >= 2 ? 2 : 1);
  const timeLines: { t: number; major: boolean }[] = [];
  for (let t = startTime - Math.floor(lead / tMinor) * tMinor; t <= x1 + 1e-9; t += tMinor) {
    timeLines.push({ t, major: Math.abs((t - startTime) / tMajor - Math.round((t - startTime) / tMajor)) < 1e-6 });
  }
  const timeMajors = timeLines.filter((l) => l.major && l.t >= startTime);
  // The deadline gets its own label under the right edge, so a tick that lands on it isn't repeated.
  const deadlineLabelW = `deadline +${fmtDuration(deadline - startTime)}`.length * 7.2 + 24;
  const tickLabels = timeMajors.filter((l) => X(l.t) < right - deadlineLabelW);
  const priceMajors = priceLines.filter((l) => l.major);
  const pDigits = pMajor >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(pMajor)));
  const axisFmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: pDigits, maximumFractionDigits: pDigits });

  // Sampled, so a curve that isn't a straight line in these units (a qUSD seller's price) is drawn as it is.
  const samples = Array.from({ length: 49 }, (_, i) => startTime + ((endTime - startTime) * i) / 48);
  const curve = `M ${X(x0)} ${Y(start)} ${samples.map((t) => `L ${X(t)} ${Y(priceAt(t))}`).join(" ")} L ${X(x1)} ${datumY}`;

  // The sounding is read off beside the lead, above the waterline: up and right of the point the curve is
  // always clear while it ebbs. Near the right edge it flips to the left, where the curve is flat at datum.
  const soundText = format(level);
  const labelW = Math.max(nowLabel.length * 6.6, soundText.length * 9.6 + unit.length * 6.6 + 10);
  const flip = nowX + 12 + labelW > right;
  const lx = flip ? nowX - 10 : nowX + 10;
  const anchor = flip ? "end" : "start";
  const ly = Math.max(P.t + 34, levelY - 12);
  // The start label sits on the plateau; while the sounding reads off right beside it, the sounding says the same thing.
  const startLabelW = (format(start).length + 6) * 7.2;
  const showStart = flip || nowX - 10 > X(startTime) + startLabelW || ly - 30 > Y(start);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={`block h-auto w-full select-none ${className}`}
      role="img"
      aria-label={`Decay curve from ${format(start)} to a floor of ${format(floor)} ${unit}. Owed now: ${format(level)} ${unit}.`}
    >
      <defs>
        <clipPath id={`plot-${id}`}>
          <rect x={P.l} y={P.t} width={right - P.l} height={bottom - P.t} />
        </clipPath>
        <clipPath id={`past-${id}`}>
          <rect x="0" y="0" width={nowX} height={H} />
        </clipPath>
      </defs>

      <rect x={P.l} y={P.t} width={right - P.l} height={bottom - P.t} fill="var(--color-sheet)" />

      <g clipPath={`url(#plot-${id})`}>
        {/* water: shallow above datum, deeper below it */}
        <rect x={P.l} y={Math.min(levelY, datumY)} width={right - P.l} height={Math.max(0, datumY - levelY)} fill="var(--color-shoal)" />
        <rect x={P.l} y={datumY} width={right - P.l} height={bottom - datumY} fill="var(--color-shoal-deep)" opacity="0.7" />

        {/* graph paper, drawn over the water so the squares read through it */}
        {timeLines.map((l) => (
          <line key={`t${l.t}`} x1={X(l.t)} x2={X(l.t)} y1={P.t} y2={bottom} stroke={l.major ? "var(--color-grid-major)" : "var(--color-grid)"} strokeWidth="1" opacity={l.major ? 0.9 : 0.75} />
        ))}
        {priceLines.map((l) => (
          <line key={`p${l.v}`} x1={P.l} x2={right} y1={Y(l.v)} y2={Y(l.v)} stroke={l.major ? "var(--color-grid-major)" : "var(--color-grid)"} strokeWidth="1" opacity={l.major ? 0.9 : 0.75} />
        ))}

        {/* waterline */}
        <line x1={P.l} x2={right} y1={levelY} y2={levelY} stroke="var(--color-ink-2)" strokeWidth="1" />

        {/* market reference: a leading line */}
        {market !== undefined && (
          <line x1={P.l} x2={right} y1={Y(market)} y2={Y(market)} stroke="var(--color-ink-2)" strokeWidth="1.2" strokeDasharray="8 3 2 3" />
        )}

        {/* chart datum */}
        <line x1={P.l} x2={right} y1={datumY} y2={datumY} stroke="var(--color-ink)" strokeWidth="1.5" />

        {/* the curve: elapsed solid, still to come dashed */}
        <path d={curve} fill="none" stroke="var(--color-ink-3)" strokeWidth="1.5" strokeDasharray="5 4" />
        <path d={curve} fill="none" stroke="var(--color-ink)" strokeWidth="2.4" strokeLinejoin="round" clipPath={`url(#past-${id})`} />

        {/* floor reached */}
        <line x1={X(endTime)} x2={X(endTime)} y1={P.t} y2={bottom} stroke="var(--color-ink-3)" strokeWidth="1" strokeDasharray="2 3" />
      </g>

      {/* plot frame */}
      <rect x={P.l} y={P.t} width={right - P.l} height={bottom - P.t} fill="none" stroke="var(--color-ink)" strokeWidth="1" />

      {/* graduated neatline: alternating bars per major division, like a chart border */}
      {timeMajors.map((l, i) => {
        const xa = X(l.t);
        const xb = Math.min(right, X(l.t + tMajor));
        return i % 2 === 0 ? <rect key={`gb${l.t}`} x={xa} y={bottom} width={Math.max(0, xb - xa)} height="5" fill="var(--color-ink)" /> : null;
      })}
      <rect x={X(startTime)} y={bottom} width={right - X(startTime)} height="5" fill="none" stroke="var(--color-ink)" strokeWidth="1" />
      {priceMajors.map((l, i) => {
        const top = Math.max(P.t, Math.min(Y(l.v), Y(l.v + pMajor)));
        const end = Math.min(bottom, Math.max(Y(l.v), Y(l.v + pMajor)));
        return i % 2 === 0 ? <rect key={`gl${l.v}`} x={P.l - 5} y={top} width="5" height={Math.max(0, end - top)} fill="var(--color-ink)" /> : null;
      })}
      <rect x={P.l - 5} y={P.t} width="5" height={bottom - P.t} fill="none" stroke="var(--color-ink)" strokeWidth="1" />

      {/* price scale */}
      {priceMajors.map((l) => (
        <text key={`pl${l.v}`} x={P.l - 10} y={Y(l.v) + 4} textAnchor="end" className="fig" fontSize="12" fill="var(--color-ink-2)">
          {axisFmt(l.v)}
        </text>
      ))}
      {/* time scale */}
      {tickLabels.map((l) => (
        <text key={`tl${l.t}`} x={X(l.t)} y={bottom + 20} textAnchor={X(l.t) > right - 30 ? "end" : "middle"} className="fig" fontSize="12" fill="var(--color-ink-2)">
          {l.t === startTime ? "0" : `+${fmtDuration(l.t - startTime)}`}
        </text>
      ))}
      <text x={P.l - 5} y={P.t - 8} textAnchor="start" fontSize="11.5" fontWeight="600" fill="var(--color-ink-2)">
        {axisLabel ?? unit}
        {reversed ? ", scale reversed" : ""}
      </text>
      <text x={X(endTime)} y={P.t - 8} textAnchor={X(endTime) > right - 90 ? "end" : "middle"} fontSize="11.5" fill="var(--color-ink-2)">
        {reversed ? "ceiling reached" : "floor reached"}
      </text>
      <text x={right} y={bottom + 20} textAnchor="end" fontSize="12" fontWeight="600" fill="var(--color-ink)">
        deadline +{fmtDuration(deadline - startTime)}
      </text>
      <text x={X(startTime)} y={bottom + 36} textAnchor="middle" fontSize="11.5" fill="var(--color-ink-2)">
        signed
      </text>

      {/* labels on the plot */}
      {showStart && (
        <text x={X(startTime) + 4} y={Y(start) - 7} className="fig halo" fontSize="13" fill="var(--color-ink)">
          start {format(start)}
        </text>
      )}
      <text x={right - 6} y={datumY + 16} textAnchor="end" className="fig" fontSize="13" fontWeight="600" fill="var(--color-ink)">
        {reversed ? "ceiling" : "floor"} {format(floor)} <tspan fontStyle="italic" fontWeight="400" fill="var(--color-ink-2)">datum</tspan>
      </text>
      {market !== undefined && (
        <text x={right - 6} y={Y(market) - 6} textAnchor="end" className="fig halo" fontSize="12.5" fill="var(--color-ink-2)">
          AMM {format(market)}
        </text>
      )}

      {/* fills: position fixes on the curve */}
      {fills.map((f, i) => (
        <g key={i}>
          <circle cx={X(f.t)} cy={Y(f.price)} r="6" fill="var(--color-sheet)" stroke="var(--color-fix)" strokeWidth="1.8" />
          <circle cx={X(f.t)} cy={Y(f.price)} r="1.8" fill="var(--color-fix)" />
        </g>
      ))}

      {/* the sounding */}
      <line x1={nowX} x2={nowX} y1={P.t} y2={levelY} stroke="var(--color-magenta)" strokeWidth="1.5" />
      <path d={`M ${nowX - 3.5} ${levelY - 9} L ${nowX + 3.5} ${levelY - 9} L ${nowX + 2} ${levelY} L ${nowX - 2} ${levelY} Z`} fill="var(--color-magenta)" />
      <path d={`M ${P.l - 5} ${levelY} l -7 -4.5 v 9 Z`} fill="var(--color-magenta)" />
      <text className="halo" x={lx} y={ly - 21} textAnchor={anchor} fontSize="11.5" fontWeight="600" fill="var(--color-magenta)">
        {nowLabel}
      </text>
      <text x={lx} y={ly} textAnchor={anchor} className="fig halo" fontSize="19" fontStyle="italic" fontWeight="600" fill="var(--color-magenta)">
        {soundText}
        <tspan fontSize="12" fontStyle="normal" fontWeight="600" dx="4" fill="var(--color-ink-2)">
          {unit}
        </tspan>
      </text>
    </svg>
  );
}
