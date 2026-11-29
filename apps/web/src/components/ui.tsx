import { ArrowUpRight, ChevronDown, X } from "lucide-react";
import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from "react";
import { navigate } from "../routes";
import type { TokenSymbol } from "../data/types";
import type { BookStatus } from "../lib/orderLive";
import { EXPLORER_TX, shortHex } from "../lib/format";

/** An in-app link: a real href, client-side navigation on a plain click. */
export function Link({ to, className, children, ...rest }: { to: string; className?: string; children: ReactNode; "aria-label"?: string; "aria-current"?: "page" }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={onClick} className={className} {...rest}>
      {children}
    </a>
  );
}

const PILL: Record<BookStatus, string> = {
  open: "bg-s3 text-fg",
  filling: "bg-lime text-lime-ink",
  filled: "bg-transparent text-dim",
  "awaiting deposit": "bg-warn-bg text-warn",
  cancelled: "bg-transparent text-dim",
  expired: "bg-transparent text-dim",
};

const PILL_TIP: Partial<Record<BookStatus, string>> = {
  filling: "Part filled. Still live.",
  "awaiting deposit": "Vault doesn't cover the rest.\nSolvers skip it until a deposit.",
};

export function StatusPill({ status }: { status: BookStatus }) {
  const tip = PILL_TIP[status];
  return (
    <span className={`pill ${PILL[status]}`} data-tip={tip} data-tip-pos="right">
      {status}
    </span>
  );
}

export function TxLink({ hash, label, className = "" }: { hash: string; label?: ReactNode; className?: string }) {
  return (
    <a href={EXPLORER_TX(hash)} target="_blank" rel="noreferrer" className={`mono inline-flex items-center gap-1 text-mut hover:text-fg ${className}`} title={hash}>
      {label ?? shortHex(hash, 8, 6)}
      <ArrowUpRight className="size-3.5" aria-hidden />
    </a>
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

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-2xl bg-s1 motion-reduce:animate-none ${className}`} aria-hidden />;
}

/** The exact text the signer shows: the domain prefix, then the DATA lines. */
export function MessageBlock({ prefix, data, className = "" }: { prefix?: string; data: string; className?: string }) {
  return (
    <pre className={`mono whitespace-pre-wrap break-all rounded-xl bg-bg px-3.5 py-3 text-[12px] leading-[1.7] text-fg ${className}`}>
      {prefix && <span className="text-dim">{prefix}</span>}
      {prefix && "\n"}
      {data.split("\n").map((line, i) => {
        const idx = line.indexOf(":");
        return (
          <span key={i} className="block">
            {idx > 0 && i > 0 ? (
              <>
                <span className="text-dim">{line.slice(0, idx + 1)}</span>
                {line.slice(idx + 1)}
              </>
            ) : (
              line
            )}
          </span>
        );
      })}
    </pre>
  );
}

export function TokenIcon({ token, size = 36 }: { token: TokenSymbol; size?: number }) {
  return token === "qETH" ? (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden className="shrink-0">
      <rect width="36" height="36" rx="11" fill="#F3F3EF" />
      <path d="M18 8l6 9.5-6 3.5-6-3.5z" fill="#101010" />
      <path d="M18 22.6l6-3.5-6 8.4-6-8.4z" fill="#101010" opacity=".55" />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden className="shrink-0">
      <rect width="36" height="36" rx="11" fill="#D4FF3A" />
      <rect x="10" y="12" width="16" height="3.5" rx="1.75" fill="#141A00" />
      <rect x="10" y="20.5" width="16" height="3.5" rx="1.75" fill="#141A00" />
    </svg>
  );
}

/** Token pill. With two tokens, pressing it switches to the other one. */
export function TokenPill({ token, onSwitch }: { token: TokenSymbol; onSwitch?: () => void }) {
  const other = token === "qETH" ? "qUSD" : "qETH";
  const body = (
    <>
      <TokenIcon token={token} />
      {token}
      {onSwitch && <ChevronDown className="size-3.5 text-mut" strokeWidth={2.5} aria-hidden />}
    </>
  );
  const cls = "flex h-[52px] shrink-0 items-center gap-2.5 rounded-2xl bg-s3 pl-2 pr-4 text-[18px] font-bold";
  return onSwitch ? (
    <button type="button" onClick={onSwitch} className={`${cls} hover:bg-s4`} aria-label={`${token}. Switch to ${other}`}>
      {body}
    </button>
  ) : (
    <span className={cls}>{body}</span>
  );
}

/** Chunky segmented chips (durations, tabs). */
export function Chips<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className = "",
  size = "md",
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  className?: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`grid gap-1.5 ${className}`} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={`grid place-items-center rounded-[10px] font-bold transition-colors ${size === "sm" ? "h-8 text-[13px]" : "h-9 text-[16px]"} ${
              on ? "bg-fg text-bg" : "bg-s3 text-mut hover:text-fg"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 shrink-0 rounded-[8px] transition-colors ${checked ? "bg-lime" : "bg-s4"}`}
    >
      <span className={`absolute top-1 size-4 rounded-[5px] transition-all ${checked ? "left-5 bg-lime-ink" : "left-1 bg-mut"}`} />
    </button>
  );
}

/** A compact modal: dark card, Escape or a click outside closes it. */
export function Modal({ open, onClose, title, children, width = 440 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; width?: number }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} className="rise w-full rounded-[24px] bg-s1 p-6" style={{ maxWidth: width }}>
        <div className="mb-4 flex items-center justify-between">
          <h2 id={id} className="text-[22px] font-extrabold tracking-[-0.03em]">
            {title}
          </h2>
          <button type="button" onClick={onClose} className="grid size-9 place-items-center rounded-[10px] text-mut hover:bg-s3 hover:text-fg" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
