"use client";
import Link from "next/link";
import { motion } from "motion/react";
import { useMarket } from "@/lib/store";
import { fmtUsd, fundingRatePct, hedgePlan, hedgeScenario, markBps } from "@/lib/math";
import { Num, Usd } from "./ui";
import { SeismoLine } from "./SeismoLine";
import { PageHero, SectionHead } from "./PageHero";
import { Tooltip } from "./Tooltip";
import { NETWORK_LABEL } from "@/lib/config";

const fade = (i: number) => ({ initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.08 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } });

// Worked example: $10k LP, ±10% range, FEAR30 at 80 moving to 100.
const EXAMPLE = (() => {
  const plan = hedgePlan(10_000, 10, 8_000, 3_334);
  const s = hedgeScenario(10_000, 10, plan, 1.0);
  return { contracts: plan.contracts, lp: s.lp, hedge: s.hedge };
})();

const STEPS = [
  {
    t: "Read fear from prediction markets",
    b: "We run ladders of PREDICT pm-AMM markets: “Will SOL be below $K on date T?”. Their prices imply how far traders expect SOL to move. We turn that into one number, FEAR30, every few seconds.",
    icon: <path d="M4 18V12M9 18V8M14 18V11M19 18V5" />,
  },
  {
    t: "Settle by Pyth, not by a person",
    b: "Each ladder market resolves itself from the Pyth SOL/USD price at expiry. Anyone can trigger it; nobody can choose the answer. That fixes the pm-AMM's known gap: creator-resolved markets.",
    icon: <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3zM9 12l2 2 4-4" />,
  },
  {
    t: "Trade it on an order book",
    b: "FEAR30 trades as a perpetual on a fully on-chain order book with 3× margin, funding toward the index, insured liquidations, and an exit that still works if the index ever goes stale.",
    icon: <path d="M4 7h10M4 12h16M4 17h7M17 4v6M20 14v6" />,
  },
];

export function Landing() {
  const { snap, history } = useMarket();
  const idx = snap?.index;
  const perp = snap?.perp;
  const mark = idx && perp ? markBps(perp, idx.emaBps) : null;
  const first = history[0];
  const change = idx && first ? (idx.emaBps - first.ema) / 100 : null;

  const indexCard = (
    <motion.div {...fade(3)} className="glass rounded-3xl border border-graphite/80 p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-sm font-medium">
            FEAR30 index
            <span className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${snap?.stale ? "border-graphite text-muted" : "border-signal/40 text-signal"}`}>
              {snap?.stale ? "Stale" : "Live"}
            </span>
          </p>
          <p className="mt-0.5 text-xs text-faint">SOL 30-day implied volatility, annualised</p>
        </div>
        {change !== null && first && (
          <span className={`num rounded-lg px-2 py-1 text-xs ${change >= 0 ? "bg-signal/10 text-signal" : "bg-alert/10 text-alert"}`}>
            {change >= 0 ? "+" : "−"}
            {Math.abs(change).toFixed(2)} since {new Date(first.time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        )}
      </div>
      <Num value={idx ? idx.emaBps / 100 : null} className="mt-4 block text-[64px] font-medium leading-none tracking-[-0.04em] text-bone sm:text-[76px]" />
      <p className="mt-2 text-xs text-muted">
        Smoothed. Raw reading <Num value={idx ? idx.fear30Bps / 100 : null} className="text-bone" />
      </p>
      <SeismoLine points={history} className="mt-5 h-32 w-full" />
      <div className="mt-5 grid grid-cols-3 divide-x divide-graphite border-t border-graphite pt-4">
        <div className="pr-3">
          <p className="text-[11px] text-faint">SOL (Pyth)</p>
          <Usd micro={snap?.spotMicro} className="mt-1 block text-lg" />
        </div>
        <div className="px-3">
          <p className="text-[11px] text-faint">Perp mark</p>
          <Num value={mark ? mark / 100 : null} className="mt-1 block text-lg" />
        </div>
        <div className="pl-3">
          <p className="flex items-center gap-1 text-[11px] text-faint">
            Funding / day <Tooltip text="Share of position value. Positive means longs pay shorts." />
          </p>
          <Num value={idx && perp ? fundingRatePct(perp, idx.emaBps) : null} dp={3} suffix="%" className="mt-1 block text-lg" />
        </div>
      </div>
    </motion.div>
  );

  return (
    <div>
      <PageHero
        art="home"
        size="lg"
        eyebrow={<motion.span {...fade(0)} className="inline-flex items-center gap-2"><span className="size-1.5 rounded-full bg-signal" /> Live on Solana {NETWORK_LABEL.toLowerCase()} · Perps &amp; Prediction Markets</motion.span>}
        title={<motion.span {...fade(1)} className="block">Insurance for when Solana goes wild.</motion.span>}
        sub={
          <motion.p {...fade(2)}>
            If you provide liquidity on Solana, you lose money when SOL swings. <span className="text-bone">FEAR30</span> rises when the market expects bigger swings. Go long FEAR30 and the hedge pays when your LP hurts.
          </motion.p>
        }
        aside={indexCard}
      >
        <motion.div {...fade(3)} className="flex flex-wrap gap-3">
          <Link href="/hedge" className="group inline-flex items-center gap-2 rounded-xl bg-signal px-6 py-3.5 text-[15px] font-semibold text-ink transition hover:brightness-110">
            Hedge my LP <span className="transition group-hover:translate-x-0.5">→</span>
          </Link>
          <Link href="/trade" className="rounded-xl border border-bone/20 bg-ink/40 px-6 py-3.5 text-[15px] font-semibold text-bone backdrop-blur transition hover:border-bone/40">
            Trade FEAR30
          </Link>
        </motion.div>
      </PageHero>

      {/* How it works */}
      <section className="mx-auto max-w-[1400px] px-4 pt-20 sm:px-6">
        <SectionHead eyebrow="How it works" title="A volatility market built only from on-chain parts." />
        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {STEPS.map((c, i) => (
            <div key={c.t} className="group relative overflow-hidden rounded-2xl border border-graphite/80 bg-panel/70 p-7 transition hover:border-graphite">
              <div className="flex items-center justify-between">
                <span className="num grid size-8 place-items-center rounded-lg border border-signal/40 text-sm text-signal">{i + 1}</span>
                <svg viewBox="0 0 24 24" className="size-7 text-faint transition group-hover:text-bone" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {c.icon}
                </svg>
              </div>
              <h3 className="mt-6 text-xl font-semibold tracking-tight">{c.t}</h3>
              <p className="mt-3 text-[15px] leading-relaxed text-muted">{c.b}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Numbers as type */}
      <section className="mx-auto max-w-[1400px] px-4 pt-16 sm:px-6">
        <div className="grid grid-cols-2 gap-y-8 border-y border-graphite/70 py-10 md:grid-cols-4 md:divide-x md:divide-graphite/70">
          <BigStat label="Markets behind FEAR30" value={<span className="num">{idx?.strikesUsed ?? "—"}</span>} note={`strikes across ${idx?.laddersUsed ?? "—"} expiries`} />
          <BigStat label="Ladder liquidity" value={<Usd micro={idx?.depthMicro} dp={0} />} note="also caps perp open interest" />
          <BigStat label="Open interest" value={<span className="num">{perp ? perp.openInterest.toLocaleString() : "—"}</span>} note="contracts" />
          <BigStat label="Insurance fund" value={<Usd micro={perp?.insurance} />} note="first loss before any trader" />
        </div>
      </section>

      {/* LP pitch */}
      <section className="mx-auto grid max-w-[1400px] items-center gap-12 px-4 pt-24 sm:px-6 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <p className="eyebrow">For liquidity providers</p>
          <h2 className="display mt-4 text-[44px] sm:text-[64px]">
            Your LP is a bet that SOL stays calm. <span className="text-signal">Now you can hedge it.</span>
          </h2>
          <p className="lede mt-6 max-w-xl">
            An AMM position earns fees but quietly loses value when price swings, and loses more the tighter its range. Tell us your position size and range. We size a FEAR30 long that pays roughly what extra volatility would cost you, and open it in one transaction.
          </p>
          <Link href="/hedge" className="mt-8 inline-flex items-center gap-2 rounded-xl bg-signal px-6 py-3.5 text-[15px] font-semibold text-ink hover:brightness-110">
            Size my hedge →
          </Link>
        </div>
        <div className="glass rounded-3xl border border-graphite/80 p-6">
          <p className="text-sm text-muted">Example · $10,000 SOL-USDC LP, ±10% range</p>
          <p className="mt-1 text-xs text-faint">If 30-day volatility jumps 20 points</p>
          <div className="mt-5 space-y-2.5">
            <div className="flex items-center justify-between rounded-xl border border-graphite bg-ink/60 px-4 py-4">
              <span className="text-[15px]">LP alone</span>
              <span className="num text-2xl text-alert">−{fmtUsd(Math.abs(EXAMPLE.lp), 0)}</span>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-graphite bg-ink/60 px-4 py-4">
              <span className="text-[15px]">FEAR30 long · {EXAMPLE.contracts.toLocaleString()} contracts</span>
              <span className="num text-2xl text-signal">+{fmtUsd(EXAMPLE.hedge, 0)}</span>
            </div>
          </div>
          <p className="mt-5 text-xs leading-relaxed text-faint">
            Illustration at 80% vol. The hedge tracks implied volatility; your LP loses to realised volatility. They move together but aren&apos;t identical.
          </p>
        </div>
      </section>
    </div>
  );
}

function BigStat({ label, value, note }: { label: string; value: React.ReactNode; note: string }) {
  return (
    <div className="px-0 md:px-8 md:first:pl-0">
      <p className="text-sm text-muted">{label}</p>
      <div className="mt-2 text-[34px] font-medium leading-none tracking-[-0.03em] sm:text-[44px]">{value}</div>
      <p className="mt-2 text-xs text-faint">{note}</p>
    </div>
  );
}
