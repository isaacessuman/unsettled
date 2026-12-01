/** Seismograph mark: a flat line, one tremor, resolving into a lowercase u. */
export function Mark({ className = "size-7", draw = false }: { className?: string; draw?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path
        d="M3 17h6l2.6-10 3.2 18 2.7-12v4.5a4.5 4.5 0 0 0 9 0V10"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray={draw ? 1 : undefined}
        className={draw ? "animate-draw" : undefined}
        style={draw ? { strokeDashoffset: 1 } : undefined}
      />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2">
      <Mark className="size-7 text-signal" />
      <span className="text-[17px] font-semibold tracking-tight text-bone">unsettled</span>
    </span>
  );
}
