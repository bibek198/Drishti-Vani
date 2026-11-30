/**
 * Drishti-Vani mark: an eye (drishti, "sight") whose iris is a sound wave (vani, "voice").
 * Pure SVG; decorative (the wordmark beside it carries the accessible name).
 */
export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="16" fill="var(--dv-accent)" />
      <path
        d="M8 32c5-9 13.5-14 24-14s19 5 24 14c-5 9-13.5 14-24 14S13 41 8 32Z"
        fill="none"
        stroke="var(--dv-on-accent)"
        strokeWidth="4.5"
        strokeLinejoin="round"
      />
      <g stroke="var(--dv-on-accent)" strokeWidth="4" strokeLinecap="round">
        <path d="M24 29v6M29 25v14M35 27v10M40 30v4" />
      </g>
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex min-w-0 flex-col leading-tight">
      <span className="text-fg truncate text-xl font-extrabold tracking-[-0.02em]">
        Drishti<span className="text-accent-text">·</span>Vani
      </span>
      {!compact && (
        <span className="text-fg-secondary truncate text-sm font-medium">
          Silent visual co-pilot
        </span>
      )}
    </span>
  );
}
