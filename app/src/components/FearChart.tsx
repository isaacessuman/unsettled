"use client";
import { useEffect, useRef } from "react";
import { AreaSeries, ColorType, createChart, CrosshairMode, LineSeries, LineStyle, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import type { IndexPoint } from "@/lib/chain";

type Props = { points: IndexPoint[]; markBps?: number | null; className?: string; showRaw?: boolean; fitKey?: string };

/** FEAR30 (smoothed) as the main line, raw reading as a faint line, mark as a price line. */
export function FearChart({ points, markBps, className = "h-[260px] sm:h-[340px]", showRaw = true, fitKey = "" }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const ema = useRef<ISeriesApi<"Area"> | null>(null);
  const raw = useRef<ISeriesApi<"Line"> | null>(null);
  const markLine = useRef<ReturnType<ISeriesApi<"Area">["createPriceLine"]> | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#9C9A94", fontFamily: "var(--font-jetbrains), monospace", fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: "rgba(242,240,234,0.04)" }, horzLines: { color: "rgba(242,240,234,0.04)" } },
      rightPriceScale: { borderColor: "#2A2B31", scaleMargins: { top: 0.15, bottom: 0.1 } },
      timeScale: { borderColor: "#2A2B31", timeVisible: true, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Magnet, vertLine: { color: "#64635E", labelBackgroundColor: "#2A2B31" }, horzLine: { color: "#64635E", labelBackgroundColor: "#2A2B31" } },
      localization: { priceFormatter: (p: number) => p.toFixed(2) },
    });
    if (showRaw) {
      raw.current = c.addSeries(LineSeries, { color: "rgba(242,240,234,0.28)", lineWidth: 1, lineStyle: LineStyle.Solid, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: "" });
    }
    ema.current = c.addSeries(AreaSeries, {
      lineColor: "#C6F432",
      lineWidth: 2,
      topColor: "rgba(198,244,50,0.18)",
      bottomColor: "rgba(198,244,50,0)",
      priceLineColor: "#C6F432",
      priceLineStyle: LineStyle.Dotted,
    });
    chart.current = c;
    return () => {
      c.remove();
      chart.current = null;
      ema.current = null;
      raw.current = null;
      markLine.current = null;
    };
  }, [showRaw]);

  useEffect(() => {
    if (!ema.current) return;
    const seen = new Set<number>();
    const pts = points.filter((p) => (seen.has(p.time) ? false : (seen.add(p.time), true)));
    ema.current.setData(pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.ema / 100 })));
    raw.current?.setData(pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.fear30 / 100 })));
  }, [points]);

  // Refit only when the caller changes the window, not on every new point.
  useEffect(() => {
    chart.current?.timeScale().fitContent();
  }, [fitKey]);

  useEffect(() => {
    if (!ema.current) return;
    if (markLine.current) ema.current.removePriceLine(markLine.current);
    markLine.current = markBps
      ? ema.current.createPriceLine({ price: markBps / 100, color: "#F2F0EA", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "mark" })
      : null;
  }, [markBps, points]);

  return <div ref={el} className={`w-full ${className}`} />;
}
