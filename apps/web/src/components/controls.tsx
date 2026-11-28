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
      <div className="flex rounded-[var(--radius-control)] border border-line bg-shoal p-0.5">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={String(o.value)}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(o.value)}
              className={`num h-9 flex-1 rounded-[6px] px-2 text-[13px] font-medium transition-colors ${
                active ? "bg-reef text-foam shadow-[inset_0_0_0_1px_var(--color-line-strong)]" : "text-mist hover:text-foam"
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
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-medium text-foam">
          {label}
        </label>
        {description && <p className="text-[13px] text-mist">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors ${
          checked ? "border-moon/60 bg-moon/85" : "border-line-strong bg-shoal"
        }`}
      >
        <span
          className={`inline-block size-4.5 rounded-full shadow transition-transform duration-200 ${
            checked ? "translate-x-[19px] bg-moon-ink" : "translate-x-[3px] bg-mist"
          }`}
        />
      </button>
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
          className="num min-w-0 flex-1 bg-transparent text-[16px] font-medium text-foam outline-none placeholder:text-haze"
          placeholder="0.00"
        />
        {suffix && <span className="shrink-0 text-sm text-mist">{suffix}</span>}
      </div>
      {(error || hint) && (
        <p id={`${fid}-d`} className={`mt-1 text-[12.5px] ${error ? "text-bad" : "text-mist"}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}
