import { ArrowUpRight, Check, Copy, LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { OrderStatus, TokenSymbol } from "../data/types";
import { EXPLORER_TX, shortHex } from "../lib/format";

const STATUS: Record<OrderStatus, { label: string; cls: string; dot: string }> = {
  open: { label: "Open", cls: "text-tide-bright bg-tide/12 border-tide/30", dot: "bg-tide-bright" },
  partial: { label: "Partially filled", cls: "text-moon bg-moon-soft border-moon/30", dot: "bg-moon" },
  filled: { label: "Filled", cls: "text-ok bg-ok-soft border-ok/30", dot: "bg-ok" },
  cancelled: { label: "Cancelled", cls: "text-mist bg-reef border-line-strong", dot: "bg-haze" },
  expired: { label: "Expired", cls: "text-haze bg-transparent border-line", dot: "bg-line-strong" },
};

export function StatusChip({ status, funded = true }: { status: OrderStatus; funded?: boolean }) {
  const s =
    !funded && (status === "open" || status === "partial")
      ? { label: "Awaiting deposit", cls: "text-warn bg-warn-soft border-warn/45", dot: "bg-warn" }
      : STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${s.cls}`}>
      <span className={`size-1.5 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

export function TxLink({ hash, label, className = "" }: { hash: string; label?: string; className?: string }) {
  return (
    <a
      href={EXPLORER_TX(hash)}
      target="_blank"
      rel="noreferrer"
      className={`hash inline-flex items-center gap-1 text-mist underline decoration-line-strong underline-offset-4 transition-colors hover:text-foam hover:decoration-mist ${className}`}
      title={`Open ${hash} in the QoreChain Dashboard explorer (set the header to Testnet)`}
    >
      {label ?? shortHex(hash, 8, 6)}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </a>
  );
}

export function CopyHash({ value, head = 8, tail = 6 }: { value: string; head?: number; tail?: number }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
      className="hash inline-flex items-center gap-1.5 rounded px-1 text-mist hover:text-foam"
      aria-label={`Copy ${value}`}
      title={value}
    >
      {shortHex(value, head, tail)}
      {done ? <Check className="size-3.5 text-ok" aria-hidden /> : <Copy className="size-3 opacity-60" aria-hidden />}
    </button>
  );
}

const TOKEN_TINT: Record<TokenSymbol, string> = {
  qUSD: "bg-[#2a9d78]",
  qETH: "bg-[#7c8cf0]",
};

export function TokenDot({ sym, className = "size-4" }: { sym: TokenSymbol; className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-grid shrink-0 place-items-center rounded-full text-[9px] font-bold text-abyss ${TOKEN_TINT[sym]} ${className}`}
    >
      {sym === "qUSD" ? "$" : "Ξ"}
    </span>
  );
}

export function Spinner({ className = "size-4" }: { className?: string }) {
  return <LoaderCircle className={`animate-spin motion-reduce:animate-none ${className}`} aria-hidden />;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-md bg-reef/70 motion-reduce:animate-none ${className}`} aria-hidden />;
}

export function PanelHead({ title, aside, sub }: { title: ReactNode; aside?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-3.5">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-foam">{title}</h2>
        {sub && <p className="mt-0.5 text-[13px] text-mist">{sub}</p>}
      </div>
      {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
    </div>
  );
}

/** A read-only block showing the exact ASCII the wallet will display. */
export function MessageBlock({ prefix, data, className = "" }: { prefix?: string; data: string; className?: string }) {
  return (
    <pre
      className={`hash whitespace-pre-wrap break-all rounded-[var(--radius-control)] border border-line bg-abyss/80 px-4 py-3 text-[12.5px] leading-[1.7] text-foam ${className}`}
    >
      {prefix && <span className="text-haze">{prefix}</span>}
      {prefix && "\n"}
      {data.split("\n").map((line, i) => {
        const idx = line.indexOf(":");
        return (
          <span key={i} className="block">
            {idx > 0 && i > 0 ? (
              <>
                <span className="text-mist">{line.slice(0, idx + 1)}</span>
                <span className="text-foam">{line.slice(idx + 1)}</span>
              </>
            ) : (
              <span className="font-semibold text-moon">{line}</span>
            )}
          </span>
        );
      })}
    </pre>
  );
}
