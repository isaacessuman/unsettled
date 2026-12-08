"use client";
// Interactive pieces for the tutorial lessons. Numbers use the same rules as the live product:
// one perp contract pays $0.01 per FEAR30 point, initial margin 33.34% (3×), maintenance 20%,
// cover pays $1 per contract, posted Pyth updates accepted 0–2 s after expiry, the push feed 0–60 s.
import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { cdf, concentration, fmtUsd, hedgePlan, hedgeScenario } from "@/lib/math";
import { NETWORK_LABEL } from "@/lib/config";

const SIGNAL = "#C6F432", ALERT = "#FF4D4D", BONE = "#F2F0EA", GRAPHITE = "#2A2B31";

// ------------------------------------------------------------------ parts --

export function Slider({ label, value, min, max, step = 1, onChange, fmt }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; fmt: (v: number) => string }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="block">
      <span className="flex items-baseline justify-between text-[13px]">
        <span className="text-muted">{label}</span>
        <span className="num text-[15px] text-bone">{fmt(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="tut-range mt-2 w-full"
        style={{ background: `linear-gradient(to right, ${SIGNAL} ${pct}%, ${GRAPHITE} ${pct}%)` }}
      />
    </label>
  );
}

export function Seg<T extends string | number | null>({ value, options, onChange, label }: { value: T; options: { v: T; t: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-xl border border-graphite bg-ink/60 p-1">
      {options.map((o) => (
        <button
          key={String(o.v)}
          role="radio"
          aria-checked={value === o.v}
          onClick={() => onChange(o.v)}
          className={`rounded-lg px-3 py-1.5 text-[13px] transition ${value === o.v ? "bg-bone text-ink" : "text-muted hover:text-bone"}`}
        >
          {o.t}
        </button>
      ))}
    </div>
  );
}

export function Readout({ k, v, tone = "bone", note }: { k: string; v: React.ReactNode; tone?: "bone" | "signal" | "alert" | "muted"; note?: string }) {
  const c = { bone: "text-bone", signal: "text-signal", alert: "text-alert", muted: "text-muted" }[tone];
  return (
    <div className="rounded-xl border border-graphite bg-ink/50 px-4 py-3">
      <p className="text-[11.5px] text-faint">{k}</p>
      <p className={`num mt-1 text-[22px] leading-none ${c}`}>{v}</p>
      {note && <p className="mt-1.5 text-[11.5px] text-faint">{note}</p>}
    </div>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-graphite/80 bg-panel/80 p-5 shadow-[inset_0_1px_0_rgba(242,240,234,0.04)] sm:p-6">{children}</div>;
}

// Deterministic normals so sample paths don't jump on every render.
function normals(n: number, seed: number) {
  let s = seed;
  const u = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  return Array.from({ length: n }, () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()));
}
const PATHS = Array.from({ length: 7 }, (_, i) => normals(30, 97 + i * 31));

const belowProb = (spot: number, strike: number, sigma: number, tau: number) => {
  const d2 = (Math.log(spot / strike) - (sigma * sigma * tau) / 2) / (sigma * Math.sqrt(tau));
  return cdf(-d2);
};

// ------------------------------------------------- 1 · volatility cone --

export function VolCone() {
  const [vol, setVol] = useState(80);
  const s = vol / 100;
  const W = 640, H = 260, pad = 28;
  const lo = Math.exp(-1.6 * 1.5 * Math.sqrt(30 / 365)), hi = Math.exp(1.6 * 1.5 * Math.sqrt(30 / 365));
  const X = (d: number) => pad + (d / 30) * (W - pad * 2);
  const Y = (m: number) => H - pad - ((Math.log(m) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * (H - pad * 2);
  const band = (k: number) => {
    const up = Array.from({ length: 31 }, (_, d) => `${X(d)},${Y(Math.exp(k * s * Math.sqrt(d / 365)))}`);
    const dn = Array.from({ length: 31 }, (_, d) => `${X(30 - d)},${Y(Math.exp(-k * s * Math.sqrt((30 - d) / 365)))}`);
    return `M${up.join(" L")} L${dn.join(" L")} Z`;
  };
  const paths = PATHS.map((z) => {
    let lx = 0;
    const pts = [`${X(0)},${Y(1)}`];
    z.forEach((e, d) => {
      lx += s * Math.sqrt(1 / 365) * e;
      pts.push(`${X(d + 1)},${Y(Math.exp(lx))}`);
    });
    return `M${pts.join(" L")}`;
  });
  const move30 = s * Math.sqrt(30 / 365) * 100;
  return (
    <Frame>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Range of likely SOL prices over 30 days at ${vol}% volatility`}>
        <path d={band(2)} fill={SIGNAL} fillOpacity="0.06" />
        <path d={band(1)} fill={SIGNAL} fillOpacity="0.12" />
        {paths.map((d, i) => (
          <path key={i} d={d} fill="none" stroke={BONE} strokeOpacity={0.35} strokeWidth="1.2" />
        ))}
        <line x1={X(0)} x2={X(30)} y1={Y(1)} y2={Y(1)} stroke={BONE} strokeOpacity="0.25" strokeDasharray="4 4" />
        <text x={X(30)} y={Y(Math.exp(s * Math.sqrt(30 / 365))) - 6} textAnchor="end" fill={SIGNAL} fontSize="11" fontFamily="var(--font-jetbrains)">+{move30.toFixed(0)}%</text>
        <text x={X(30)} y={Y(Math.exp(-s * Math.sqrt(30 / 365))) + 14} textAnchor="end" fill={SIGNAL} fontSize="11" fontFamily="var(--font-jetbrains)">−{move30.toFixed(0)}%</text>
        <text x={X(0)} y={H - 8} fill="#64635E" fontSize="10.5" fontFamily="var(--font-jetbrains)">today</text>
        <text x={X(30)} y={H - 8} textAnchor="end" fill="#64635E" fontSize="10.5" fontFamily="var(--font-jetbrains)">30 days</text>
      </svg>
      <div className="mt-5 grid gap-5 sm:grid-cols-[1.3fr_1fr_1fr] sm:items-end">
        <Slider label="Volatility (annualised)" value={vol} min={20} max={150} onChange={setVol} fmt={(v) => `${v}%`} />
        <Readout k="Typical 30-day move" v={`±${move30.toFixed(1)}%`} tone="signal" />
        <Readout k="Typical daily move" v={`±${(vol / Math.sqrt(365)).toFixed(1)}%`} />
      </div>
    </Frame>
  );
}

// ----------------------------------------------- 2 · prediction market --

export function ProbMarket() {
  const [p, setP] = useState(25);
  const [amt, setAmt] = useState(10);
  const contracts = amt / (p / 100);
  return (
    <Frame>
      <p className="text-[13px] text-faint">Market</p>
      <p className="mt-1 text-[19px] font-medium text-bone">“Will SOL be below $60 on Jan 15?”</p>
      <div className="mt-5 flex h-12 overflow-hidden rounded-xl border border-graphite text-[13px] font-medium">
        <motion.div layout className="flex items-center bg-signal px-3 text-ink" style={{ width: `${p}%` }}>
          {p >= 12 && `YES ${p}¢`}
        </motion.div>
        <div className="flex flex-1 items-center justify-end bg-raise px-3 text-muted">NO {100 - p}¢</div>
      </div>
      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        <Slider label="Price of YES" value={p} min={1} max={99} onChange={setP} fmt={(v) => `$${(v / 100).toFixed(2)}`} />
        <Slider label="You spend" value={amt} min={1} max={100} onChange={setAmt} fmt={(v) => `$${v}`} />
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Readout k="Market thinks the chance is" v={`${p}%`} tone="signal" />
        <Readout k="You get" v={`${contracts.toLocaleString(undefined, { maximumFractionDigits: 1 })} YES`} />
        <Readout k="Paid if SOL ends below $60" v={fmtUsd(contracts, 2)} tone="signal" note={`profit ${fmtUsd(contracts - amt, 2)}, or lose $${amt}`} />
      </div>
    </Frame>
  );
}

// ------------------------------------------------- 3 · ladder → FEAR30 --

const SPOT = 72;
const STRIKES = [58, 62, 66, 70];

export function LadderFear() {
  const [vol, setVol] = useState(80);
  const tau = 30 / 365;
  const prices = STRIKES.map((k) => belowProb(SPOT, k, vol / 100, tau));
  return (
    <Frame>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[13px] text-faint">One ladder · 30 days out · SOL today ${SPOT}</p>
        <p className="text-[13px] text-faint">Price of “SOL below $K” (pays $1)</p>
      </div>
      <div className="mt-4 space-y-2.5">
        {STRIKES.map((k, i) => (
          <div key={k} className="grid grid-cols-[78px_1fr_64px] items-center gap-3">
            <span className="num text-[14px] text-muted">below ${k}</span>
            <div className="h-7 overflow-hidden rounded-lg bg-ink/60">
              <motion.div className="h-full rounded-lg bg-gradient-to-r from-signal/40 to-signal" animate={{ width: `${Math.max(2, prices[i] * 100)}%` }} transition={{ type: "spring", stiffness: 160, damping: 22 }} />
            </div>
            <span className="num text-right text-[15px] text-bone">{(prices[i] * 100).toFixed(1)}¢</span>
          </div>
        ))}
      </div>
      <div className="mt-6 grid gap-5 sm:grid-cols-[1.4fr_1fr] sm:items-end">
        <Slider label="How nervous is the market?" value={vol} min={30} max={150} onChange={setVol} fmt={(v) => (v < 55 ? "calm" : v < 95 ? "normal" : "scared")} />
        <Readout k="FEAR30 these prices imply" v={vol.toFixed(1)} tone="signal" note="we solve this from the pools' own state" />
      </div>
    </Frame>
  );
}

// --------------------------------------------------- 4 · settlement --

export function SettleWindow() {
  const [src, setSrc] = useState<"posted" | "push">("push");
  const [t, setT] = useState(30);
  const win = src === "posted" ? 2 : 60;
  const ok = t >= 0 && t <= win;
  const W = 640, x0 = 40, x1 = 600, min = -30, max = 120;
  const X = (s: number) => x0 + ((s - min) / (max - min)) * (x1 - x0);
  const reason = t < 0 ? "Published before expiry: it can't tell us where SOL closed." : ok ? `Inside the ${win} s window after expiry. The market settles at this price.` : `More than ${win} s after expiry. Rejected, so nobody can wait and pick a convenient price.`;
  return (
    <Frame>
      <Seg label="Price source" value={src} onChange={setSrc} options={[{ v: "push", t: "Pyth push feed" }, { v: "posted", t: "Posted Hermes update" }]} />
      <svg viewBox={`0 0 ${W} 120`} className="mt-5 w-full" role="img" aria-label="Settlement timeline">
        <line x1={x0} x2={x1} y1="60" y2="60" stroke={GRAPHITE} strokeWidth="2" />
        <rect x={X(0)} y="44" width={X(win) - X(0)} height="32" rx="4" fill={SIGNAL} fillOpacity="0.16" stroke={SIGNAL} strokeOpacity="0.5" />
        <line x1={X(0)} x2={X(0)} y1="30" y2="90" stroke={BONE} strokeWidth="1.5" />
        <text x={X(0)} y="22" textAnchor="middle" fill={BONE} fontSize="11" fontFamily="var(--font-jetbrains)">EXPIRY</text>
        <text x={X(win) + 4} y="104" fill={SIGNAL} fontSize="10.5" fontFamily="var(--font-jetbrains)">+{win}s</text>
        {[-30, 0, 30, 60, 90, 120].map((s) => (
          <text key={s} x={X(s)} y="104" textAnchor="middle" fill="#64635E" fontSize="10" fontFamily="var(--font-jetbrains)">{s === 0 || s === win ? "" : `${s > 0 ? "+" : ""}${s}s`}</text>
        ))}
        <motion.g animate={{ x: X(t) }} transition={{ type: "spring", stiffness: 300, damping: 28 }}>
          <circle cx="0" cy="60" r="9" fill={ok ? SIGNAL : ALERT} />
          <circle cx="0" cy="60" r="16" fill={ok ? SIGNAL : ALERT} fillOpacity="0.18" />
        </motion.g>
      </svg>
      <div className="mt-4 grid gap-5 sm:grid-cols-[1.3fr_1fr] sm:items-end">
        <Slider label="Price published at" value={t} min={min} max={max} onChange={setT} fmt={(v) => `${v >= 0 ? "+" : ""}${v} s`} />
        <Readout k="Verdict" v={ok ? "Accepted" : "Rejected"} tone={ok ? "signal" : "alert"} />
      </div>
      <p className="mt-3 text-[13px] text-muted">{reason}</p>
    </Frame>
  );
}

// ---------------------------------------------------- 5 · perp P&L --

export function PerpPnl() {
  const [side, setSide] = useState<"long" | "short">("long");
  const [n, setN] = useState(1000);
  const [exit, setExit] = useState(95);
  const entry = 80;
  const sign = side === "long" ? 1 : -1;
  const pnl = sign * n * (exit - entry) * 0.01;
  const W = 640, H = 180, pad = 24, lo = 40, hi = 150;
  const maxAbs = n * (hi - entry) * 0.01;
  const X = (v: number) => pad + ((v - lo) / (hi - lo)) * (W - pad * 2);
  const Y = (p: number) => H / 2 - (p / maxAbs) * (H / 2 - pad);
  return (
    <Frame>
      <Seg label="Side" value={side} onChange={setSide} options={[{ v: "long", t: "Long · gain if FEAR30 rises" }, { v: "short", t: "Short · gain if it falls" }]} />
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-5 w-full" role="img" aria-label="Profit and loss by FEAR30 level">
        <line x1={pad} x2={W - pad} y1={H / 2} y2={H / 2} stroke={GRAPHITE} />
        <line x1={X(entry)} x2={X(entry)} y1={pad / 2} y2={H - pad / 2} stroke={BONE} strokeOpacity="0.3" strokeDasharray="3 4" />
        <text x={X(entry) + 5} y={pad} fill="#9C9A94" fontSize="10.5" fontFamily="var(--font-jetbrains)">entry 80</text>
        <line x1={X(lo)} y1={Y(sign * n * (lo - entry) * 0.01)} x2={X(hi)} y2={Y(sign * n * (hi - entry) * 0.01)} stroke={BONE} strokeWidth="1.6" />
        <motion.circle animate={{ cx: X(exit), cy: Y(pnl) }} r="7" fill={pnl >= 0 ? SIGNAL : ALERT} transition={{ type: "spring", stiffness: 300, damping: 28 }} />
      </svg>
      <div className="mt-4 grid gap-5 sm:grid-cols-2">
        <Slider label="Contracts" value={n} min={100} max={10000} step={100} onChange={setN} fmt={(v) => v.toLocaleString()} />
        <Slider label="FEAR30 when you close" value={exit} min={lo} max={hi} onChange={setExit} fmt={(v) => v.toFixed(0)} />
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Readout k="Position value at entry" v={fmtUsd(n * entry * 0.01, 0)} note="contracts × FEAR30 × $0.01" />
        <Readout k="Move" v={`${exit - entry >= 0 ? "+" : "−"}${Math.abs(exit - entry)} pts`} tone="muted" />
        <Readout k="Profit / loss" v={`${pnl >= 0 ? "+" : "−"}${fmtUsd(Math.abs(pnl), 2)}`} tone={pnl >= 0 ? "signal" : "alert"} note="before fees and funding" />
      </div>
    </Frame>
  );
}

// ---------------------------------------------- 6 · margin & liquidation --

export function MarginLiq() {
  const [side, setSide] = useState<"long" | "short">("long");
  const [dep, setDep] = useState(300);
  const [lev, setLev] = useState(2);
  const E = 80, L = 0.01, m = 0.2;
  const notional = dep * lev;
  const n = Math.floor(notional / (E * L));
  const liq = side === "long" ? (n * L * E - dep) / (n * L * (1 - m)) : (dep + n * L * E) / (n * L * (1 + m));
  const dist = ((liq - E) / E) * 100;
  const pct = Math.min(100, Math.max(0, ((liq - 20) / 180) * 100));
  return (
    <Frame>
      <Seg label="Side" value={side} onChange={setSide} options={[{ v: "long", t: "Long" }, { v: "short", t: "Short" }]} />
      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <Slider label="Deposit" value={dep} min={50} max={2000} step={50} onChange={setDep} fmt={(v) => `$${v.toLocaleString()}`} />
        <Slider label="Leverage" value={lev} min={1} max={3} step={0.1} onChange={setLev} fmt={(v) => `${v.toFixed(1)}×`} />
      </div>
      <div className="relative mt-7 h-3 rounded-full bg-gradient-to-r from-alert/30 via-graphite to-alert/30">
        <span className="absolute -top-1.5 h-6 w-0.5 bg-bone" style={{ left: `${((E - 20) / 180) * 100}%` }} />
        <motion.span className="absolute -top-2 size-7 -translate-x-1/2 rounded-full border-2 border-alert bg-ink" animate={{ left: `${pct}%` }} transition={{ type: "spring", stiffness: 200, damping: 26 }} />
      </div>
      <div className="mt-2 flex justify-between font-mono text-[10.5px] text-faint">
        <span>FEAR30 20</span>
        <span>entry 80</span>
        <span>200</span>
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Readout k="You control" v={`${n.toLocaleString()} contracts`} note={`${fmtUsd(notional, 0)} of FEAR30`} />
        <Readout k="Liquidated if FEAR30 hits" v={Number.isFinite(liq) && liq > 0 ? liq.toFixed(1) : "never"} tone="alert" />
        <Readout k="Room before liquidation" v={`${dist >= 0 ? "+" : "−"}${Math.abs(dist).toFixed(0)}%`} tone="muted" note="maintenance margin is 20%" />
      </div>
    </Frame>
  );
}

// ---------------------------------------------------- 7 · crash cover --

export function CoverPayout() {
  const [k, setK] = useState(62);
  const [amt, setAmt] = useState(25);
  const [settle, setSettle] = useState(60);
  const price = belowProb(SPOT, k, 0.8, 30 / 365);
  const contracts = amt / price;
  const wins = settle < k;
  return (
    <Frame>
      <p className="text-[13px] text-faint">SOL today ${SPOT} · FEAR30 80 · 30 days</p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STRIKES.map((s) => {
          const p = belowProb(SPOT, s, 0.8, 30 / 365);
          return (
            <button key={s} onClick={() => setK(s)} aria-pressed={k === s} className={`rounded-xl border px-3 py-3 text-left transition ${k === s ? "border-signal bg-signal/10" : "border-graphite hover:border-bone/30"}`}>
              <span className="block text-[13px] text-muted">below ${s}</span>
              <span className="num mt-1 block text-[18px] text-bone">{(p * 100).toFixed(0)}¢</span>
              <span className="num block text-[11.5px] text-faint">{(1 / p).toFixed(1)}× if right</span>
            </button>
          );
        })}
      </div>
      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        <Slider label="You pay" value={amt} min={5} max={100} step={5} onChange={setAmt} fmt={(v) => `$${v}`} />
        <Slider label="SOL settles at" value={settle} min={45} max={85} onChange={setSettle} fmt={(v) => `$${v}`} />
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Readout k="Contracts" v={contracts.toLocaleString(undefined, { maximumFractionDigits: 1 })} note={`at ${(price * 100).toFixed(1)}¢ each`} />
        <Readout k="SOL below your price?" v={wins ? "Yes" : "No"} tone={wins ? "signal" : "muted"} />
        <Readout k="You receive" v={fmtUsd(wins ? contracts : 0, 2)} tone={wins ? "signal" : "alert"} note={wins ? `$1 per contract` : `you lose the $${amt} you paid`} />
      </div>
    </Frame>
  );
}

// ----------------------------------------------------- 8 · hedge LP --

const RANGES: { v: number | null; t: string }[] = [
  { v: null, t: "Full" },
  { v: 50, t: "±50%" },
  { v: 20, t: "±20%" },
  { v: 10, t: "±10%" },
  { v: 5, t: "±5%" },
];

export function HedgeLp() {
  const [lp, setLp] = useState(10000);
  const [range, setRange] = useState<number | null>(10);
  const [to, setTo] = useState(110);
  const plan = useMemo(() => hedgePlan(lp, range, 8000, 3334), [lp, range]);
  const s = hedgeScenario(lp, range, plan, to / 100);
  const max = Math.max(1, Math.abs(s.lp), Math.abs(s.hedge));
  const bar = (v: number) => `${(Math.abs(v) / max) * 100}%`;
  return (
    <Frame>
      <div className="grid gap-5 sm:grid-cols-2">
        <Slider label="Your LP position" value={lp} min={1000} max={100000} step={1000} onChange={setLp} fmt={(v) => `$${v.toLocaleString()}`} />
        <div>
          <p className="text-[13px] text-muted">Price range</p>
          <div className="mt-2">
            <Seg label="Price range" value={range} onChange={setRange} options={RANGES} />
          </div>
        </div>
      </div>
      <div className="mt-5">
        <Slider label="30-day volatility turns out to be (today 80)" value={to} min={40} max={160} onChange={setTo} fmt={(v) => `${v}`} />
      </div>
      <div className="mt-6 space-y-3">
        {[
          { k: "LP alone", v: s.lp },
          { k: `FEAR30 long · ${plan.contracts.toLocaleString()} contracts`, v: s.hedge },
          { k: "LP + hedge", v: s.net },
        ].map((r) => (
          <div key={r.k} className="grid grid-cols-[1fr_auto] items-center gap-3 sm:grid-cols-[220px_1fr_96px]">
            <span className="text-[13.5px] text-muted">{r.k}</span>
            <div className="hidden h-6 rounded-md bg-ink/60 sm:block">
              <motion.div className={`h-full rounded-md ${r.v >= 0 ? "bg-signal" : "bg-alert"}`} animate={{ width: bar(r.v) }} transition={{ type: "spring", stiffness: 160, damping: 24 }} />
            </div>
            <span className={`num text-right text-[16px] ${r.v >= 0 ? "text-signal" : "text-alert"}`}>
              {r.v >= 0 ? "+" : "−"}
              {fmtUsd(Math.abs(r.v), 0)}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-4 text-[12.5px] text-faint">
        Range {range === null ? "full" : `±${range}%`} concentrates your exposure {concentration(range).toFixed(1)}×. Hedge margin ≈ {fmtUsd(plan.marginUsd, 0)}. Illustration: the hedge tracks implied volatility, your LP loses to realised volatility.
      </p>
    </Frame>
  );
}

// --------------------------------------------------------- 9 · wallet --

const WALLET_STEPS = [
  { t: "Sign in with email", b: "Type your email and approve the code. A Solana wallet is created for you with Turnkey and unlocked by your email sign-in. Phantom or Solflare work too." },
  { t: "Add USDC", b: `On this demo, the faucet gives you test USDC on ${NETWORK_LABEL === "Devnet" ? "Solana devnet" : "the mainnet fork"}. It's worth nothing, so you can try everything.` },
  { t: "No SOL needed", b: "Unsettled pays the network fees for app actions, so you never have to buy SOL first. (A first deposit or send has to be at least $1.)" },
  { t: "Trade, cover, hedge", b: "Each action asks for your approval before it's sent. Positions, cover and hedges show up on your account straight away." },
];

export function WalletFlow() {
  const [i, setI] = useState(0);
  return (
    <Frame>
      <ol className="grid gap-2 sm:grid-cols-4">
        {WALLET_STEPS.map((s, j) => (
          <li key={s.t}>
            <button onClick={() => setI(j)} aria-current={i === j ? "step" : undefined} className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[13px] transition ${i === j ? "border-signal bg-signal/10 text-bone" : j < i ? "border-graphite text-muted" : "border-graphite text-faint hover:text-muted"}`}>
              <span className={`num grid size-6 shrink-0 place-items-center rounded-full text-[11px] ${j <= i ? "bg-signal text-ink" : "border border-graphite"}`}>{j < i ? "✓" : j + 1}</span>
              {s.t}
            </button>
          </li>
        ))}
      </ol>
      <motion.div key={i} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="mt-5 rounded-xl border border-graphite bg-ink/50 p-5">
        <p className="text-[17px] font-medium text-bone">{WALLET_STEPS[i].t}</p>
        <p className="mt-2 text-[14.5px] leading-relaxed text-muted">{WALLET_STEPS[i].b}</p>
      </motion.div>
      <div className="mt-4 flex justify-between">
        <button disabled={i === 0} onClick={() => setI(i - 1)} className="rounded-lg px-3 py-1.5 text-[13px] text-muted hover:text-bone disabled:opacity-30">← Back</button>
        <button disabled={i === WALLET_STEPS.length - 1} onClick={() => setI(i + 1)} className="rounded-lg border border-graphite px-3 py-1.5 text-[13px] text-bone hover:border-bone/30 disabled:opacity-30">Next step →</button>
      </div>
    </Frame>
  );
}
