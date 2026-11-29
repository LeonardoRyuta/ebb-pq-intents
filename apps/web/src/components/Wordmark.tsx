/** Ebb's mark: the decay curve over chart datum, with the sounding line where it meets the curve. */
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path d="M2 5 H7 L16 15 H22" fill="none" stroke="var(--color-ink)" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M2 20.5 H22" stroke="var(--color-ink)" strokeWidth="2.2" />
      <path d="M11.5 1 V9.4" stroke="var(--color-magenta)" strokeWidth="1.8" />
    </svg>
  );
}

export function Wordmark({ size = 24 }: { size?: number }) {
  return (
    <span className="inline-flex select-none items-center gap-2" aria-label="Ebb">
      <Mark size={size} />
      <span className="title text-ink" style={{ fontSize: size * 1.12, lineHeight: 1 }}>
        Ebb
      </span>
    </span>
  );
}
