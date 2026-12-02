"use client";
import { useEffect, useRef, useState } from "react";
import { useMarket } from "@/lib/store";
import { fundingRatePct, markBps, notional, oiCap } from "@/lib/math";
import { Mark } from "./Logo";
import { Num, Usd } from "./ui";
import { Tooltip } from "./Tooltip";
import type { PerpState } from "@/lib/chain";

const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Flashes green/red for a moment when `value` moves. */
function useTick(value: number | null) {
  const prev = useRef(value);
  const [dir, setDir] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    if (value === null || prev.current === null || value === prev.current) {
      prev.current = value;
      return;
    }
    const d = value > prev.current ? "up" : "down";
    prev.current = value;
    const a = setTimeout(() => setDir(d), 0);
    const b = setTimeout(() => setDir(null), 700);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [value]);
  return dir;
}

export function MarketBar() {
  const { snap, history, fills } = useMarket();
  const idx = snap?.index;
  const perp = snap?.perp;
  const mark = idx && perp ? markBps(perp, idx.emaBps) : null;
  const tick = useTick(mark);

  // 24h change of the smoothed index (or since the oldest reading we have).
  const now = snap?.now ?? 0;
  const dayAgo = history.find((p) => p.time >= now - 86_400) ?? history[0];
  const chg = idx && dayAgo ? (idx.emaBps - dayAgo.ema) / 100 : null;
  const chgPct = idx && dayAgo?.ema ? ((idx.emaBps - dayAgo.ema) / dayAgo.ema) * 100 : null;
  const partial = dayAgo && now - dayAgo.time < 86_400 - 600;
  const dayFills = fills.filter((f) => f.time >= now - 86_400);
  const volUsd = dayFills.reduce((s, f) => s + notional(f.qty, f.priceBps), 0) / 1e6;
  const cap = perp && idx ? oiCap(perp, idx.depthMicro, idx.emaBps) : 0;
  const oiShare = cap > 0 && perp ? Math.min(1, perp.openInterest / cap) : 0;
  const ago = snap && idx ? Math.max(0, snap.now - idx.updatedTs) : null;
  const fundDay = idx && perp ? fundingRatePct(perp, idx.emaBps) : null;

  return (
    <div className="flex items-stretch overflow-x-auto border-b border-graphite bg-panel [scrollbar-width:none]">
      <div className="flex shrink-0 items-center gap-2.5 border-r border-graphite px-4 py-2">
        <span className="grid size-8 place-items-center rounded-lg bg-ink ring-1 ring-graphite">
          <Mark className="size-5" />
        </span>
        <div>
          <p className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight">
            FEAR30-PERP
            <span className="rounded bg-raise px-1 py-px text-[10px] font-medium text-muted">3×</span>
          </p>
          <p className="text-[11px] leading-tight text-faint">SOL 30-day implied vol</p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-7 px-5 py-2 [&>*]:shrink-0">
        <div>
          <p className="text-[10.5px] text-faint">Mark</p>
          <Num
            value={mark ? mark / 100 : null}
            className={`text-[18px] font-medium leading-tight transition-colors duration-300 ${tick === "up" ? "text-signal" : tick === "down" ? "text-alert" : "text-bone"}`}
          />
        </div>
        <Cell label="Index" hint="FEAR30 smoothed over ~15 minutes. Margin, liquidations and funding use this.">
          <Num value={idx ? idx.emaBps / 100 : null} className="text-signal" />
        </Cell>
        <Cell label="Raw reading" hint="The latest FEAR30 computed from the PREDICT ladders, before smoothing.">
          <Num value={idx ? idx.fear30Bps / 100 : null} />
        </Cell>
        <Cell label={partial && dayAgo ? `Change since ${new Date(dayAgo.time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "24h change"}>
          {chg === null ? (
            "—"
          ) : (
            <span className={`num ${chg >= 0 ? "text-signal" : "text-alert"}`}>
              {chg >= 0 ? "+" : ""}
              {chg.toFixed(2)} / {chgPct! >= 0 ? "+" : ""}
              {chgPct!.toFixed(2)}%
            </span>
          )}
        </Cell>
        <Cell label="24h volume">
          <span className="num">${compact(volUsd)}</span>
          <span className="num text-faint"> · {dayFills.length} trades</span>
        </Cell>
        <Cell label="Open interest" hint="Capped by the liquidity in the ladder markets behind FEAR30, so the perp can't outgrow what moves the index.">
          <span className="flex items-center gap-2">
            <span className="num">{perp ? compact(perp.openInterest) : "—"}</span>
            <span className="h-1 w-12 overflow-hidden rounded-full bg-graphite" title={`${Math.round(oiShare * 100)}% of cap`}>
              <span className="block h-full rounded-full bg-bone/60" style={{ width: `${oiShare * 100}%` }} />
            </span>
            <span className="num text-faint">{compact(cap)}</span>
          </span>
        </Cell>
        <Cell label="Funding / 1h" hint={`Paid continuously from the gap between mark and index. Positive: longs pay shorts.${fundDay !== null ? ` ${fundDay.toFixed(3)}% per day.` : ""}`}>
          <span className={`num ${fundDay === null ? "" : fundDay > 0 ? "text-alert" : fundDay < 0 ? "text-signal" : ""}`}>{fundDay === null ? "—" : `${(fundDay / 24).toFixed(4)}%`}</span>
        </Cell>
        <Cell label="SOL (Pyth)">
          <Usd micro={snap?.spotMicro} />
        </Cell>
        {perp?.pendingRisk && <RiskChange p={perp.pendingRisk} cur={perp} />}
        <Cell label="Index updated">
          <span className={`num flex items-center gap-1.5 ${snap?.stale ? "text-alert" : ""}`}>
            <span className={`size-1.5 rounded-full ${snap?.stale ? "bg-alert" : "animate-pulse bg-signal"}`} />
            {ago === null ? "—" : ago < 60 ? `${ago}s ago` : `${Math.floor(ago / 60)}m ago`}
          </span>
        </Cell>
      </div>
    </div>
  );
}

/** A timelocked risk change: what changes and when it can take effect. */
function RiskChange({ p, cur }: { p: NonNullable<PerpState["pendingRisk"]>; cur: PerpState }) {
  const pctOf = (bps: number) => `${(bps / 100).toFixed(2)}%`;
  const diffs = [
    ["Initial margin", cur.imBps, p.imBps, pctOf],
    ["Maintenance", cur.mmBps, p.mmBps, pctOf],
    ["Taker fee", cur.takerFeeBps, p.takerFeeBps, pctOf],
    ["Liquidation fee", cur.liqFeeBps, p.liqFeeBps, pctOf],
    ["OI / depth", cur.oiDepthBps, p.oiDepthBps, pctOf],
    ["Max position", cur.maxPosition, p.maxPosition, (n: number) => n.toLocaleString()],
    ["Max open interest", cur.maxOpenInterest, p.maxOpenInterest, (n: number) => n.toLocaleString()],
  ] as const;
  const changes = diffs.filter(([, a, b]) => a !== b).map(([k, a, b, f]) => `${k} ${f(a)} → ${f(b)}`);
  const when = new Date(p.effectiveTs * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  return (
    <Cell label="Risk change queued" hint={`Timelocked for a day so you can adjust first. ${changes.join(" · ") || "No value changes."}`}>
      <span className="num text-alert">from {when}</span>
    </Cell>
  );
}

function Cell({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="flex items-center gap-1 text-[10.5px] text-faint">
        {label}
        {hint && <Tooltip text={hint} />}
      </p>
      <div className="text-[12.5px] leading-tight text-bone">{children}</div>
    </div>
  );
}
