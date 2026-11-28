import { useEffect, useRef } from "react";
import { onPulse, type PulseKind } from "../lib/pulse";

/**
 * The background: a skewed 2-D lattice (two basis vectors, like the q-ary lattices under ML-DSA).
 * It is drawn once per resize. Signing, fills and refusals send a ripple through nearby nodes.
 */
const B1 = { x: 62, y: 10 };
const B2 = { x: 19, y: 57 };
const COLORS: Record<PulseKind, [number, number, number]> = {
  sign: [242, 198, 96],
  fill: [108, 182, 245],
  refuse: [255, 98, 112],
};

interface Node {
  x: number;
  y: number;
}
interface Ripple {
  cx: number;
  cy: number;
  t0: number;
  color: [number, number, number];
}

export function LatticeField() {
  const baseRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const base = baseRef.current;
    const fx = fxRef.current;
    if (!base || !fx) return;
    const bctx = base.getContext("2d");
    const fctx = fx.getContext("2d");
    if (!bctx || !fctx) return;

    let nodes: Node[] = [];
    let w = 0;
    let h = 0;
    let dpr = 1;
    const ripples: Ripple[] = [];
    let raf = 0;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const layout = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      for (const c of [base, fx]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
      }
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      nodes = [];
      const grid: (Node | undefined)[][] = [];
      const span = Math.ceil((w + h) / 40) + 4;
      for (let i = -span; i <= span; i++) {
        const row: (Node | undefined)[] = [];
        for (let j = -span; j <= span; j++) {
          const x = i * B1.x + j * B2.x;
          const y = i * B1.y + j * B2.y;
          if (x > -80 && x < w + 80 && y > -80 && y < h + 80) {
            const n = { x, y };
            nodes.push(n);
            row.push(n);
          } else row.push(undefined);
        }
        grid.push(row);
      }
      bctx.clearRect(0, 0, w, h);
      bctx.lineWidth = 1;
      bctx.strokeStyle = "rgba(120, 150, 190, 0.055)";
      bctx.beginPath();
      for (let i = 0; i < grid.length; i++) {
        const row = grid[i]!;
        for (let j = 0; j < row.length; j++) {
          const n = row[j];
          if (!n) continue;
          const right = grid[i + 1]?.[j];
          const down = row[j + 1];
          if (right) {
            bctx.moveTo(n.x, n.y);
            bctx.lineTo(right.x, right.y);
          }
          if (down) {
            bctx.moveTo(n.x, n.y);
            bctx.lineTo(down.x, down.y);
          }
        }
      }
      bctx.stroke();
      bctx.fillStyle = "rgba(150, 175, 210, 0.22)";
      for (const n of nodes) {
        bctx.beginPath();
        bctx.arc(n.x, n.y, 1.15, 0, Math.PI * 2);
        bctx.fill();
      }
    };

    const SPEED = 0.55; // px per ms
    const LIFE = 900; // ms each node glows
    const RADIUS = 300;

    const frame = () => {
      const now = performance.now();
      fctx.clearRect(0, 0, w, h);
      for (let k = ripples.length - 1; k >= 0; k--) {
        const r = ripples[k]!;
        const age = now - r.t0;
        if (age > RADIUS / SPEED + LIFE) {
          ripples.splice(k, 1);
          continue;
        }
        const [cr, cg, cb] = r.color;
        for (const n of nodes) {
          const d = Math.hypot(n.x - r.cx, n.y - r.cy);
          if (d > RADIUS) continue;
          const local = age - (reduced ? 0 : d / SPEED);
          if (local < 0 || local > LIFE) continue;
          const fall = 1 - d / RADIUS;
          const a = Math.sin((local / LIFE) * Math.PI) * fall * (reduced ? 0.5 : 0.9);
          fctx.fillStyle = `rgba(${cr},${cg},${cb},${a})`;
          fctx.beginPath();
          fctx.arc(n.x, n.y, 1.6 + 1.6 * fall, 0, Math.PI * 2);
          fctx.fill();
          if (fall > 0.55 && !reduced) {
            fctx.fillStyle = `rgba(${cr},${cg},${cb},${a * 0.12})`;
            fctx.beginPath();
            fctx.arc(n.x, n.y, 9 * fall, 0, Math.PI * 2);
            fctx.fill();
          }
        }
      }
      raf = ripples.length ? requestAnimationFrame(frame) : 0;
    };

    const nearest = (x: number, y: number) => {
      let best = nodes[0];
      let bd = Infinity;
      for (const n of nodes) {
        const d = (n.x - x) ** 2 + (n.y - y) ** 2;
        if (d < bd) {
          bd = d;
          best = n;
        }
      }
      return best;
    };

    layout();
    const off = onPulse((p) => {
      if (!nodes.length || document.hidden) return;
      const target =
        p.x !== undefined && p.y !== undefined
          ? nearest(p.x, p.y)
          : nodes[Math.floor(Math.random() * nodes.length)];
      if (!target) return;
      ripples.push({ cx: target.x, cy: target.y, t0: performance.now(), color: COLORS[p.kind] });
      if (ripples.length > 6) ripples.shift();
      if (!raf) raf = requestAnimationFrame(frame);
    });
    window.addEventListener("resize", layout);
    return () => {
      off();
      window.removeEventListener("resize", layout);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
      <canvas ref={baseRef} className="absolute inset-0" />
      <canvas ref={fxRef} className="absolute inset-0" />
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 70% 60% at 50% 38%, color-mix(in srgb, var(--color-abyss) 55%, transparent) 0%, transparent 70%), linear-gradient(to bottom, transparent 55%, color-mix(in srgb, var(--color-tide-deep) 22%, transparent) 100%)",
        }}
      />
    </div>
  );
}
