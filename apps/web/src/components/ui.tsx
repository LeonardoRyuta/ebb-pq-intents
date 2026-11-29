import { useState, type ReactNode } from "react";
import type { OrderStatus } from "../data/types";
import { EXPLORER_TX, shortHex } from "../lib/format";

const STATUS: Record<OrderStatus, { label: string; cls: string }> = {
  open: { label: "Open", cls: "text-ink" },
  partial: { label: "Part filled", cls: "text-ink" },
  filled: { label: "Filled", cls: "text-fix" },
  cancelled: { label: "Cancelled", cls: "text-ink-3" },
  expired: { label: "Expired", cls: "text-ink-3" },
};

/** Order status as a plain word. Only "awaiting deposit" gets a tint, because it needs the maker to act. */
export function StatusChip({ status, funded = true }: { status: OrderStatus; funded?: boolean }) {
  if (!funded && (status === "open" || status === "partial"))
    return (
      <span
        className="inline-block whitespace-nowrap bg-amber px-1.5 pt-0.5 text-[12.5px] font-bold text-ochre"
        title="The maker's vault doesn't cover the rest of this order, so solvers skip it until they deposit."
      >
        Awaiting deposit
      </span>
    );
  const s = STATUS[status];
  return <span className={`whitespace-nowrap text-[13px] font-semibold ${s.cls}`}>{s.label}</span>;
}

export function TxLink({ hash, label, className = "" }: { hash: string; label?: string; className?: string }) {
  return (
    <a
      href={EXPLORER_TX(hash)}
      target="_blank"
      rel="noreferrer"
      className={`hash link whitespace-nowrap text-ink ${className}`}
      title={`Open ${hash} in the QoreChain Dashboard explorer (set it to Testnet)`}
    >
      {label ?? shortHex(hash, 8, 6)}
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
      className="hash inline-flex items-center gap-1.5 text-ink-2 hover:text-ink"
      aria-label={`Copy ${value}`}
      title={value}
    >
      {shortHex(value, head, tail)}
      <span className="font-sans text-[11px] text-ink-3">{done ? "copied" : "copy"}</span>
    </button>
  );
}

export function Spinner({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={`animate-spin motion-reduce:animate-none ${className}`} aria-hidden>
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M8 2 a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/** Loading placeholder: faint ruled lines where the figures will be. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse bg-paper-2 motion-reduce:animate-none ${className}`} aria-hidden />;
}

/** A section heading on a sheet: the title, an optional note, and controls on the right, over a hairline. */
export function SheetHead({ title, aside, sub, id, as = "h2" }: { title: ReactNode; aside?: ReactNode; sub?: ReactNode; id?: string; as?: "h1" | "h2" }) {
  const H = as;
  return (
    <div className="flex items-end justify-between gap-4 border-b border-ink pb-2">
      <div className="min-w-0">
        <H id={id} className="sub">
          {title}
        </H>
        {sub && <p className="note mt-0.5">{sub}</p>}
      </div>
      {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
    </div>
  );
}

/** The exact ASCII the wallet will display, as a printed slip. */
export function MessageBlock({ prefix, data, className = "" }: { prefix?: string; data: string; className?: string }) {
  return (
    <pre
      className={`hash whitespace-pre-wrap break-all border border-ink-3 bg-sheet px-4 py-3 text-[12.5px] leading-[1.75] text-ink ${className}`}
    >
      {prefix && <span className="text-ink-3">{prefix}</span>}
      {prefix && "\n"}
      {data.split("\n").map((line, i) => {
        const idx = line.indexOf(":");
        return (
          <span key={i} className="block">
            {idx > 0 && i > 0 ? (
              <>
                <span className="text-ink-2">{line.slice(0, idx + 1)}</span>
                <span className="text-ink">{line.slice(idx + 1)}</span>
              </>
            ) : (
              <span className="font-medium text-ink">{line}</span>
            )}
          </span>
        );
      })}
    </pre>
  );
}
