"use client";
import { useEffect, useMemo, useRef } from "react";
import { ColorType, createChart, LineSeries, LineStyle, type IChartApi, type ISeriesApi, type Time, type UTCTimestamp } from "lightweight-charts";
import { useMarket } from "@/lib/store";
import { useSviv } from "@/lib/sviv";
import { IS_DEVNET, IS_LOCAL } from "@/lib/config";
import { Card, Num } from "./ui";
import { Tooltip } from "./Tooltip";

/** Hourly closes of FEAR30 (smoothed) from on-chain history. */
function hourly(points: { time: number; ema: number }[]) {
  const m = new Map<number, number>();
  for (const p of points) m.set(Math.floor(p.time / 3600) * 3600, p.ema / 100);
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }));
}

function correlation(a: number[], b: number[]) {
  const n = a.length;
  if (n < 6) return null;
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let cov = 0, va = 0, vb = 0;
  for (let i = 0; i < n; i++) {
    cov += (a[i] - ma) * (b[i] - mb);
    va += (a[i] - ma) ** 2;
    vb += (b[i] - mb) ** 2;
  }
  return va && vb ? cov / Math.sqrt(va * vb) : null;
}

/** FEAR30 (prediction markets) against Volmex SVIV (options market). */
export function SvivCompare() {
  const { history, snap } = useMarket();
  const sviv = useSviv(7);
  const fear = useMemo(() => hourly(history), [history]);
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const sSviv = useRef<ISeriesApi<"Line"> | null>(null);
  const sFear = useRef<ISeriesApi<"Line"> | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#9C9A94", fontFamily: "var(--font-jetbrains), monospace", fontSize: 11, attributionLogo: false },
      grid: { vertLines: { visible: false }, horzLines: { color: "rgba(242,240,234,0.04)" } },
      rightPriceScale: { borderColor: "#2A2B31" },
      timeScale: { borderColor: "#2A2B31", timeVisible: true, secondsVisible: false, tickMarkFormatter: (t: Time) => new Date((t as number) * 1000).toLocaleDateString([], { month: "short", day: "numeric" }) },
      localization: { priceFormatter: (p: number) => p.toFixed(1), timeFormatter: (t: Time) => new Date((t as number) * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) },
      handleScroll: { vertTouchDrag: false },
    });
    sSviv.current = c.addSeries(LineSeries, { color: "rgba(242,240,234,0.55)", lineWidth: 2, lineStyle: LineStyle.Solid, priceLineVisible: false, title: "SVIV" });
    sFear.current = c.addSeries(LineSeries, { color: "#C6F432", lineWidth: 2, priceLineVisible: false, title: "FEAR30" });
    chart.current = c;
    return () => {
      c.remove();
      chart.current = sSviv.current = sFear.current = null;
    };
  }, []);

  useEffect(() => {
    sSviv.current?.setData((sviv ?? []).map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    sFear.current?.setData(fear.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    chart.current?.timeScale().fitContent();
  }, [sviv, fear]);

  const svivNow = sviv?.at(-1)?.value ?? null;
  const fearNow = snap?.index ? snap.index.emaBps / 100 : null;
  const byHour = new Map((sviv ?? []).map((p) => [p.time, p.value]));
  const pairs = fear.filter((p) => byHour.has(p.time));
  const corr = correlation(pairs.map((p) => p.value), pairs.map((p) => byHour.get(p.time)!));

  return (
    <Card
      title={
        <span className="flex items-center gap-1.5">
          FEAR30 vs Volmex SVIV
          <Tooltip text="SVIV is Volmex's SOL implied-volatility index from the options market. FEAR30 gets there independently, from prediction-market prices. Similar levels mean the ladders price SOL risk like options traders do." />
        </span>
      }
      right={
        <span className="flex items-center gap-3 text-[11px]">
          <span className="flex items-center gap-1 text-muted"><span className="h-0.5 w-3 bg-signal" />FEAR30</span>
          <span className="flex items-center gap-1 text-muted"><span className="h-0.5 w-3 bg-bone/55" />SVIV</span>
        </span>
      }
    >
      <div className="grid lg:grid-cols-[minmax(0,1fr)_240px]">
        <div className="relative h-[260px] px-2 py-2">
          <div ref={el} className="absolute inset-2" />
          {sviv && sviv.length === 0 && <p className="absolute inset-0 grid place-items-center text-sm text-faint">Volmex data is unavailable right now.</p>}
        </div>
        <div className="space-y-4 border-t border-graphite p-4 lg:border-l lg:border-t-0">
          <div>
            <p className="text-[11px] uppercase tracking-[0.08em] text-faint">FEAR30 now</p>
            <Num value={fearNow} className="text-xl text-signal" />
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.08em] text-faint">Volmex SVIV now</p>
            <Num value={svivNow} className="text-xl" />
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.08em] text-faint">Gap</p>
            <Num value={fearNow !== null && svivNow !== null ? fearNow - svivNow : null} className="text-xl text-muted" />
            <span className="ml-1 text-[11px] text-faint">vol points</span>
          </div>
          <p className="text-[11.5px] leading-relaxed text-faint">
            {corr !== null ? `Hourly correlation over ${pairs.length} shared hours: ${corr.toFixed(2)}. ` : ""}
            {IS_LOCAL ? "On this local fork SOL's price is simulated, so FEAR30 moves on its own; SVIV is live from Volmex." : IS_DEVNET ? "On devnet our market maker prices the ladders at SVIV, so the two track closely by design; SOL's price is live from Pyth." : "Both series are live: FEAR30 from chain, SVIV from Volmex."}
          </p>
        </div>
      </div>
    </Card>
  );
}
