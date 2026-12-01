"use client";
import Link from "next/link";
import { motion } from "motion/react";
import { useMarket } from "@/lib/store";
import { fmtUsd, fundingRatePct, hedgePlan, hedgeScenario, markBps } from "@/lib/math";
import { Num, Stat, Usd } from "./ui";
import { SeismoLine } from "./SeismoLine";

const fade = (i: number) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.08 * i, duration: 0.5, ease: [0.22, 1, 0.36, 1] as const } });

// Worked example: $10k LP, ±10% range, FEAR30 at 80 moving to 100.
const EXAMPLE = (() => {
  const plan = hedgePlan(10_000, 10, 8_000, 3_334);
  const s = hedgeScenario(10_000, 10, plan, 1.0);
  return { contracts: plan.contracts, lp: s.lp, hedge: s.hedge };
})();

export function Landing() {
  const { snap, history } = useMarket();
  const idx = snap?.index;
  const perp = snap?.perp;
  const mark = idx && perp ? markBps(perp, idx.emaBps) : null;
  const first = history[0];
  const change = idx && first ? (idx.emaBps - first.ema) / 100 : null;

  return (
    <div>
      {/* Hero */}
      <section className="paper relative overflow-hidden border-b border-graphite/70">
        <div className="mx-auto grid max-w-[1400px] gap-10 px-4 pb-14 pt-14 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pb-20 lg:pt-20">
          <div>
            <motion.p {...fade(0)} className="mb-5 inline-flex items-center gap-2 rounded-full border border-graphite bg-panel px-3 py-1 text-xs text-muted">
              <span className="size-1.5 rounded-full bg-signal" /> Live on a mainnet fork · Solana Perps &amp; Prediction Markets
            </motion.p>
            <motion.h1 {...fade(1)} className="max-w-xl text-[44px] font-semibold leading-[1.02] tracking-[-0.035em] sm:text-6xl">
              Insurance for when Solana goes wild.
            </motion.h1>
            <motion.p {...fade(2)} className="mt-5 max-w-lg text-[17px] leading-relaxed text-muted">
              If you provide liquidity on Solana, you lose money when SOL swings. <span className="text-bone">FEAR30</span> rises when the market
              expects bigger swings. Go long FEAR30 and the hedge pays when your LP hurts.
            </motion.p>
            <motion.div {...fade(3)} className="mt-8 flex flex-wrap gap-3">
              <Link href="/hedge" className="rounded-xl bg-signal px-5 py-3 text-sm font-semibold text-ink transition hover:brightness-110">
                Hedge my LP
              </Link>
              <Link href="/trade" className="rounded-xl border border-graphite px-5 py-3 text-sm font-semibold text-bone transition hover:border-bone/30 hover:bg-raise">
                Trade FEAR30
              </Link>
            </motion.div>
            <motion.div {...fade(4)} className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-faint">
              <span>Built on</span>
              {["Solana", "PREDICT pm-AMM", "Pyth", "USDC"].map((b) => (
                <span key={b} className="rounded-md border border-graphite px-2 py-1 text-muted">{b}</span>
              ))}
            </motion.div>
          </div>

          <motion.div {...fade(2)} className="relative rounded-3xl border border-graphite bg-panel/80 p-6 backdrop-blur">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs uppercase tracking-[0.12em] text-faint">FEAR30 · SOL 30-day implied volatility</p>
                <div className="mt-2 flex items-baseline gap-3">
                  <Num value={idx ? idx.emaBps / 100 : null} className="text-6xl font-medium tracking-tight text-bone sm:text-7xl" />
                  {change !== null && first && (
                    <span className={`num text-sm ${change >= 0 ? "text-signal" : "text-alert"}`} title="Change in smoothed FEAR30 over the history shown">
                      {change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(2)}
                      <span className="ml-1.5 text-faint">since {new Date(first.time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-muted">
                  Annualised %, smoothed. Raw reading <Num value={idx ? idx.fear30Bps / 100 : null} className="text-bone" />
                </p>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${snap?.stale ? "bg-graphite text-muted" : "bg-signal/15 text-signal"}`}>
                {snap?.stale ? "Stale" : "Live"}
              </span>
            </div>
            <SeismoLine points={history} className="mt-4 h-40 w-full" />
            <div className="mt-4 grid grid-cols-3 gap-4 border-t border-graphite pt-4">
              <Stat label="SOL (Pyth)">
                <Usd micro={snap?.spotMicro} />
              </Stat>
              <Stat label="Perp mark">
                <Num value={mark ? mark / 100 : null} />
              </Stat>
              <Stat label="Funding / day" hint="Share of position value. Positive means longs pay shorts.">
                <Num value={idx && perp ? fundingRatePct(perp, idx.emaBps) : null} dp={3} suffix="%" />
              </Stat>
            </div>
          </motion.div>
        </div>
      </section>

      {/* How it works */}
      <section className="mx-auto max-w-[1400px] px-4 py-16 sm:px-6">
        <h2 className="max-w-2xl text-3xl font-semibold tracking-tight">A volatility market built only from on-chain parts.</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {[
            {
              k: "01",
              t: "Read fear from prediction markets",
              b: "We run ladders of PREDICT pm-AMM markets: “Will SOL be below $K on date T?”. Their prices imply how far traders expect SOL to move. We turn that into one number, FEAR30, every few seconds.",
            },
            {
              k: "02",
              t: "Settle by Pyth, not by a person",
              b: "Each ladder market resolves itself from the Pyth SOL/USD price at expiry. Anyone can trigger it; nobody can choose the answer. That fixes the pm-AMM's known gap: creator-resolved markets.",
            },
            {
              k: "03",
              t: "Trade it on an order book",
              b: "FEAR30 trades as a perpetual on a fully on-chain order book with 3× margin, funding toward the index, insured liquidations, and an exit that still works if the index ever goes stale.",
            },
          ].map((c) => (
            <div key={c.k} className="rounded-2xl border border-graphite bg-panel p-6">
              <span className="num text-xs text-signal">{c.k}</span>
              <h3 className="mt-3 text-lg font-semibold">{c.t}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{c.b}</p>
            </div>
          ))}
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-4">
          <div className="rounded-2xl border border-graphite bg-panel p-5">
            <Stat label="Markets behind FEAR30">
              <span className="num">{idx?.strikesUsed ?? "—"}</span> <span className="text-muted">strikes, {idx?.laddersUsed ?? "—"} expiries</span>
            </Stat>
          </div>
          <div className="rounded-2xl border border-graphite bg-panel p-5">
            <Stat label="Ladder liquidity" hint="Money in the pm-AMM pools behind the index. It also caps perp open interest.">
              <Usd micro={idx?.depthMicro} dp={0} />
            </Stat>
          </div>
          <div className="rounded-2xl border border-graphite bg-panel p-5">
            <Stat label="Open interest">
              <span className="num">{perp ? perp.openInterest.toLocaleString() : "—"}</span> <span className="text-muted">contracts</span>
            </Stat>
          </div>
          <div className="rounded-2xl border border-graphite bg-panel p-5">
            <Stat label="Insurance fund">
              <Usd micro={perp?.insurance} />
            </Stat>
          </div>
        </div>
      </section>

      {/* LP pitch */}
      <section className="border-t border-graphite/70">
        <div className="mx-auto grid max-w-[1400px] items-center gap-10 px-4 py-16 sm:px-6 lg:grid-cols-2">
          <div>
            <p className="text-xs uppercase tracking-[0.12em] text-signal">For liquidity providers</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight">Your LP is a bet that SOL stays calm. Now you can hedge it.</h2>
            <p className="mt-4 max-w-lg leading-relaxed text-muted">
              An AMM position earns fees but quietly loses value when price swings, and loses more the tighter its range. Tell us your position
              size and range. We size a FEAR30 long that pays roughly what extra volatility would cost you, and open it in one transaction.
            </p>
            <Link href="/hedge" className="mt-6 inline-block rounded-xl bg-signal px-5 py-3 text-sm font-semibold text-ink hover:brightness-110">
              Size my hedge
            </Link>
          </div>
          <div className="rounded-2xl border border-graphite bg-panel p-6 text-sm">
            <div className="grid grid-cols-[1fr_auto] gap-y-3">
              <span className="text-muted">$10,000 SOL-USDC LP, ±10% range</span>
              <span />
              <span className="text-muted">If 30-day vol jumps 20 points</span>
              <span className="num text-alert">LP loses ≈ {fmtUsd(Math.abs(EXAMPLE.lp), 0)} more</span>
              <span className="text-muted">FEAR30 long ({EXAMPLE.contracts.toLocaleString()} contracts)</span>
              <span className="num text-signal">pays ≈ +{fmtUsd(EXAMPLE.hedge, 0)}</span>
            </div>
            <p className="mt-4 border-t border-graphite pt-4 text-xs leading-relaxed text-faint">
              Illustration at 80% vol. The hedge tracks implied volatility; your LP loses to realised volatility. They move together but aren&apos;t identical.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
