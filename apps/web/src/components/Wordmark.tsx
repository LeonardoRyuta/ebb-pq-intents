/** Ebb wordmark: three receding waterlines and a tight lowercase "ebb". */
export function Wordmark({ size = 26 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none" aria-label="Ebb">
      <svg width={size * 1.05} height={size} viewBox="0 0 28 26" aria-hidden>
        <path d="M2 6.5 C 8 3.5, 14 9.5, 26 6.5" stroke="var(--color-moon)" strokeWidth="2.6" strokeLinecap="round" fill="none" />
        <path d="M5 13.5 C 10 11, 15 16, 23 13.5" stroke="var(--color-tide-bright)" strokeWidth="2.6" strokeLinecap="round" fill="none" opacity="0.9" />
        <path d="M8 20.5 C 12 18.5, 15 22.5, 20 20.5" stroke="var(--color-tide)" strokeWidth="2.6" strokeLinecap="round" fill="none" opacity="0.7" />
      </svg>
      <span
        className="font-sans font-extrabold text-foam"
        style={{ fontSize: size * 0.98, letterSpacing: "-0.045em", lineHeight: 1 }}
      >
        ebb
      </span>
    </span>
  );
}
