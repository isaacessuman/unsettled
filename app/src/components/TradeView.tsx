"use client";
import { useState } from "react";
import { useMarket } from "@/lib/store";
import { fundingRatePct, markBps, oiCap } from "@/lib/math";
import { Card, Num, Stat, Usd } from "./ui";
import { Tape } from "./Tape";
import { FearChart } from "./FearChart";
import { OrderBook } from "./OrderBook";
import { OrderForm } from "./OrderForm";
import { PositionCard } from "./PositionCard";

export function TradeView() {
  const { snap, history, slot } = useMarket();
  const [picked, setPicked] = useState<{ bps: number; n: number } | null>(null);
  const [range, setRange] = useState<"1h" | "6h" | "all">("all");
  const [showRaw, setShowRaw] = useState(true);
  const last = history.at(-1)?.time ?? 0;
  const span = range === "1h" ? 3600 : range === "6h" ? 6 * 3600 : Infinity;
  const shown = span === Infinity ? history : history.filter((p) => p.time >= last - span);
  const idx = snap?.index;
  const perp = snap?.perp;
  const mark = idx && perp ? markBps(perp, idx.emaBps) : null;
  const ago = snap && idx ? Math.max(0, snap.now - idx.updatedTs) : null;

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-5 sm:px-6">
      {/* Market header */}
      <div className="mb-4 flex items-center gap-x-8 overflow-x-auto rounded-2xl border border-graphite bg-panel px-5 py-3.5 [scrollbar-width:none] [&>*]:shrink-0">
        <div>
          <p className="text-sm font-semibold">FEAR30-PERP</p>
          <p className="text-[11px] text-muted">SOL 30-day implied vol</p>
        </div>
        <Stat label="Index (smoothed)">
          <Num value={idx ? idx.emaBps / 100 : null} className="text-signal" />
        </Stat>
        <Stat label="Raw reading">
          <Num value={idx ? idx.fear30Bps / 100 : null} />
        </Stat>
        <Stat label="Mark">
          <Num value={mark ? mark / 100 : null} />
        </Stat>
        <Stat label="Funding / day" hint="Share of position value, paid continuously. Positive: longs pay shorts.">
          <Num value={idx && perp ? fundingRatePct(perp, idx.emaBps) : null} dp={3} suffix="%" />
        </Stat>
        <Stat label="Open interest" hint="Capped by the liquidity in the ladder markets behind FEAR30.">
          <span className="num">
            {perp ? perp.openInterest.toLocaleString() : "—"}
            <span className="text-faint"> / {perp && idx ? oiCap(perp, idx.depthMicro, idx.emaBps).toLocaleString() : "—"}</span>
          </span>
        </Stat>
        <Stat label="SOL (Pyth)">
          <Usd micro={snap?.spotMicro} />
        </Stat>
        <Stat label="Index updated">
          <span className={`num ${snap?.stale ? "text-alert" : ""}`}>{ago === null ? "—" : ago < 60 ? `${ago}s ago` : `${Math.floor(ago / 60)}m ago`}</span>
        </Stat>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_300px_340px]">
        <div className="order-1 space-y-4">
          <Card
            title="FEAR30"
            right={
              <span className="flex items-center gap-3 text-[11px]">
                <span className="flex items-center gap-1 text-faint"><span className="h-0.5 w-3 bg-signal" />smoothed</span>
                <button onClick={() => setShowRaw((v) => !v)} aria-pressed={showRaw} className={`flex items-center gap-1 ${showRaw ? "text-muted" : "text-faint line-through"} hover:text-bone`}>
                  <span className="h-px w-3 bg-bone/40" />raw
                </button>
                <span className="flex rounded-md border border-graphite p-0.5">
                  {(["1h", "6h", "all"] as const).map((r) => (
                    <button key={r} onClick={() => setRange(r)} aria-pressed={range === r} className={`rounded px-1.5 py-0.5 uppercase ${range === r ? "bg-raise text-bone" : "text-faint hover:text-muted"}`}>
                      {r}
                    </button>
                  ))}
                </span>
              </span>
            }
          >
            <div className="px-2 pb-2 pt-1">
              {history.length > 1 ? (
                <FearChart points={shown} markBps={mark} showRaw={showRaw} fitKey={`${range}-${showRaw}`} />
              ) : (
                <div className="grid h-[260px] place-items-center text-sm text-faint sm:h-[340px]">
                  <span className="flex items-center gap-2"><span className="size-1.5 animate-ping rounded-full bg-signal" /> Reading index history from chain…</span>
                </div>
              )}
            </div>
          </Card>
          <div className="hidden lg:block">
            <Tape />
          </div>
        </div>

        <div className="order-3 lg:order-2">
          <OrderBook bids={perp?.bids ?? []} asks={perp?.asks ?? []} markBps={mark} indexBps={idx?.emaBps ?? null} mySlot={slot} onPick={(bps) => setPicked({ bps, n: Date.now() })} />
        </div>

        <div className="order-2 space-y-4 lg:order-3 lg:col-span-2 xl:col-span-1">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
            <OrderForm pickedPrice={picked} />
            <PositionCard />
          </div>
        </div>

        <div className="order-4 lg:hidden">
          <Tape />
        </div>
      </div>
    </div>
  );
}
