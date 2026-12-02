"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Logical,
  type MouseEventParams,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Fill, IndexPoint } from "@/lib/chain";
import { buildCandles, INTERVALS, type Candle, type IntervalKey } from "@/lib/candles";
import { bollinger, heikinAshi, rsi, sma } from "@/lib/indicators";
import { DrawingLayer, type Drawing, type Pt } from "./chart/drawings";

const C = {
  signal: "#C6F432",
  alert: "#FF4D4D",
  bone: "#F2F0EA",
  muted: "#9C9A94",
  faint: "#64635E",
  graphite: "#2A2B31",
  ink: "#0B0B0F",
};

export type ChartLine = {
  price: number;
  label: string;
  tone: "signal" | "alert" | "bone" | "muted";
  style?: "solid" | "dashed" | "dotted";
};

type Props = {
  points: IndexPoint[];
  fills: Fill[];
  mySlot: number;
  lines: ChartLine[];
};

const STYLES = [
  { key: "candles", label: "Candles" },
  { key: "hollow", label: "Hollow candles" },
  { key: "heikin", label: "Heikin Ashi" },
  { key: "bars", label: "Bars" },
  { key: "line", label: "Line" },
  { key: "area", label: "Area" },
] as const;
type StyleKey = (typeof STYLES)[number]["key"];

const INDICATORS = [
  {
    key: "smoothed",
    label: "FEAR30 smoothed",
    note: "the index the perp settles to",
    swatch: C.signal,
  },
  { key: "vol", label: "Volume", note: "contracts traded", swatch: C.muted },
  {
    key: "ma20",
    label: "MA 20",
    note: "simple moving average",
    swatch: C.bone,
  },
  {
    key: "ma50",
    label: "MA 50",
    note: "simple moving average",
    swatch: C.muted,
  },
  {
    key: "bb",
    label: "Bollinger Bands",
    note: "20, 2σ",
    swatch: "rgba(242,240,234,0.45)",
  },
  {
    key: "rsi",
    label: "RSI 14",
    note: "own pane, 70 / 30 levels",
    swatch: C.bone,
  },
] as const;
type IndKey = (typeof INDICATORS)[number]["key"];

type Tool = "cursor" | "trend" | "hline" | "measure" | "eraser";
type ScaleMode = "normal" | "log" | "pct";

const SETTINGS_KEY = "unsettled.chart.v2";
const DRAWINGS_KEY = "unsettled.chart.drawings.v1";

const fmtTime = (t: number, withDate = false) =>
  new Date(t * 1000).toLocaleString([], withDate ? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
const fmtDur = (s: number) =>
  s >= 86_400 ? `${(s / 86_400).toFixed(1)}d` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.max(0, Math.round(s / 60))}m`;
const ts = (t: number) => t as UTCTimestamp;

/** Logical bar index for a time, interpolating between bars and extrapolating past either end. */
function logicalOf(T: number[], secs: number, time: number) {
  const n = T.length;
  if (!n) return 0;
  if (time >= T[n - 1]) return n - 1 + (time - T[n - 1]) / secs;
  if (time <= T[0]) return (time - T[0]) / secs;
  let lo = 0,
    hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (T[mid] <= time) lo = mid;
    else hi = mid;
  }
  return lo + (time - T[lo]) / (T[hi] - T[lo]);
}
function timeOf(T: number[], secs: number, l: number) {
  const n = T.length;
  if (!n) return 0;
  if (l >= n - 1) return T[n - 1] + (l - (n - 1)) * secs;
  if (l <= 0) return T[0] + l * secs;
  const i = Math.floor(l);
  return T[i] + (l - i) * (T[i + 1] - T[i]);
}

/** FEAR30 terminal chart: candles of the raw reading, indicators, drawings, expand and fullscreen. */
export function PriceChart({ points, fills, mySlot, lines }: Props) {
  const [interval, setInterval_] = useState<IntervalKey>("1m");
  const [style, setStyle] = useState<StyleKey>("candles");
  const [ind, setInd] = useState<Record<IndKey, boolean>>({
    smoothed: true,
    vol: true,
    ma20: false,
    ma50: false,
    bb: false,
    rsi: false,
  });
  const [scaleMode, setScaleMode] = useState<ScaleMode>("normal");
  const [showMine, setShowMine] = useState(true);
  const [tool, setTool] = useState<Tool>("cursor");
  const [items, setItems] = useState<Drawing[]>([]);
  const [hover, setHover] = useState<Candle | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [fs, setFs] = useState(false);
  const [offEdge, setOffEdge] = useState(false);
  const [now, setNow] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const secs = INTERVALS.find((i) => i.key === interval)!.secs;
  const candles = useMemo(() => buildCandles(points, fills, secs), [points, fills, secs]);
  const index = useMemo(() => new Map(candles.map((c, i) => [c.time, i])), [candles]);
  const series = useMemo(() => {
    const v = candles.map((c) => c.close);
    return {
      ma20: sma(v, 20),
      ma50: sma(v, 50),
      bb: bollinger(v),
      rsi: rsi(v),
    };
  }, [candles]);

  const wrap = useRef<HTMLDivElement>(null);
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const main = useRef<ISeriesApi<SeriesType> | null>(null);
  const vol = useRef<ISeriesApi<"Histogram"> | null>(null);
  const extra = useRef<Partial<Record<"smoothed" | "ma20" | "ma50" | "bbUp" | "bbMid" | "bbLo" | "rsi", ISeriesApi<"Line">>>>({});
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLines = useRef<IPriceLine[]>([]);
  const layer = useRef<DrawingLayer | null>(null);

  // Latest values for the chart's event handlers.
  const live = useRef({ index, candles, secs, tool, items });
  useEffect(() => {
    live.current = { index, candles, secs, tool, items };
  }, [index, candles, secs, tool, items]);

  // ---- persistence (per browser; harmless if storage is blocked)
  // Read after mount (the page is server-rendered), so the first paint matches the server.
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null");
        if (s) {
          if (INTERVALS.some((i) => i.key === s.interval)) setInterval_(s.interval);
          if (STYLES.some((x) => x.key === s.style)) setStyle(s.style);
          if (s.ind) setInd((p) => ({ ...p, ...s.ind }));
          if (["normal", "log", "pct"].includes(s.scaleMode)) setScaleMode(s.scaleMode);
          if (typeof s.showMine === "boolean") setShowMine(s.showMine);
        }
        const d = JSON.parse(localStorage.getItem(DRAWINGS_KEY) ?? "null");
        if (Array.isArray(d)) setItems(d);
      } catch {}
      setLoaded(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ interval, style, ind, scaleMode, showMine }));
      localStorage.setItem(DRAWINGS_KEY, JSON.stringify(items));
    } catch {}
  }, [loaded, interval, style, ind, scaleMode, showMine, items]);

  // ---- build the chart once per style
  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: C.muted,
        fontFamily: "var(--font-jetbrains), monospace",
        fontSize: 11,
        attributionLogo: false,
        panes: {
          separatorColor: C.graphite,
          separatorHoverColor: "rgba(198,244,50,0.25)",
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: "rgba(242,240,234,0.035)" },
        horzLines: { color: "rgba(242,240,234,0.035)" },
      },
      rightPriceScale: {
        borderColor: C.graphite,
        scaleMargins: { top: 0.1, bottom: 0.22 },
      },
      timeScale: {
        borderColor: C.graphite,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 9,
        minBarSpacing: 1.5,
        tickMarkFormatter: (t: Time) => fmtTime(t as number),
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: C.faint,
          labelBackgroundColor: C.graphite,
          style: LineStyle.Dashed,
        },
        horzLine: {
          color: C.faint,
          labelBackgroundColor: C.graphite,
          style: LineStyle.Dashed,
        },
      },
      handleScroll: { vertTouchDrag: false },
      localization: {
        priceFormatter: (p: number) => p.toFixed(2),
        timeFormatter: (t: Time) => fmtTime(t as number, true),
      },
    });
    createTextWatermark(c.panes()[0], {
      horzAlign: "center",
      vertAlign: "center",
      lines: [
        {
          text: "FEAR30-PERP",
          color: "rgba(242,240,234,0.035)",
          fontSize: 56,
          fontStyle: "600",
        },
      ],
    });

    vol.current = c.addSeries(HistogramSeries, {
      priceScaleId: "vol",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    c.priceScale("vol").applyOptions({
      scaleMargins: { top: 0.84, bottom: 0 },
      visible: false,
    });

    const candleOpts = {
      upColor: C.signal,
      downColor: C.alert,
      borderUpColor: C.signal,
      borderDownColor: C.alert,
      wickUpColor: "rgba(198,244,50,0.7)",
      wickDownColor: "rgba(255,77,77,0.7)",
      priceLineColor: C.bone,
      priceLineStyle: LineStyle.Dotted,
    };
    main.current =
      style === "candles" || style === "heikin"
        ? c.addSeries(CandlestickSeries, candleOpts)
        : style === "hollow"
          ? c.addSeries(CandlestickSeries, {
              ...candleOpts,
              upColor: "rgba(0,0,0,0)",
              wickUpColor: C.signal,
            })
          : style === "bars"
            ? c.addSeries(BarSeries, {
                upColor: C.signal,
                downColor: C.alert,
                thinBars: false,
                priceLineColor: C.bone,
                priceLineStyle: LineStyle.Dotted,
              })
            : style === "area"
              ? c.addSeries(AreaSeries, {
                  lineColor: C.bone,
                  lineWidth: 2,
                  topColor: "rgba(242,240,234,0.16)",
                  bottomColor: "rgba(242,240,234,0)",
                  priceLineColor: C.bone,
                  priceLineStyle: LineStyle.Dotted,
                  crosshairMarkerRadius: 3,
                })
              : c.addSeries(LineSeries, {
                  color: C.bone,
                  lineWidth: 2,
                  priceLineColor: C.bone,
                  priceLineStyle: LineStyle.Dotted,
                  crosshairMarkerRadius: 3,
                });
    markers.current = createSeriesMarkers(main.current, []);

    const span = (a: number, b: number) => {
      const { candles: cs, secs: s } = live.current;
      const T = cs.map((x) => x.time);
      return {
        bars: Math.round(Math.abs(logicalOf(T, s, b) - logicalOf(T, s, a))),
        label: fmtDur(Math.abs(b - a)),
      };
    };
    const xOf = (time: number) => {
      const { candles: cs, secs: s } = live.current;
      if (!cs.length) return null;
      return c.timeScale().logicalToCoordinate(
        logicalOf(
          cs.map((x) => x.time),
          s,
          time,
        ) as Logical,
      );
    };
    const dl = new DrawingLayer(xOf, span);
    dl.items = live.current.items;
    main.current.attachPrimitive(dl);
    layer.current = dl;

    const pointAt = (p: Pick<MouseEventParams<Time>, "point" | "logical">): Pt | null => {
      if (!p.point || p.logical === undefined || !main.current) return null;
      const price = main.current.coordinateToPrice(p.point.y);
      if (price === null) return null;
      const { candles: cs, secs: s } = live.current;
      return {
        time: timeOf(
          cs.map((x) => x.time),
          s,
          p.logical,
        ),
        price,
      };
    };

    const onMove = (p: MouseEventParams<Time>) => {
      const { index: ix, candles: cs, tool: t } = live.current;
      const i = p.time !== undefined ? ix.get(p.time as number) : undefined;
      setHover(i !== undefined ? cs[i] : null);
      const d = dl.draft;
      if (d && !d.done) {
        const pt = pointAt(p);
        if (pt) {
          d.b = pt;
          dl.update();
        }
      }
      const h = t === "eraser" && p.point ? dl.hit(p.point.x, p.point.y) : null;
      if (h !== dl.hover) {
        dl.hover = h;
        dl.update();
      }
    };

    const onClick = (p: Pick<MouseEventParams<Time>, "point" | "logical">) => {
      const t = live.current.tool;
      if (t === "cursor") {
        if (dl.draft?.done) {
          dl.draft = null;
          dl.update();
        }
        return;
      }
      if (t === "eraser") {
        const h = p.point ? dl.hit(p.point.x, p.point.y) : null;
        if (h) setItems((prev) => prev.filter((x) => x.id !== h));
        setTool("cursor");
        return;
      }
      const pt = pointAt(p);
      if (!pt) return;
      if (t === "hline") {
        setItems((prev) => [...prev, { id: crypto.randomUUID(), kind: "hline", price: pt.price }]);
        setTool("cursor");
        return;
      }
      const d = dl.draft;
      if (d && !d.done && d.a.time === pt.time && d.a.price === pt.price) return;
      if (!d || d.done || d.kind !== t) {
        dl.draft = { kind: t, a: pt, b: pt };
      } else if (t === "trend") {
        setItems((prev) => [...prev, { id: crypto.randomUUID(), kind: "trend", a: d.a, b: pt }]);
        dl.draft = null;
        setTool("cursor");
      } else {
        d.b = pt;
        d.done = true;
        setTool("cursor");
      }
      dl.update();
    };

    const onRange = () => {
      const r = c.timeScale().getVisibleLogicalRange();
      const n = live.current.candles.length;
      setOffEdge(!!r && n > 0 && r.to < n - 1.5);
    };

    c.subscribeCrosshairMove(onMove);
    // Clicks are read from the DOM: the chart's own click event swallows the second of two quick
    // clicks (it becomes a double-click), which would drop the end point of a drawing.
    const host = el.current;
    const onDomClick = (e: MouseEvent) => {
      const r = host.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const pane = c.paneSize(0);
      if (x < 0 || y < 0 || x > pane.width || y > pane.height) return;
      const logical = c.timeScale().coordinateToLogical(x);
      onClick({ point: { x, y } as MouseEventParams<Time>["point"], logical: logical ?? undefined });
    };
    host.addEventListener("click", onDomClick);
    c.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    chart.current = c;
    return () => {
      c.unsubscribeCrosshairMove(onMove);
      host.removeEventListener("click", onDomClick);
      c.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      c.remove();
      chart.current = main.current = vol.current = markers.current = layer.current = null;
      extra.current = {};
      priceLines.current = [];
    };
  }, [style]);

  // ---- price scale mode
  useEffect(() => {
    chart.current?.priceScale("right").applyOptions({
      mode: scaleMode === "log" ? PriceScaleMode.Logarithmic : scaleMode === "pct" ? PriceScaleMode.Percentage : PriceScaleMode.Normal,
    });
  }, [scaleMode, style]);

  // ---- main data
  useEffect(() => {
    const s = main.current;
    if (!s) return;
    if (style === "line" || style === "area") (s as ISeriesApi<"Line">).setData(candles.map((c) => ({ time: ts(c.time), value: c.close })));
    else {
      const src = style === "heikin" ? heikinAshi(candles) : candles;
      (s as ISeriesApi<"Candlestick">).setData(
        src.map((c) => ({
          time: ts(c.time),
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
    }
  }, [candles, style]);

  // ---- volume
  useEffect(() => {
    vol.current?.setData(
      ind.vol
        ? candles.map((c) => ({
            time: ts(c.time),
            value: c.volume,
            color: c.buyVol * 2 >= c.volume ? "rgba(198,244,50,0.28)" : "rgba(255,77,77,0.28)",
          }))
        : [],
    );
    chart.current?.priceScale("right").applyOptions({
      scaleMargins: { top: 0.1, bottom: ind.vol ? 0.22 : 0.08 },
    });
  }, [candles, ind.vol, style]);

  // ---- indicator series: created on toggle, fed on every update
  const indKey = `${ind.smoothed}${ind.ma20}${ind.ma50}${ind.bb}${ind.rsi}`;
  useEffect(() => {
    const c = chart.current;
    if (!c) return;
    const made: typeof extra.current = {};
    const line = (color: string, width: 1 | 2, opts: { pane?: number; dash?: LineStyle; last?: boolean } = {}) =>
      c.addSeries(
        LineSeries,
        {
          color,
          lineWidth: width,
          lineStyle: opts.dash ?? LineStyle.Solid,
          priceLineVisible: false,
          lastValueVisible: opts.last ?? false,
          crosshairMarkerVisible: false,
        },
        opts.pane ?? 0,
      );
    if (ind.smoothed) made.smoothed = line(C.signal, 1, { last: true });
    if (ind.ma20) made.ma20 = line(C.bone, 1);
    if (ind.ma50) made.ma50 = line(C.muted, 1);
    if (ind.bb) {
      made.bbUp = line("rgba(242,240,234,0.4)", 1, { dash: LineStyle.Dotted });
      made.bbMid = line("rgba(242,240,234,0.25)", 1, {
        dash: LineStyle.Dashed,
      });
      made.bbLo = line("rgba(242,240,234,0.4)", 1, { dash: LineStyle.Dotted });
    }
    if (ind.rsi) {
      const r = line(C.bone, 1, { pane: 1, last: true });
      r.applyOptions({
        title: "RSI 14",
        autoscaleInfoProvider: () => ({
          priceRange: { minValue: 0, maxValue: 100 },
        }),
        priceFormat: { type: "price", precision: 1, minMove: 0.1 },
      });
      for (const lvl of [70, 30])
        r.createPriceLine({
          price: lvl,
          color: C.faint,
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: false,
          title: "",
        });
      c.panes()[1]?.setHeight(120);
      made.rsi = r;
    }
    extra.current = made;
    return () => {
      for (const s of Object.values(made)) {
        try {
          c.removeSeries(s);
        } catch {}
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indKey, style]);
  useEffect(() => {
    const e = extra.current;
    const put = (s: ISeriesApi<"Line"> | undefined, vals: (number | null)[]) =>
      s?.setData(candles.map((c, i) => (vals[i] === null ? { time: ts(c.time) } : { time: ts(c.time), value: vals[i] as number })));
    put(
      e.smoothed,
      candles.map((c) => c.ema),
    );
    put(e.ma20, series.ma20);
    put(e.ma50, series.ma50);
    put(e.bbUp, series.bb.up);
    put(e.bbMid, series.bb.mid);
    put(e.bbLo, series.bb.lo);
    put(e.rsi, series.rsi);
  }, [candles, series, indKey, style]);

  // ---- your fills as arrows on the bar where they happened
  useEffect(() => {
    if (!markers.current) return;
    if (!showMine || mySlot < 0) return markers.current.setMarkers([]);
    const agg = new Map<string, { time: number; side: "buy" | "sell"; qty: number }>();
    for (const f of fills) {
      if (f.trader !== mySlot) continue;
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
          time: ts(a.time),
          position: a.side === "buy" ? ("belowBar" as const) : ("aboveBar" as const),
          shape: a.side === "buy" ? ("arrowUp" as const) : ("arrowDown" as const),
          color: a.side === "buy" ? C.signal : C.alert,
          text: `${a.side === "buy" ? "B" : "S"} ${a.qty.toLocaleString()}`,
          size: 1,
        })),
    );
  }, [fills, mySlot, secs, showMine, style]);

  // ---- price lines: mark, entry, liquidation, open orders, and your horizontal lines
  const linesKey = JSON.stringify(lines);
  useEffect(() => {
    const s = main.current;
    if (!s) return;
    for (const l of priceLines.current) s.removePriceLine(l);
    const shown = showMine ? lines : lines.filter((l) => l.label === "Mark");
    priceLines.current = [
      ...shown.map((l) =>
        s.createPriceLine({
          price: l.price,
          color: C[l.tone],
          lineWidth: 1,
          lineStyle: l.style === "solid" ? LineStyle.Solid : l.style === "dotted" ? LineStyle.Dotted : LineStyle.Dashed,
          axisLabelVisible: true,
          title: l.label,
        }),
      ),
      ...items
        .filter((d): d is Extract<Drawing, { kind: "hline" }> => d.kind === "hline")
        .map((d) =>
          s.createPriceLine({
            price: d.price,
            color: "rgba(242,240,234,0.7)",
            lineWidth: 1,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title: "",
          }),
        ),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linesKey, style, showMine, items]);

  // ---- drawings
  useEffect(() => {
    const dl = layer.current;
    if (!dl) return;
    dl.items = items;
    dl.update();
  }, [items, style, candles]);
  useEffect(() => {
    const dl = layer.current;
    if (tool === "cursor" || !dl) return;
    if (dl.draft?.done || (dl.draft && dl.draft.kind !== tool)) {
      dl.draft = null;
      dl.update();
    }
  }, [tool]);

  // ---- view: latest bars on interval/style change
  const toLatest = useCallback(() => {
    const t = chart.current?.timeScale();
    const n = live.current.candles.length;
    if (!t || !n) return;
    t.setVisibleLogicalRange({ from: Math.max(0, n - 90), to: n + 8 });
    chart.current?.priceScale("right").applyOptions({ autoScale: true });
  }, []);
  const hasData = candles.length > 0;
  useEffect(() => {
    toLatest();
  }, [interval, style, hasData, toLatest]);

  // ---- expand / fullscreen
  useEffect(() => {
    const on = () => setFs(document.fullscreenElement === wrap.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [expanded]);
  const toggleFs = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (wrap.current?.requestFullscreen) {
      const node = wrap.current;
      node.requestFullscreen().catch(() => setExpanded(true));
      // Some embedded browsers accept the request but never enter fullscreen: expand instead.
      window.setTimeout(() => document.fullscreenElement !== node && setExpanded(true), 500);
    }
    else setExpanded(true); // iPhone Safari has no element fullscreen
  };

  // ---- keyboard: Esc cancels, Alt+T trend, Alt+H horizontal, Alt+M measure
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(tgt.tagName))) return;
      if (e.key === "Escape") {
        const dl = layer.current;
        if (dl?.draft) {
          dl.draft = null;
          dl.update();
          setTool("cursor");
        } else if (live.current.tool !== "cursor") setTool("cursor");
        else if (expanded) setExpanded(false);
        return;
      }
      if (!e.altKey || e.metaKey || e.ctrlKey) return;
      const map: Record<string, Tool> = {
        KeyT: "trend",
        KeyH: "hline",
        KeyM: "measure",
      };
      if (map[e.code]) {
        e.preventDefault();
        setTool(map[e.code]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  // ---- bar countdown
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = secs - (Math.floor(now / 1000) % secs);
  const countdown = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

  // ---- legend
  const last = candles.at(-1) ?? null;
  const shown = hover ?? last;
  const si = shown ? (index.get(shown.time) ?? -1) : -1;
  const prev = si > 0 ? candles[si - 1] : null;
  const base = prev?.close ?? shown?.open ?? 0;
  const chg = shown ? shown.close - base : 0;
  const chgPct = base ? (chg / base) * 100 : 0;
  const up = chg >= 0;
  const v = (a: (number | null)[]) => (si >= 0 && a[si] !== null ? (a[si] as number).toFixed(2) : "—");

  const screenshot = () => {
    const c = chart.current;
    if (!c || !el.current) return;
    const src = c.takeScreenshot();
    const out = document.createElement("canvas");
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = C.ink;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    const k = src.width / el.current.clientWidth;
    ctx.scale(k, k);
    ctx.font = "600 13px Inter Tight, ui-sans-serif, sans-serif";
    ctx.fillStyle = C.bone;
    ctx.fillText(`FEAR30-PERP · ${interval} · Unsettled`, 12, 22);
    if (shown) {
      ctx.font = "500 11px JetBrains Mono, ui-monospace, monospace";
      ctx.fillStyle = up ? C.signal : C.alert;
      ctx.fillText(`O ${shown.open.toFixed(2)}  H ${shown.high.toFixed(2)}  L ${shown.low.toFixed(2)}  C ${shown.close.toFixed(2)}`, 12, 40);
    }
    out.toBlob((b) => {
      if (!b) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `fear30-${interval}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, "image/png");
  };

  const big = expanded || fs;
  const nDrawings = items.length;

  return (
    <div
      ref={wrap}
      data-chart-root
      className={`flex min-h-0 flex-col bg-panel ${expanded ? "fixed inset-0 z-[100]" : "relative h-full"}`}
      role={expanded ? "dialog" : undefined}
      aria-modal={expanded || undefined}
      aria-label={expanded ? "FEAR30 chart, expanded" : undefined}
    >
      {/* Top toolbar */}
      <div
        className={`flex items-center gap-0.5 overflow-x-auto whitespace-nowrap border-b border-graphite px-2 text-[11.5px] [scrollbar-width:none] [&>*]:shrink-0 ${big ? "py-2" : "py-1.5"}`}
      >
        {big && <span className="mr-2 pl-1 font-mono text-[12px] font-bold tracking-wide text-bone">FEAR30-PERP</span>}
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
        <Sep />
        <Menu
          label={
            <>
              <StyleIcon style={style} />
              <span className="hidden sm:inline">{STYLES.find((x) => x.key === style)!.label}</span>
            </>
          }
          title="Chart type"
        >
          {(close) =>
            STYLES.map((x) => (
              <MenuItem
                key={x.key}
                active={style === x.key}
                onClick={() => {
                  setStyle(x.key);
                  close();
                }}
              >
                <StyleIcon style={x.key} /> {x.label}
              </MenuItem>
            ))
          }
        </Menu>
        <Menu
          label={
            <>
              <Icon d="M2 12.5c2-5 3.5-7 5-4s3 1 4.5-3.5L14 2" />
              <span>Indicators</span>
              {Object.values(ind).filter(Boolean).length > 0 && (
                <span className="num rounded bg-graphite px-1 text-[10px] text-bone">{Object.values(ind).filter(Boolean).length}</span>
              )}
            </>
          }
          title="Indicators"
        >
          {() =>
            INDICATORS.map((x) => (
              <MenuItem key={x.key} active={ind[x.key]} check onClick={() => setInd((p) => ({ ...p, [x.key]: !p[x.key] }))}>
                <span className="h-0.5 w-3 rounded-full" style={{ background: x.swatch }} />
                <span className="flex-1">
                  {x.label}
                  <span className="ml-2 text-faint">{x.note}</span>
                </span>
              </MenuItem>
            ))
          }
        </Menu>
        <button
          onClick={() => setShowMine((s) => !s)}
          aria-pressed={showMine}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 ${showMine ? "text-muted hover:text-bone" : "text-faint line-through hover:text-muted"}`}
          title="Your entry, liquidation price, orders and fills"
        >
          <span className={`h-0.5 w-2.5 rounded-full ${showMine ? "bg-bone" : "bg-faint"}`} />
          Positions
        </button>
        <span className="flex-1" />
        <button
          onClick={() => setScaleMode((m) => (m === "log" ? "normal" : "log"))}
          aria-pressed={scaleMode === "log"}
          className={`num rounded-md px-2 py-1 ${scaleMode === "log" ? "bg-raise text-signal" : "text-faint hover:text-bone"}`}
          title="Logarithmic scale"
        >
          log
        </button>
        <button
          onClick={() => setScaleMode((m) => (m === "pct" ? "normal" : "pct"))}
          aria-pressed={scaleMode === "pct"}
          className={`num rounded-md px-2 py-1 ${scaleMode === "pct" ? "bg-raise text-signal" : "text-faint hover:text-bone"}`}
          title="Percentage scale"
        >
          %
        </button>
        <Sep />
        <IconBtn title="Fit all history" onClick={() => chart.current?.timeScale().fitContent()} d="M2 8h12M2 8l2.5-2.5M2 8l2.5 2.5M14 8l-2.5-2.5M14 8l-2.5 2.5" />
        <IconBtn title="Download a PNG of the chart" onClick={screenshot} d="M2 5.5h2.6L5.8 4h4.4l1.2 1.5H14V13H2zM8 11.2a2 2 0 100-4 2 2 0 000 4z" />
        {!fs && (
          <IconBtn
            title={expanded ? "Collapse (Esc)" : "Expand to the whole window"}
            onClick={() => setExpanded((e) => !e)}
            pressed={expanded}
            d={expanded ? "M9.5 2.5v4h4M13.5 2.5l-4 4M6.5 13.5v-4h-4M2.5 13.5l4-4" : "M9.5 2.5h4v4M13.5 2.5l-4.5 4.5M6.5 13.5h-4v-4M2.5 13.5L7 9"}
          />
        )}
        <IconBtn
          title={fs ? "Exit fullscreen (Esc)" : "Fullscreen"}
          onClick={toggleFs}
          pressed={fs}
          d={fs ? "M5.5 2v3.5H2M10.5 2v3.5H14M5.5 14v-3.5H2M10.5 14v-3.5H14" : "M2 5.5V2h3.5M10.5 2H14v3.5M14 10.5V14h-3.5M5.5 14H2v-3.5"}
        />
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Drawing rail */}
        <div
          className="hidden w-10 shrink-0 flex-col items-center gap-0.5 border-r border-graphite py-1.5 sm:flex"
          role="toolbar"
          aria-label="Drawing tools"
          aria-orientation="vertical"
        >
          <RailBtn active={tool === "cursor"} onClick={() => setTool("cursor")} title="Cursor (Esc)" d="M3.5 2.5l9 5-4 1.1-1.9 3.9z" />
          <RailBtn
            active={tool === "trend"}
            onClick={() => setTool(tool === "trend" ? "cursor" : "trend")}
            title="Trend line (Alt+T)"
            d="M3 13L13 3"
            dots={[
              [3, 13],
              [13, 3],
            ]}
          />
          <RailBtn active={tool === "hline"} onClick={() => setTool(tool === "hline" ? "cursor" : "hline")} title="Horizontal line (Alt+H)" d="M1.5 8h13" dots={[[8, 8]]} />
          <RailBtn
            active={tool === "measure"}
            onClick={() => setTool(tool === "measure" ? "cursor" : "measure")}
            title="Measure (Alt+M)"
            d="M2.5 11.5l9-9 2 2-9 9zM5.5 8.5l1.2 1.2M7.5 6.5l1.2 1.2M9.5 4.5l1.2 1.2"
          />
          <span className="my-1 h-px w-5 bg-graphite" />
          <RailBtn
            active={tool === "eraser"}
            onClick={() => setTool(tool === "eraser" ? "cursor" : "eraser")}
            title="Erase one drawing"
            disabled={!nDrawings}
            d="M6 13.5h8M2.8 9.7l5.9-5.9a1.4 1.4 0 012 0l1.5 1.5a1.4 1.4 0 010 2L6.7 12.8H4.9z"
          />
          <RailBtn active={false} onClick={() => setItems([])} title="Remove all drawings" disabled={!nDrawings} d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 9h5.8l.6-9" />
        </div>

        {/* Legend + canvas */}
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute left-3 top-2 z-10 space-y-0.5 text-[11.5px]">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="font-medium text-bone">FEAR30 · {interval}</span>
              {shown && (
                <>
                  <span className="num text-faint">
                    O <span className={up ? "text-signal" : "text-alert"}>{shown.open.toFixed(2)}</span>
                  </span>
                  <span className="num text-faint">
                    H <span className={up ? "text-signal" : "text-alert"}>{shown.high.toFixed(2)}</span>
                  </span>
                  <span className="num text-faint">
                    L <span className={up ? "text-signal" : "text-alert"}>{shown.low.toFixed(2)}</span>
                  </span>
                  <span className="num text-faint">
                    C <span className={up ? "text-signal" : "text-alert"}>{shown.close.toFixed(2)}</span>
                  </span>
                  <span className={`num ${up ? "text-signal" : "text-alert"}`}>
                    {up ? "+" : "−"}
                    {Math.abs(chg).toFixed(2)} ({up ? "+" : "−"}
                    {Math.abs(chgPct).toFixed(2)}%)
                  </span>
                  {ind.vol && (
                    <span className="num text-faint">
                      Vol <span className="text-muted">{shown.volume.toLocaleString()}</span>
                    </span>
                  )}
                  {!hover && now > 0 && (
                    <span className="num text-faint">
                      closes in <span className="text-muted">{countdown}</span>
                    </span>
                  )}
                </>
              )}
            </div>
            {shown && (ind.smoothed || ind.ma20 || ind.ma50 || ind.bb) && (
              <div className="flex flex-wrap gap-x-3">
                {ind.smoothed && (
                  <span className="num text-faint">
                    Smoothed <span className="text-signal">{shown.ema.toFixed(2)}</span>
                  </span>
                )}
                {ind.ma20 && (
                  <span className="num text-faint">
                    MA20 <span className="text-bone">{v(series.ma20)}</span>
                  </span>
                )}
                {ind.ma50 && (
                  <span className="num text-faint">
                    MA50 <span className="text-muted">{v(series.ma50)}</span>
                  </span>
                )}
                {ind.bb && (
                  <span className="num text-faint">
                    BB{" "}
                    <span className="text-muted">
                      {v(series.bb.up)} / {v(series.bb.mid)} / {v(series.bb.lo)}
                    </span>
                  </span>
                )}
              </div>
            )}
          </div>
          {tool !== "cursor" && (
            <div className="pointer-events-none absolute left-1/2 top-2 z-10 -translate-x-1/2 rounded-md border border-signal/40 bg-ink/90 px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-wider text-signal">
              {tool === "trend" ? "Click two points" : tool === "hline" ? "Click a price" : tool === "measure" ? "Click start, then end" : "Click a drawing to remove it"} · Esc to
              cancel
            </div>
          )}
          <div ref={el} className={`absolute inset-0 ${tool !== "cursor" ? "[&_canvas]:!cursor-crosshair" : ""}`} />
          {offEdge && (
            <button
              onClick={toLatest}
              className="absolute bottom-9 right-20 z-10 flex items-center gap-1 rounded-md border border-graphite bg-ink/90 px-2 py-1 font-mono text-[10.5px] uppercase tracking-wider text-muted hover:border-bone/30 hover:text-bone"
              title="Scroll to the latest bar"
            >
              Latest
              <Icon d="M3 8h8.5M8.5 4.5L12 8l-3.5 3.5M14 3v10" />
            </button>
          )}
          {candles.length === 0 && (
            <div className="absolute inset-0 grid place-items-center text-sm text-faint">
              <span className="flex items-center gap-2">
                <span className="size-1.5 animate-ping rounded-full bg-signal" /> Reading index history from chain…
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Sep() {
  return <span className="mx-1 h-4 w-px bg-graphite" />;
}

function Icon({ d, dots }: { d: string; dots?: number[][] }) {
  return (
    <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
      {dots?.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="1.6" fill="currentColor" />
      ))}
    </svg>
  );
}

function IconBtn({ d, title, onClick, pressed }: { d: string; title: string; onClick: () => void; pressed?: boolean }) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      className={`grid size-7 place-items-center rounded-md ${pressed ? "bg-raise text-signal" : "text-faint hover:bg-raise hover:text-bone"}`}
    >
      <Icon d={d} />
    </button>
  );
}

function RailBtn({ d, dots, title, active, onClick, disabled }: { d: string; dots?: number[][]; title: string; active: boolean; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      className={`grid size-8 place-items-center rounded-md transition disabled:opacity-30 ${active ? "bg-signal/15 text-signal" : "text-faint hover:bg-raise hover:text-bone"}`}
    >
      <Icon d={d} dots={dots} />
    </button>
  );
}

function StyleIcon({ style }: { style: StyleKey }) {
  if (style === "line") return <Icon d="M1.5 12l4-5 3 3 6-7" />;
  if (style === "area") return <Icon d="M1.5 12l4-5 3 3 6-7M1.5 14h13" />;
  if (style === "bars") return <Icon d="M4 3v10M2.5 5H4M4 10h1.5M10 4v9M8.5 7H10M10 11h1.5" />;
  return (
    <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
      <path d="M4 2v12M12 3v10M8 5v8" stroke="currentColor" strokeWidth="1" />
      <rect x="2.5" y="5" width="3" height="5" fill={style === "hollow" ? "var(--color-panel, #15161B)" : "currentColor"} stroke="currentColor" />
      <rect x="10.5" y="5.5" width="3" height="4" fill="none" stroke="currentColor" />
      <rect x="6.5" y="7" width="3" height="4" fill="currentColor" />
    </svg>
  );
}

function Menu({ label, title, children }: { label: React.ReactNode; title: string; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", out);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", out);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <>
      <button
        ref={btn}
        onClick={() => {
          const r = btn.current?.getBoundingClientRect();
          const host = btn.current?.closest("[data-chart-root]")?.getBoundingClientRect();
          if (r && host) setPos({ left: r.left - host.left, top: r.bottom - host.top + 4 });
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        aria-haspopup="menu"
        title={title}
        className={`flex items-center gap-1.5 rounded-md px-2 py-1 ${open ? "bg-raise text-bone" : "text-faint hover:text-bone"}`}
      >
        {label}
        <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden="true">
          <path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>
      {open && pos && (
        <div
          ref={ref}
          role="menu"
          style={{ left: pos.left, top: pos.top }}
          className="absolute z-30 min-w-[220px] rounded-lg border border-graphite bg-ink/95 p-1 text-[12px] shadow-2xl shadow-black/60 backdrop-blur"
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </>
  );
}

function MenuItem({ active, check, onClick, children }: { active: boolean; check?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      role={check ? "menuitemcheckbox" : "menuitemradio"}
      aria-checked={active}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left ${active ? "text-bone" : "text-muted"} hover:bg-raise hover:text-bone`}
    >
      <span className={`grid size-3.5 shrink-0 place-items-center rounded-sm border ${active ? "border-signal bg-signal text-ink" : "border-graphite"}`}>
        {active && (
          <svg viewBox="0 0 10 10" className="size-2.5" aria-hidden="true">
            <path d="M2 5.2l2 2 4-4.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        )}
      </span>
      {children}
    </button>
  );
}
