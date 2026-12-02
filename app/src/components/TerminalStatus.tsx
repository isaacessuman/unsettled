"use client";
import { useMarket } from "@/lib/store";
import { IS_LOCAL, PROGRAM_ID } from "@/lib/config";
import { fmtMicro, fundingRatePct, shortKey } from "@/lib/math";

/** Bottom status strip for the trade terminal: is everything live, and the headline numbers. */
export function TerminalStatus({ arcadeOpen, onArcade }: { arcadeOpen?: boolean; onArcade?: () => void }) {
  const { snap, error } = useMarket();
  const idx = snap?.index;
  const perp = snap?.perp;
  const ago = snap && idx ? Math.max(0, snap.now - idx.updatedTs) : null;
  const ok = !error && !snap?.stale && !!snap;
  const fund = idx && perp ? fundingRatePct(perp, idx.emaBps) : null;
  const items: [string, React.ReactNode][] = [
    ["Network", IS_LOCAL ? "Mainnet fork" : "Mainnet"],
    ["SOL", snap?.spotMicro ? fmtMicro(snap.spotMicro) : "—"],
    ["FEAR30", idx ? <span className="text-signal">{(idx.emaBps / 100).toFixed(2)}</span> : "—"],
    ["Raw", idx ? (idx.fear30Bps / 100).toFixed(2) : "—"],
    ["OI", perp ? perp.openInterest.toLocaleString() : "—"],
    ["Funding/day", fund === null ? "—" : `${fund >= 0 ? "+" : ""}${fund.toFixed(3)}%`],
    ["Insurance", perp ? fmtMicro(perp.insurance) : "—"],
    ["Index", ago === null ? "—" : ago < 60 ? `${ago}s ago` : `${Math.floor(ago / 60)}m ago`],
    ["Program", shortKey(PROGRAM_ID.toBase58())],
  ];
  return (
    <div className="sticky bottom-0 z-30 flex items-center overflow-x-auto border-t border-graphite bg-ink font-mono text-[11px] [scrollbar-width:none]">
      <span className={`flex shrink-0 items-center gap-2 border-r border-graphite px-4 py-2 uppercase tracking-[0.08em] ${ok ? "text-signal" : "text-alert"}`}>
        <span className={`size-1.5 rounded-full ${ok ? "animate-pulse bg-signal" : "bg-alert"}`} />
        {error ? "Offline" : snap?.stale ? "Stale" : snap ? "Live" : "Connecting"}
      </span>
      {items.map(([k, v]) => (
        <span key={k} className="flex shrink-0 items-center gap-2 border-r border-graphite px-4 py-2">
          <span className="uppercase tracking-[0.08em] text-faint">{k}</span>
          <span className="text-bone">{v}</span>
        </span>
      ))}
      {onArcade && (
        <button
          onClick={onArcade}
          aria-pressed={arcadeOpen}
          className={`ml-auto flex shrink-0 items-center gap-2 border-l border-graphite px-4 py-2 uppercase tracking-[0.12em] transition ${arcadeOpen ? "bg-signal text-ink" : "text-signal hover:bg-signal/10"}`}
        >
          <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
            <rect x="1.5" y="4.5" width="13" height="7.5" rx="3" />
            <path d="M5 7v3M3.5 8.5h3M10.5 8h.01M12 9.5h.01" />
          </svg>
          Arcade
        </button>
      )}
    </div>
  );
}
