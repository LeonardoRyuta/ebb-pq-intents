import { useId } from "react";
import { fmtDuration } from "../lib/format";

export interface TideChartProps {
  /** price per 1 sell token, display units */
  start: number;
  floor: number;
  startTime: number;
  endTime: number;
  deadline: number;
  /** unix ms where the "now" marker and the water level sit */
  nowMs: number;
  /** Reference AMM price, same units */
  market?: number;
  unit: string;
  fills?: { t: number; price: number }[];
  /** Label for the "now" pill */
  nowLabel?: string;
  height?: number;
  format?: (n: number) => string;
  className?: string;
}

const W = 760;

/**
 * The decay curve as a tide: the water surface sits at the price owed right now and ebbs
 * from the start price to the maker's floor. Above the waterline is price already given up.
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
}: TideChartProps) {
  const id = useId().replace(/:/g, "");
  const H = height;
  const P = { l: 14, r: 14, t: 34, b: 34 };
  const span = Math.max(1, deadline - startTime);
  const lead = Math.max(4, span * 0.06);
  const x0 = startTime - lead;
  const x1 = deadline;
  const hi = Math.max(start, market ?? -Infinity);
  const lo = Math.min(floor, market ?? Infinity);
  const pad = Math.max((hi - lo) * 0.18, hi * 0.002);
  const y0 = lo - pad * 2.4; // deep water below the floor, so low tide still reads as water
  const y1 = hi + pad * 0.9;

  const X = (t: number) => P.l + ((t - x0) / (x1 - x0)) * (W - P.l - P.r);
  const Y = (v: number) => P.t + (1 - (v - y0) / (y1 - y0)) * (H - P.t - P.b);

  const nowS = nowMs / 1000;
  const priceAt = (t: number) => {
    if (t >= endTime) return floor;
    if (t <= startTime) return start;
    return start - (start - floor) * ((t - startTime) / (endTime - startTime));
  };
  const level = priceAt(nowS);
  const nowX = Math.min(W - P.r, Math.max(P.l, X(Math.min(nowS, x1))));
  const levelY = Y(level);
  const bottom = H - P.b;

  const curve = `M ${X(x0)} ${Y(start)} L ${X(startTime)} ${Y(start)} L ${X(endTime)} ${Y(floor)} L ${X(x1)} ${Y(floor)}`;

  // Wavy waterline, wider than the chart so the swell can slide sideways.
  const amp = 3.2;
  const wl = 48;
  let wave = `M ${-60} ${levelY}`;
  for (let x = -60; x <= W + 60; x += wl / 2) {
    const up = Math.round(x / (wl / 2)) % 2 === 0;
    wave += ` Q ${x + wl / 4} ${levelY + (up ? -amp : amp)} ${x + wl / 2} ${levelY}`;
  }
  wave += ` L ${W + 60} ${bottom} L -60 ${bottom} Z`;

  const ticks: { t: number; label: string; sub: string }[] = [
    { t: startTime, label: "start", sub: "+0s" },
    { t: endTime, label: "floor reached", sub: `+${fmtDuration(endTime - startTime)}` },
    { t: deadline, label: "deadline", sub: `+${fmtDuration(deadline - startTime)}` },
  ];

  const pillW = Math.max(96, (nowLabel.length + format(level).length) * 7.4 + 34);
  const pillX = Math.min(W - P.r - pillW, Math.max(P.l, nowX - pillW / 2));

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={`block h-auto w-full ${className}`}
      role="img"
      aria-label={`Decay curve from ${format(start)} to a floor of ${format(floor)} ${unit}. Owed now: ${format(level)}.`}
    >
      <defs>
        <linearGradient id={`water-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--color-tide)" stopOpacity="0.55" />
          <stop offset="35%" stopColor="var(--color-tide)" stopOpacity="0.26" />
          <stop offset="100%" stopColor="var(--color-tide-deep)" stopOpacity="0.12" />
        </linearGradient>
        <clipPath id={`clip-${id}`}>
          <rect x={P.l} y={P.t - 6} width={W - P.l - P.r} height={bottom - P.t + 6} rx="6" />
        </clipPath>
      </defs>

      {/* horizontal guides */}
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1={P.l} x2={W - P.r} y1={P.t + f * (bottom - P.t)} y2={P.t + f * (bottom - P.t)} stroke="var(--color-line)" strokeDasharray="2 5" />
      ))}

      <g clipPath={`url(#clip-${id})`}>
        <g className="swell">
          <path d={wave} fill={`url(#water-${id})`} />
          <path d={wave.split(" L ")[0]} fill="none" stroke="var(--color-tide-bright)" strokeOpacity="0.85" strokeWidth="1.6" />
        </g>
      </g>

      {/* floor */}
      <line x1={P.l} x2={W - P.r} y1={Y(floor)} y2={Y(floor)} stroke="var(--color-bad)" strokeOpacity="0.55" strokeDasharray="5 5" />
      <text x={W - P.r - 4} y={Y(floor) + 15} textAnchor="end" className="num" fontSize="11.5" fill="var(--color-bad)" fillOpacity="0.9">
        floor {format(floor)}
      </text>

      {/* market reference */}
      {market !== undefined && (
        <>
          <line x1={P.l} x2={W - P.r} y1={Y(market)} y2={Y(market)} stroke="var(--color-mist)" strokeOpacity="0.6" strokeDasharray="1 4" strokeWidth="1.5" />
          <text x={P.l + 6} y={Y(market) - 6} className="num" fontSize="11.5" fill="var(--color-mist)">
            AMM {format(market)}
          </text>
        </>
      )}

      {/* the curve: future dashed, elapsed solid */}
      <path d={curve} fill="none" stroke="var(--color-mist)" strokeOpacity="0.55" strokeWidth="1.5" strokeDasharray="4 4" />
      <clipPath id={`past-${id}`}>
        <rect x="0" y="0" width={nowX} height={H} />
      </clipPath>
      <path d={curve} fill="none" stroke="var(--color-foam)" strokeWidth="2.2" clipPath={`url(#past-${id})`} strokeLinejoin="round" />
      <text x={X(startTime) + 6} y={Y(start) - 8} className="num" fontSize="11.5" fill="var(--color-foam)" fillOpacity="0.8">
        start {format(start)}
      </text>

      {fills.map((f, i) => (
        <circle key={i} cx={X(f.t)} cy={Y(f.price)} r="4.5" fill="var(--color-ok)" stroke="var(--color-abyss)" strokeWidth="2" />
      ))}

      {/* now */}
      <line x1={nowX} x2={nowX} y1={P.t - 4} y2={bottom} stroke="var(--color-moon)" strokeWidth="1.5" />
      <circle cx={nowX} cy={levelY} r="5" fill="var(--color-moon)" stroke="var(--color-abyss)" strokeWidth="2.5" />
      <g transform={`translate(${pillX}, 4)`}>
        <rect width={pillW} height="22" rx="11" fill="var(--color-moon)" />
        <text x={pillW / 2} y="15" textAnchor="middle" className="num" fontSize="12" fontWeight="600" fill="var(--color-moon-ink)">
          {nowLabel} · {format(level)}
        </text>
      </g>

      {/* time axis */}
      {ticks.map((tk, i) => {
        const x = X(tk.t);
        const anchor = i === ticks.length - 1 ? "end" : i === 0 ? "start" : "middle";
        return (
          <g key={tk.label}>
            <line x1={x} x2={x} y1={bottom} y2={bottom + 5} stroke="var(--color-line-strong)" />
            <text x={x + (anchor === "start" ? -2 : 0)} y={bottom + 19} textAnchor={anchor} fontSize="11.5" fill="var(--color-mist)">
              {tk.label} <tspan fill="var(--color-haze)">{tk.sub}</tspan>
            </text>
          </g>
        );
      })}
    </svg>
  );
}
