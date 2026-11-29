import { useId, type ReactNode } from "react";

export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  hideLabel,
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (v: T) => void;
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className="min-w-0">
      <span id={id} className={hideLabel ? "sr-only" : "label mb-1.5 block"}>
        {label}
      </span>
      <div className="flex divide-x divide-ink-3 border border-ink-3 bg-sheet">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(o.value)}
              className={`h-9 flex-1 px-2 pt-0.5 text-[13.5px] font-semibold transition-colors ${
                active ? "bg-ink text-paper" : "text-ink-2 hover:bg-paper-2 hover:text-ink"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** A blank in a written sentence: an underlined figure that grows with what's written in it. */
export function Blank({
  label,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <input
      aria-label={label}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      value={value}
      placeholder="0.00"
      onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
      style={{ width: `${Math.max(3, value.length) + 0.6}ch` }}
      className={`fig -mb-1 inline-block border-b-2 bg-transparent px-0.5 text-center font-semibold text-ink outline-none placeholder:text-ink-3 focus:bg-sheet ${
        invalid ? "border-red" : "border-ink-3 focus:border-ink"
      }`}
    />
  );
}

/** A word in a sentence that swaps to its alternative when pressed, e.g. the token. */
export function SwapWord({ value, other, onSwap, label }: { value: string; other: string; onSwap: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onSwap}
      className="text-ink underline decoration-ink-3 decoration-dotted decoration-2 underline-offset-[6px] hover:decoration-ink"
      title={`${label}: switch to ${other}`}
      aria-label={`${label}: ${value}. Switch to ${other}`}
    >
      {value}
    </button>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`mt-px grid size-5 shrink-0 place-items-center border ${checked ? "border-ink bg-ink" : "border-ink-3 bg-sheet"}`}
      >
        {checked && (
          <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
            <path d="M2 6.5 L5 9 L10 3" fill="none" stroke="var(--color-paper)" strokeWidth="1.8" />
          </svg>
        )}
      </button>
      <div>
        <label htmlFor={id} className="cursor-pointer text-[14px] font-semibold text-ink">
          {label}
        </label>
        {description && <p className="note">{description}</p>}
      </div>
    </div>
  );
}

export function AmountField({
  label,
  value,
  onChange,
  suffix,
  hint,
  error,
  id,
  autoFocus,
}: {
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  suffix?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  id?: string;
  autoFocus?: boolean;
}) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className="min-w-0">
      <label htmlFor={fid} className="label mb-1.5 block">
        {label}
      </label>
      <div className="field flex h-11 items-center gap-2 px-3" data-invalid={!!error}>
        <input
          id={fid}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
          aria-invalid={!!error}
          aria-describedby={error || hint ? `${fid}-d` : undefined}
          className="fig min-w-0 flex-1 bg-transparent text-[18px] font-medium text-ink outline-none placeholder:text-ink-3"
          placeholder="0.00"
        />
        {suffix && <span className="shrink-0 text-[13px] font-semibold text-ink-2">{suffix}</span>}
      </div>
      {(error || hint) && (
        <p id={`${fid}-d`} className={`mt-1 text-[12.5px] ${error ? "font-semibold text-red" : "text-ink-2"}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
