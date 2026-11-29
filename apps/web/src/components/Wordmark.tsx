/** The C wordmark: "ebb" and three lime blocks stepping down, the ebb in miniature. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden>
      <rect x="0" y="0" width="6" height="6" rx="1.5" fill="#D4FF3A" />
      <rect x="7" y="7" width="6" height="6" rx="1.5" fill="#D4FF3A" opacity=".7" />
      <rect x="14" y="14" width="6" height="6" rx="1.5" fill="#D4FF3A" opacity=".4" />
    </svg>
  );
}

export function Wordmark({ size = 28 }: { size?: number }) {
  return (
    <span className="inline-flex select-none items-end gap-1.5 font-extrabold leading-none tracking-[-0.05em] text-fg" style={{ fontSize: size }}>
      ebb
      <span style={{ marginBottom: size * 0.1 }}>
        <Mark size={Math.round(size * 0.72)} />
      </span>
    </span>
  );
}
