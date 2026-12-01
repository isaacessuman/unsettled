"use client";
import { useState } from "react";
import { useMarket } from "@/lib/store";
import { explorerTx } from "@/lib/config";
import { fundingPerDay, markBps, oiCap } from "@/lib/math";
import { Card, Num, Stat, Usd } from "./ui";
import { FearChart } from "./FearChart";
import { OrderBook } from "./OrderBook";
import { OrderForm } from "./OrderForm";
import { PositionCard } from "./PositionCard";

export function TradeView() {
  const { snap, history, fills, slot } = useMarket();
  const [picked, setPicked] = useState<{ bps: number; n: number } | null>(null);
  const idx = snap?.index;
  const perp = snap?.perp;
  const mark = idx && perp ? markBps(perp, idx.emaBps) : null;
  const ago = snap && idx ? Math.max(0, snap.now - idx.updatedTs) : null;

  return (
    <div className="mx-auto max-w-[1400px] px-4 py-5 sm:px-6">
      {/* Market header */}
      <div className="mb-4 flex flex-wrap items-center gap-x-8 gap-y-3 rounded-2xl border border-graphite bg-panel px-5 py-3.5">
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
        <Stat label="Funding / day" hint="Per contract. Positive: longs pay shorts.">
          <Usd micro={idx && perp ? fundingPerDay(perp, idx.emaBps) : null} dp={4} signed />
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
        <div className="space-y-4">
          <Card title="FEAR30" right={<span className="flex items-center gap-3 text-[11px] text-faint"><span className="flex items-center gap-1"><span className="h-0.5 w-3 bg-signal" />smoothed</span><span className="flex items-center gap-1"><span className="h-px w-3 bg-bone/40" />raw</span></span>}>
            <div className="px-2 pb-2 pt-1">
              {history.length > 1 ? <FearChart points={history} markBps={mark} /> : <div className="grid h-[340px] place-items-center text-sm text-faint">Loading index history…</div>}
            </div>
          </Card>
          <Card title="Recent trades">
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-[12.5px]">
                <thead className="sticky top-0 bg-panel text-[10.5px] uppercase tracking-[0.08em] text-faint">
                  <tr>
                    <th className="px-4 py-1.5 text-left font-normal">Time</th>
                    <th className="px-4 py-1.5 text-left font-normal">Side</th>
                    <th className="px-4 py-1.5 text-right font-normal">Price</th>
                    <th className="px-4 py-1.5 text-right font-normal">Size</th>
                    <th className="px-4 py-1.5 text-right font-normal" />
                  </tr>
                </thead>
                <tbody>
                  {fills.slice(0, 40).map((f, i) => (
                    <tr key={`${f.sig}-${i}`} className={`border-t border-graphite/50 ${f.trader === slot ? "bg-raise/60" : ""}`}>
                      <td className="num px-4 py-1.5 text-muted">{new Date(f.time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                      <td className={`px-4 py-1.5 ${f.side === "buy" ? "text-signal" : "text-alert"}`}>{f.side === "buy" ? "Buy" : "Sell"}</td>
                      <td className="num px-4 py-1.5 text-right">{(f.priceBps / 100).toFixed(2)}</td>
                      <td className="num px-4 py-1.5 text-right">{f.qty.toLocaleString()}</td>
                      <td className="px-4 py-1.5 text-right">
                        <a href={explorerTx(f.sig)} target="_blank" rel="noreferrer" className="text-faint hover:text-bone" aria-label="View transaction">↗</a>
                      </td>
                    </tr>
                  ))}
                  {fills.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-faint">No trades yet</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>

        <div>
          <OrderBook bids={perp?.bids ?? []} asks={perp?.asks ?? []} markBps={mark} indexBps={idx?.emaBps ?? null} mySlot={slot} onPick={(bps) => setPicked({ bps, n: Date.now() })} />
        </div>

        <div className="space-y-4 lg:col-span-2 xl:col-span-1">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-1">
            <OrderForm pickedPrice={picked} />
            <PositionCard />
          </div>
        </div>
      </div>
    </div>
  );
}
