"use client";
import { useState } from "react";
import { useMarket } from "@/lib/store";
import { useActions } from "@/lib/actions";
import { explorerAccount, INDEX_PDA } from "@/lib/config";
import type { LadderState } from "@/lib/chain";
import { fmtMicro } from "@/lib/math";
import { Button, Card, Num, Usd } from "./ui";
import { SvivCompare } from "./SvivCompare";
import { useWalletModal } from "./WalletModal";
import { PageHero } from "./PageHero";

// Mirrors programs/unsettled/src/constants.rs
const RESOLVE_WINDOW = 60; // RESOLVE_WINDOW_SECS (push feed)
const FALLBACK_AFTER = 86_400; // FALLBACK_AFTER_SECS
const MIN_SECS_IN_INDEX = 86_400; // MIN_SECS_TO_EXPIRY

function countdown(secs: number) {
  if (secs >= 86_400) return `${(secs / 86_400).toFixed(1)} days`;
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = Math.floor(secs % 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}:${String(s).padStart(2, "0")}`;
}

const STEPS = [
  {
    t: "Ask the market",
    b: "Each ladder is a set of pm-AMM markets on one date: “Will SOL be below $K?” at several strikes under today's price.",
  },
  {
    t: "Turn prices into volatility",
    b: "If SOL follows a lognormal path, the price of “below K” pins down one volatility σ. We read the pool's own state exactly and solve for σ.",
  },
  {
    t: "Blend to 30 days",
    b: "We average each ladder's variance and interpolate between the two expiries around 30 days. That's the raw FEAR30.",
  },
  {
    t: "Smooth and protect",
    b: "Margin and liquidations use a 15-minute smoothed FEAR30, and open interest is capped by ladder liquidity, so pushing one thin pool can't move the perp.",
  },
];

export function IndexView() {
  const { snap } = useMarket();
  const idx = snap?.index;
  const now = snap?.now ?? 0;
  const live = (snap?.ladders ?? []).filter((l) => !l.settled && l.expiryTs > now);
  const pending = (snap?.ladders ?? []).filter((l) => !l.settled && l.expiryTs <= now && l.strikes.some((s) => s.created && !s.resolved));
  const usedIds = new Set(idx?.ladderIds.slice(0, idx.laddersUsed) ?? []);
  const settled = (snap?.ladders ?? []).filter((l) => l.settled).reverse();

  return (
    <div>
      <PageHero
        art="fear30"
        eyebrow="How FEAR30 works"
        title="Every number, straight from the chain."
        sub="FEAR30 is SOL's expected volatility over the next 30 days, as a yearly percentage. It's computed by a permissionless on-chain crank from the markets below. Nothing here comes from our servers."
      />
      <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
      <ol className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-graphite/80 bg-graphite/80 md:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.t} className="bg-panel p-6">
            <span className="num grid size-8 place-items-center rounded-lg border border-signal/40 text-sm text-signal">{i + 1}</span>
            <h3 className="mt-5 text-lg font-semibold tracking-tight">{s.t}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{s.b}</p>
          </li>
        ))}
      </ol>

      <div className="mt-10 border-y border-graphite/70 py-8">
        <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-6">
          <BigNum label="FEAR30 (raw)"><Num value={idx ? idx.fear30Bps / 100 : null} /></BigNum>
          <BigNum label="FEAR30 (smoothed)"><Num value={idx ? idx.emaBps / 100 : null} className="text-signal" /></BigNum>
          <BigNum label="SOL at last update"><Usd micro={idx?.spotMicro} /></BigNum>
          <BigNum label="Strikes used"><span className="num">{idx?.strikesUsed ?? "—"}</span></BigNum>
          <BigNum label="Ladder liquidity"><Usd micro={idx?.depthMicro} dp={0} /></BigNum>
          <BigNum label="Updates"><span className="num">{idx?.updateCount.toLocaleString() ?? "—"}</span></BigNum>
        </div>
        <p className="mt-6 overflow-x-auto font-mono text-[12.5px] leading-relaxed text-muted">
          P(SOL<sub>T</sub> &lt; K) = Φ(d) &nbsp;·&nbsp; d = (r<sub>no</sub> − r<sub>yes</sub>) / (L₀·√(T − t)) &nbsp;·&nbsp; σ = (d + √(d² − 2·ln(K/S))) / √τ
        </p>
      </div>

      <div className="mt-10">
        <SvivCompare />
      </div>

      {pending.length > 0 && (
        <div className="mt-8 space-y-4">
          {pending.map((l) => (
            <ResolveCard key={l.id} l={l} now={now} pythTs={snap?.pythPublishTs ?? 0} fear={idx ? idx.emaBps / 100 : null} />
          ))}
        </div>
      )}

      <div className="mt-8 space-y-5">
        {live.map((l) => (
          <LadderCard key={l.id} l={l} now={now} used={usedIds.has(l.id)} volBps={idx ? idx.ladderVolBps[idx.ladderIds.indexOf(l.id)] : undefined} spotMicro={snap?.spotMicro ?? 0} />
        ))}
        {live.length === 0 && <p className="text-sm text-faint">No live ladders.</p>}
      </div>

      {settled.length > 0 && (
        <Card title="Settled by Pyth" className="mt-8">
          <div className="divide-y divide-graphite">
            {settled.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-3 text-sm">
                <span className="num text-muted">Ladder #{l.id}</span>
                <span>{new Date(l.expiryTs * 1000).toUTCString().slice(5, 22)} UTC</span>
                <span className="num">SOL settled at {fmtMicro(l.settlePriceMicro)}</span>
                <span className="text-muted">
                  {l.strikes.filter((s) => s.pool?.winningSide === 1).length} of {l.strikes.length} strikes resolved YES
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card title="Use FEAR30 in your protocol" className="mt-8">
        <div className="grid gap-4 p-4 text-sm sm:grid-cols-[1.2fr_1fr] sm:p-5">
          <div className="space-y-2 leading-relaxed text-muted">
            <p>
              FEAR30 is a public on-chain feed. Any Solana program can read it for free, with no CPI. A lender can lower loan-to-value when implied vol spikes;
              an AMM can widen its fees before the price moves.
            </p>
            <p>
              Rust: <code className="text-bone">unsettled::feed::read_fear30(&amp;index, now, 1_800)</code> checks the owner, address and freshness for you.
              HTTP: <a href="/developers" className="underline decoration-graphite underline-offset-2 hover:text-bone">free public API</a>.
            </p>
          </div>
          <div className="space-y-2 rounded-xl border border-graphite bg-ink p-3 text-xs">
            <div className="text-faint">Index account</div>
            <a href={explorerAccount(INDEX_PDA.toBase58())} target="_blank" rel="noreferrer" className="num block break-all text-bone hover:text-signal">
              {INDEX_PDA.toBase58()}
            </a>
            <a
              href="https://github.com/isaacessuman/unsettled/blob/main/docs/FEED.md"
              target="_blank"
              rel="noreferrer"
              className="inline-block pt-1 text-signal hover:underline"
            >
              Integration guide →
            </a>
          </div>
        </div>
      </Card>
      </div>
    </div>
  );
}

/**
 * An expired ladder waiting for its Pyth settlement. Anyone can press Resolve:
 * the program accepts a Pyth SOL/USD price published in the minute after
 * expiry, or any later price once a day has passed.
 */
function ResolveCard({ l, now, pythTs, fear }: { l: LadderState; now: number; pythTs: number; fear: number | null }) {
  const { resolveLadder, connected } = useActions();
  const { open } = useWalletModal();
  const [busy, setBusy] = useState(false);
  const since = now - l.expiryTs;
  const inWindow = since <= RESOLVE_WINDOW;
  const fallback = since >= FALLBACK_AFTER;
  const priceReady = pythTs >= l.expiryTs && (inWindow ? pythTs <= l.expiryTs + RESOLVE_WINDOW : fallback);
  const open_ = l.strikes.filter((s) => s.created && !s.resolved).length;
  const run = async () => {
    setBusy(true);
    try {
      await resolveLadder(l);
    } catch {
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="relative overflow-hidden rounded-2xl border border-signal/40 bg-panel">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-signal to-transparent" />
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4 p-5">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-signal">
            <span className="size-1.5 animate-pulse rounded-full bg-signal" /> Ladder #{l.id} expired {countdown(since)} ago
          </p>
          <h3 className="mt-1.5 text-lg font-semibold">Settle it from Pyth. Anyone can.</h3>
          <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-muted">
            {open_} market{open_ === 1 ? "" : "s"} ask whether SOL ended below {l.strikes.map((s) => fmtMicro(s.strikeMicro, 0)).join(", ")}. The program reads the Pyth SOL/USD price and pays out YES or NO. No admin key, no oracle committee.
            {fear !== null && <> FEAR30 stays at <span className="num text-bone">{fear.toFixed(2)}</span>: it only reads ladders with more than a day left, so a settlement never jolts the index.</>}
          </p>
        </div>
        <div className="w-full space-y-2 sm:w-64">
          {!connected ? (
            <Button className="w-full" onClick={open}>Connect wallet to resolve</Button>
          ) : (
            <Button className="w-full" disabled={busy || !priceReady} onClick={run}>
              {busy ? "Settling…" : "Resolve with Pyth"}
            </Button>
          )}
          <p className="text-center text-[11.5px] text-faint">
            {inWindow
              ? priceReady
                ? `Settlement window closes in ${countdown(RESOLVE_WINDOW - since)}`
                : "Waiting for the first Pyth price after expiry…"
              : fallback
                ? "Any Pyth price after expiry is accepted now"
                : `1-minute window passed. Open to any later price in ${countdown(FALLBACK_AFTER - since)}`}
          </p>
        </div>
      </div>
    </section>
  );
}

function LadderCard({ l, now, used, volBps, spotMicro }: { l: LadderState; now: number; used: boolean; volBps?: number; spotMicro: number }) {
  const left = l.expiryTs - now;
  const short = left < MIN_SECS_IN_INDEX;
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-x-3">
          <span className="text-bone">Ladder #{l.id}</span>
          <span>expires {new Date(l.expiryTs * 1000).toUTCString().slice(5, 22)} UTC</span>
          <span className={`num ${short ? "text-signal" : ""}`}>({short ? `in ${countdown(left)}` : countdown(left)})</span>
        </span>
      }
      right={
        used ? (
          <span className="rounded-full bg-signal/15 px-2 py-0.5 text-[11px] font-medium text-signal">
            In FEAR30{volBps ? ` · ${(volBps / 100).toFixed(2)}` : ""}
          </span>
        ) : short ? (
          <span className="rounded-full bg-graphite px-2 py-0.5 text-[11px] text-muted">Under 1 day left · not in FEAR30</span>
        ) : (
          <span className="rounded-full bg-graphite px-2 py-0.5 text-[11px] text-muted">Not used</span>
        )
      }
    >
      <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead className="text-[10.5px] uppercase tracking-[0.08em] text-faint">
              <tr>
                <th className="px-4 py-2 text-left font-normal">Market</th>
                <th className="px-4 py-2 text-right font-normal">Strike</th>
                <th className="px-4 py-2 text-right font-normal">vs spot</th>
                <th className="px-4 py-2 text-right font-normal">P(below)</th>
                <th className="px-4 py-2 text-right font-normal">Implied vol</th>
                <th className="px-4 py-2 text-right font-normal">Pool value</th>
              </tr>
            </thead>
            <tbody>
              {l.strikes.map((s) => (
                <tr key={s.index} className="border-t border-graphite/60">
                  <td className="px-4 py-2">
                    <a href={explorerAccount(s.market)} target="_blank" rel="noreferrer" className="text-muted hover:text-bone">
                      SOL below {fmtMicro(s.strikeMicro)} ↗
                    </a>
                  </td>
                  <td className="num px-4 py-2 text-right">{fmtMicro(s.strikeMicro)}</td>
                  <td className="num px-4 py-2 text-right text-muted">{spotMicro ? `${((s.strikeMicro / spotMicro - 1) * 100).toFixed(1)}%` : "—"}</td>
                  <td className="num px-4 py-2 text-right">{s.probBelow !== null ? `${(s.probBelow * 100).toFixed(1)}%` : "—"}</td>
                  <td className="num px-4 py-2 text-right text-signal">{s.sigma !== null && !short ? (s.sigma * 100).toFixed(2) : "—"}</td>
                  <td className="num px-4 py-2 text-right text-muted">{fmtMicro(s.valueMicro, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-graphite p-4 lg:border-l lg:border-t-0">
          <p className="mb-2 text-[11px] uppercase tracking-[0.08em] text-faint">Volatility smile</p>
          {short ? (
            <p className="text-sm leading-relaxed text-muted">
              Close to expiry the prices sit near 0% or 100%, so implied volatility stops meaning anything. That&apos;s why ladders leave FEAR30 a day before they settle.
            </p>
          ) : (
            <Smile l={l} spotMicro={spotMicro} />
          )}
        </div>
      </div>
    </Card>
  );
}

function Smile({ l, spotMicro }: { l: LadderState; spotMicro: number }) {
  const pts = l.strikes.filter((s) => s.sigma !== null && spotMicro).map((s) => ({ x: s.strikeMicro / spotMicro, y: s.sigma! * 100 }));
  if (pts.length < 2) return <p className="text-xs text-faint">Not enough quotes.</p>;
  const W = 280, H = 130, P = 22;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs) - 0.02, x1 = Math.max(...xs) + 0.02;
  const y0 = Math.min(...ys) - 5, y1 = Math.max(...ys) + 5;
  const sx = (x: number) => P + ((x - x0) / (x1 - x0)) * (W - 2 * P);
  const sy = (y: number) => H - P - ((y - y0) / (y1 - y0)) * (H - 2 * P);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${sx(p.x)} ${sy(p.y)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Implied volatility by strike">
      <line x1={P} x2={W - P} y1={H - P} y2={H - P} stroke="#2A2B31" />
      <path d={d} fill="none" stroke="#C6F432" strokeWidth="1.5" strokeOpacity="0.6" />
      {pts.map((p) => (
        <g key={p.x}>
          <circle cx={sx(p.x)} cy={sy(p.y)} r="3.5" fill="#C6F432" />
          <text x={sx(p.x)} y={sy(p.y) - 8} textAnchor="middle" className="fill-bone font-mono text-[9.5px]">{p.y.toFixed(0)}</text>
          <text x={sx(p.x)} y={H - 7} textAnchor="middle" className="fill-faint font-mono text-[9.5px]">{Math.round(p.x * 100)}%</text>
        </g>
      ))}
    </svg>
  );
}

function BigNum({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[13px] text-muted">{label}</p>
      <div className="mt-2 truncate text-[28px] font-medium leading-none tracking-[-0.03em]">{children}</div>
    </div>
  );
}
