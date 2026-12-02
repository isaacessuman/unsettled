"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Mark } from "./Logo";

const COLS = [
  { h: "Product", l: [["Hedge my LP", "/hedge"], ["Trade FEAR30", "/trade"], ["Crash cover", "/cover"]] },
  { h: "Learn", l: [["Tutorial", "/tutorial"], ["How FEAR30 works", "/fear30"], ["Proof", "/proof"], ["Developers & API", "/developers"]] },
] as const;

export function Footer() {
  // The trade terminal has its own status bar instead.
  if (usePathname() === "/trade") return null;
  return (
    <footer className="relative mt-24 border-t border-graphite/70">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-signal/40 to-transparent" />
      <div className="mx-auto grid max-w-[1400px] gap-12 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div>
          <span className="flex items-center gap-2">
            <Mark className="size-7 text-signal" />
            <span className="text-[17px] font-semibold tracking-tight">unsettled</span>
          </span>
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted">Solana&apos;s fear gauge, traded on-chain. Read from prediction markets, settled by Pyth.</p>
        </div>
        {COLS.map((c) => (
          <div key={c.h}>
            <p className="eyebrow !text-faint">{c.h}</p>
            <ul className="mt-4 space-y-2.5 text-sm">
              {c.l.map(([t, h]) => (
                <li key={h}>
                  <Link href={h} className="text-bone/80 transition hover:text-signal">{t}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div>
          <p className="eyebrow !text-faint">Built on</p>
          <ul className="mt-4 space-y-2.5 text-sm text-bone/80">
            <li>Solana</li>
            <li>PREDICT pm-AMM</li>
            <li>Pyth Network</li>
            <li>USDC</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-graphite/60">
        <p className="mx-auto max-w-[1400px] px-4 py-5 text-xs text-faint sm:px-6">
          Experimental software built for the Solana Perps &amp; Prediction Markets hackathon. Not financial advice.
        </p>
      </div>
    </footer>
  );
}
