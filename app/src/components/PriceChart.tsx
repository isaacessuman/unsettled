"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Fill, IndexPoint } from "@/lib/chain";
import { buildCandles, INTERVALS, type Candle, type IntervalKey } from "@/lib/candles";

const C = { signal: "#C6F432", alert: "#FF4D4D", bone: "#F2F0EA", muted: "#9C9A94", faint: "#64635E", graphite: "#2A2B31" };

export type ChartLine = { price: number; label: string; tone: "signal" | "alert" | "bone" | "muted"; style?: "solid" | "dashed" | "dotted" };

type Props = {
  points: IndexPoint[];
  fills: Fill[];
  mySlot: number;
  lines: ChartLine[];
};

const fmtTime = (t: number, withDate = false) =>
  new Date(t * 1000).toLocaleString([], withDate ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });

/** FEAR30 terminal chart: candles of the raw reading, smoothed line, volume, and your lines and fills. */
export function PriceChart({ points, fills, mySlot, lines }: Props) {
  const [interval, setInterval_] = useState<IntervalKey>("1m");
  const [style, setStyle] = useState<"candles" | "line">("candles");
  const [showEma, setShowEma] = useState(true);
  const [showMine, setShowMine] = useState(true);
  const [hover, setHover] = useState<Candle | null>(null);

  const secs = INTERVALS.find((i) => i.key === interval)!.secs;
  const candles = useMemo(() => buildCandles(points, fills, secs), [points, fills, secs]);
  const byTime = useMemo(() => new Map(candles.map((c) => [c.time, c])), [candles]);

  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const main = useRef<ISeriesApi<"Candlestick"> | ISeriesApi<"Line"> | null>(null);
  const ema = useRef<ISeriesApi<"Line"> | null>(null);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLines = useRef<IPriceLine[]>([]);
  const byTimeRef = useRef(byTime);
  useEffect(() => {
    byTimeRef.current = byTime;
  }, [byTime]);

  // Build the chart once per style (candles vs line).
  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: C.muted, fontFamily: "var(--font-jetbrains), monospace", fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: "rgba(242,240,234,0.035)" }, horzLines: { color: "rgba(242,240,234,0.035)" } },
      rightPriceScale: { borderColor: C.graphite, scaleMargins: { top: 0.1, bottom: 0.22 } },
      timeScale: {
        borderColor: C.graphite,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        barSpacing: 9,
        minBarSpacing: 2,
        tickMarkFormatter: (t: Time) => fmtTime(t as number),
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: C.faint, labelBackgroundColor: C.graphite, style: LineStyle.Dashed },
        horzLine: { color: C.faint, labelBackgroundColor: C.graphite, style: LineStyle.Dashed },
      },
      handleScroll: { vertTouchDrag: false },
      localization: { priceFormatter: (p: number) => p.toFixed(2), timeFormatter: (t: Time) => fmtTime(t as number, true) },
    });
    vol.current = c.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    c.priceScale("vol").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 }, visible: false });
    main.current =
      style === "candles"
        ? c.addSeries(CandlestickSeries, {
            upColor: C.signal,
            downColor: C.alert,
            borderUpColor: C.signal,
            borderDownColor: C.alert,
            wickUpColor: "rgba(198,244,50,0.7)",
            wickDownColor: "rgba(255,77,77,0.7)",
            priceLineColor: C.bone,
            priceLineStyle: LineStyle.Dotted,
          })
        : c.addSeries(LineSeries, { color: C.bone, lineWidth: 2, priceLineColor: C.bone, priceLineStyle: LineStyle.Dotted, crosshairMarkerRadius: 3 });
    ema.current = c.addSeries(LineSeries, { color: C.signal, lineWidth: 1, lineStyle: LineStyle.Solid, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false, title: "" });
    markers.current = createSeriesMarkers(main.current as ISeriesApi<"Candlestick">, []);

    const onMove = (p: MouseEventParams<Time>) => setHover(p.time ? (byTimeRef.current.get(p.time as number) ?? null) : null);
    c.subscribeCrosshairMove(onMove);
    chart.current = c;
    return () => {
      c.unsubscribeCrosshairMove(onMove);
      c.remove();
      chart.current = main.current = ema.current = vol.current = markers.current = null;
      priceLines.current = [];
    };
  }, [style]);

  // Data.
  useEffect(() => {
    if (!main.current) return;
    if (style === "candles") (main.current as ISeriesApi<"Candlestick">).setData(candles.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));
    else (main.current as ISeriesApi<"Line">).setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    ema.current?.setData(showEma ? candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.ema })) : []);
    vol.current?.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.volume, color: c.buyVol * 2 >= c.volume ? "rgba(198,244,50,0.28)" : "rgba(255,77,77,0.28)" })));
  }, [candles, style, showEma]);

  // Your fills as arrows on the bar where they happened.
  useEffect(() => {
    if (!markers.current) return;
    if (!showMine || mySlot < 0) return markers.current.setMarkers([]);
    const mine = fills.filter((f) => f.trader === mySlot);
    const agg = new Map<string, { time: number; side: "buy" | "sell"; qty: number }>();
    for (const f of mine) {
      const t = Math.floor(f.time / secs) * secs;
      const k = `${t}-${f.side}`;
      const a = agg.get(k) ?? { time: t, side: f.side, qty: 0 };
      a.qty += f.qty;
      agg.set(k, a);
    }
    markers.current.setMarkers(
      [...agg.values()]
        .sort((a, b) => a.time - b.time)
        .map((a) => ({
          time: a.time as UTCTimestamp,
          position: a.side === "buy" ? ("belowBar" as const) : ("aboveBar" as const),
          shape: a.side === "buy" ? ("arrowUp" as const) : ("arrowDown" as const),
          color: a.side === "buy" ? C.signal : C.alert,
          text: `${a.side === "buy" ? "B" : "S"} ${a.qty.toLocaleString()}`,
          size: 1,
        })),
    );
  }, [fills, mySlot, secs, showMine, style]);

  // Price lines: entry, liquidation, open orders, mark.
  const linesKey = JSON.stringify(lines);
  useEffect(() => {
    const s = main.current;
    if (!s) return;
    for (const l of priceLines.current) s.removePriceLine(l);
    const shown = showMine ? lines : lines.filter((l) => l.label === "Mark");
    priceLines.current = shown.map((l) =>
      s.createPriceLine({
        price: l.price,
        color: C[l.tone],
        lineWidth: 1,
        lineStyle: l.style === "solid" ? LineStyle.Solid : l.style === "dotted" ? LineStyle.Dotted : LineStyle.Dashed,
        axisLabelVisible: true,
        title: l.label,
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linesKey, style, showMine]);

  // Refit when the interval or style changes.
  useEffect(() => {
    const ts = chart.current?.timeScale();
    if (!ts || !candles.length) return;
    const n = candles.length;
    ts.setVisibleLogicalRange({ from: Math.max(0, n - 90), to: n + 6 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interval, style, candles.length > 0]);

  const last = candles.at(-1) ?? null;
  const shown = hover ?? last;
  const prev = shown ? (candles[candles.indexOf(shown) - 1] ?? null) : null;
  const chg = shown ? shown.close - (prev?.close ?? shown.open) : 0;
  const chgPct = shown && (prev?.close ?? shown.open) ? (chg / (prev?.close ?? shown.open)) * 100 : 0;
  const up = chg >= 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Toolbar */}
      <div className="flex items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-graphite px-2 py-1.5 text-[11.5px] [scrollbar-width:none] [&>*]:shrink-0">
        {INTERVALS.map((i) => (
          <button
            key={i.key}
            onClick={() => setInterval_(i.key)}
            aria-pressed={interval === i.key}
            className={`num rounded-md px-2 py-1 ${interval === i.key ? "bg-raise text-bone" : "text-faint hover:text-bone"}`}
          >
            {i.key}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-graphite" />
        <button onClick={() => setStyle(style === "candles" ? "line" : "candles")} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-faint hover:text-bone" aria-label={`Switch to ${style === "candles" ? "line" : "candles"}`} title={style === "candles" ? "Line" : "Candles"}>
          {style === "candles" ? (
            <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true"><path d="M4 2v12M12 3v10M8 5v8" stroke="currentColor" strokeWidth="1" /><rect x="2.5" y="5" width="3" height="5" fill="currentColor" /><rect x="10.5" y="5.5" width="3" height="4" fill="none" stroke="currentColor" /><rect x="6.5" y="7" width="3" height="4" fill="currentColor" /></svg>
          ) : (
            <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true"><path d="M1.5 12l4-5 3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
          )}
          <span className="hidden sm:inline">{style === "candles" ? "Candles" : "Line"}</span>
        </button>
        <span className="mx-1 h-4 w-px bg-graphite" />
        <Toggle on={showEma} onClick={() => setShowEma((v) => !v)} swatch="bg-signal">Smoothed</Toggle>
        <Toggle on={showMine} onClick={() => setShowMine((v) => !v)} swatch="bg-bone">Positions</Toggle>
        <button onClick={() => chart.current?.timeScale().fitContent()} className="ml-auto rounded-md px-2 py-1 text-faint hover:text-bone" title="Fit all history">
          Fit
        </button>
      </div>

      {/* Legend + canvas */}
      <div className="relative min-h-0 flex-1">
        <div className="pointer-events-none absolute left-3 top-2 z-10 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[11.5px]">
          <span className="font-medium text-bone">FEAR30 · {interval}</span>
          {shown ? (
            <>
              <span className="num text-faint">O <span className={up ? "text-signal" : "text-alert"}>{shown.open.toFixed(2)}</span></span>
              <span className="num text-faint">H <span className={up ? "text-signal" : "text-alert"}>{shown.high.toFixed(2)}</span></span>
              <span className="num text-faint">L <span className={up ? "text-signal" : "text-alert"}>{shown.low.toFixed(2)}</span></span>
              <span className="num text-faint">C <span className={up ? "text-signal" : "text-alert"}>{shown.close.toFixed(2)}</span></span>
              <span className={`num ${up ? "text-signal" : "text-alert"}`}>
                {up ? "+" : ""}
                {chg.toFixed(2)} ({up ? "+" : ""}
                {chgPct.toFixed(2)}%)
              </span>
              {showEma && <span className="num text-faint">Smoothed <span className="text-signal">{shown.ema.toFixed(2)}</span></span>}
              <span className="num text-faint">Vol <span className="text-muted">{shown.volume.toLocaleString()}</span></span>
            </>
          ) : null}
        </div>
        <div ref={el} className="absolute inset-0" />
        {candles.length === 0 && (
          <div className="absolute inset-0 grid place-items-center text-sm text-faint">
            <span className="flex items-center gap-2"><span className="size-1.5 animate-ping rounded-full bg-signal" /> Reading index history from chain…</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Toggle({ on, onClick, swatch, children }: { on: boolean; onClick: () => void; swatch: string; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-pressed={on} className={`flex items-center gap-1.5 rounded-md px-2 py-1 ${on ? "text-muted hover:text-bone" : "text-faint line-through hover:text-muted"}`}>
      <span className={`h-0.5 w-2.5 rounded-full ${on ? swatch : "bg-faint"}`} />
      {children}
    </button>
  );
}
