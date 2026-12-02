"use client";
import { useMemo, useState } from "react";
import { useMarket } from "@/lib/store";
import { entryBps, liquidationBps, markBps } from "@/lib/math";
import { MarketBar } from "./MarketBar";
import { PriceChart, type ChartLine } from "./PriceChart";
import { OrderBook } from "./OrderBook";
import { OrderForm } from "./OrderForm";
import { AccountBox } from "./AccountBox";
import { AccountPanel } from "./AccountPanel";
import { TerminalStatus } from "./TerminalStatus";
import { Arcade } from "./Arcade";

/**
 * Trade terminal. One grid with named areas:
 *  phone:  bar / chart / ticket / book / panel
 *  lg:     bar bar bar / chart chart ticket / book panel ticket
 *  xl:     bar bar bar / chart book ticket / panel panel ticket
 * Hairline borders come from a 1px gap over the graphite background.
 */
export function TradeView() {
  const { snap, history, fills, slot } = useMarket();
  const [picked, setPicked] = useState<{ bps: number; n: number } | null>(null);
  const [arcade, setArcade] = useState(false);
  const idx = snap?.index;
  const perp = snap?.perp;
  const mark = idx && perp ? markBps(perp, idx.emaBps) : null;

  const lines = useMemo<ChartLine[]>(() => {
    const out: ChartLine[] = [];
    if (mark) out.push({ price: mark / 100, label: "Mark", tone: "muted", style: "dotted" });
    const t = perp && slot >= 0 ? perp.traders[slot] : null;
    if (t && t.position !== 0) {
      out.push({ price: entryBps(t) / 100, label: `Entry ${t.position > 0 ? "L" : "S"} ${Math.abs(t.position).toLocaleString()}`, tone: t.position > 0 ? "signal" : "alert", style: "solid" });
      const liq = liquidationBps(perp!, t);
      if (liq) out.push({ price: liq / 100, label: "Liq.", tone: "alert", style: "dashed" });
    }
    if (perp && slot >= 0) {
      for (const o of perp.bids) if (o.trader === slot) out.push({ price: o.priceBps / 100, label: `Bid ${o.qty.toLocaleString()}`, tone: "signal", style: "dotted" });
      for (const o of perp.asks) if (o.trader === slot) out.push({ price: o.priceBps / 100, label: `Ask ${o.qty.toLocaleString()}`, tone: "alert", style: "dotted" });
    }
    return out;
  }, [mark, perp, slot]);

  return (
    <>
    <div
      className={[
        "grid gap-px border-b border-graphite bg-graphite",
        "[grid-template-areas:'bar'_'chart'_'ticket'_'book'_'panel']",
        "lg:grid-cols-[280px_minmax(0,1fr)_320px] lg:grid-rows-[auto_520px_minmax(340px,auto)] lg:[grid-template-areas:'bar_bar_bar'_'chart_chart_ticket'_'book_panel_ticket']",
        "xl:grid-cols-[minmax(0,1fr)_300px_324px] xl:grid-rows-[auto_minmax(520px,calc(100vh-430px))_minmax(300px,auto)] xl:[grid-template-areas:'bar_bar_bar'_'chart_book_ticket'_'panel_panel_ticket']",
      ].join(" ")}
    >
      <div className="min-w-0 [grid-area:bar]">
        <MarketBar />
      </div>
      <section aria-label="FEAR30 chart" className="h-[420px] min-w-0 bg-panel [grid-area:chart] sm:h-[460px] lg:h-auto">
        <PriceChart points={history} fills={fills} mySlot={slot} lines={lines} />
      </section>
      <section aria-label="Order book" className="h-[560px] min-w-0 bg-panel [grid-area:book] lg:h-auto">
        <OrderBook bids={perp?.bids ?? []} asks={perp?.asks ?? []} markBps={mark} indexBps={idx?.emaBps ?? null} mySlot={slot} fills={fills} onPick={(bps) => setPicked({ bps, n: Date.now() })} />
      </section>
      <aside aria-label="Place order" className="min-w-0 bg-panel [grid-area:ticket]">
        <OrderForm pickedPrice={picked} />
        <AccountBox />
      </aside>
      <section aria-label="Your account" className="h-[320px] min-w-0 bg-panel [grid-area:panel] lg:h-auto">
        <AccountPanel />
      </section>
    </div>
    <TerminalStatus arcadeOpen={arcade} onArcade={() => setArcade((a) => !a)} />
    <Arcade open={arcade} onClose={() => setArcade(false)} />
    </>
  );
}
