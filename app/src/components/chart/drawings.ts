// Drawing layer for the FEAR30 chart: trend lines, the in-progress draft and the measure box,
// rendered as a lightweight-charts series primitive so they pan and zoom with the data.
import type { IChartApi, ISeriesApi, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time } from "lightweight-charts";

export type Pt = { time: number; price: number };
export type Drawing = { id: string; kind: "trend"; a: Pt; b: Pt } | { id: string; kind: "hline"; price: number };
export type Draft = { kind: "trend" | "measure"; a: Pt; b: Pt; done?: boolean } | null;

type Scope = { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } };
type Target = { useMediaCoordinateSpace: (f: (s: Scope) => void) => void };

const BONE = "#F2F0EA",
  SIGNAL = "#C6F432",
  ALERT = "#FF4D4D",
  INK = "#0B0B0F";

export class DrawingLayer implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private request: (() => void) | null = null;
  items: Drawing[] = [];
  draft: Draft = null;
  hover: string | null = null;

  /** Converts a time (possibly between or past bars) to an x coordinate. */
  constructor(
    private xOf: (time: number) => number | null,
    private span: (a: number, b: number) => { bars: number; label: string },
  ) {}

  attached({ chart, series, requestUpdate }: SeriesAttachedParameter<Time>) {
    this.chart = chart;
    this.series = series;
    this.request = requestUpdate;
  }
  detached() {
    this.chart = this.series = this.request = null;
  }
  update() {
    this.request?.();
  }
  updateAllViews() {}

  y(price: number) {
    return this.series?.priceToCoordinate(price) ?? null;
  }

  /** The drawing within 6 px of (x, y), if any. */
  hit(x: number, y: number): string | null {
    let best: { id: string; d: number } | null = null;
    for (const it of this.items) {
      let d = Infinity;
      if (it.kind === "hline") {
        const py = this.y(it.price);
        if (py !== null) d = Math.abs(py - y);
      } else {
        const ax = this.xOf(it.a.time),
          ay = this.y(it.a.price),
          bx = this.xOf(it.b.time),
          by = this.y(it.b.price);
        if (ax !== null && ay !== null && bx !== null && by !== null) d = segDist(x, y, ax, ay, bx, by);
      }
      if (d < 6 && (!best || d < best.d)) best = { id: it.id, d };
    }
    return best?.id ?? null;
  }

  paneViews() {
    return [
      {
        zOrder: () => "top" as const,
        renderer: () => ({
          draw: (target: Target) => target.useMediaCoordinateSpace(({ context }) => this.draw(context)),
        }),
      },
    ];
  }

  private draw(ctx: CanvasRenderingContext2D) {
    if (!this.chart || !this.series) return;
    ctx.save();
    ctx.lineCap = "round";
    for (const it of this.items) {
      if (it.kind !== "trend") continue;
      this.trend(ctx, it.a, it.b, it.id === this.hover ? SIGNAL : BONE, false);
    }
    const d = this.draft;
    if (d?.kind === "trend") this.trend(ctx, d.a, d.b, SIGNAL, true);
    if (d?.kind === "measure") this.measure(ctx, d.a, d.b);
    ctx.restore();
  }

  private trend(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, color: string, dashed: boolean) {
    const ax = this.xOf(a.time),
      ay = this.y(a.price),
      bx = this.xOf(b.time),
      by = this.y(b.price);
    if (ax === null || ay === null || bx === null || by === null) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [x, y] of [
      [ax, ay],
      [bx, by],
    ]) {
      ctx.fillStyle = INK;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  private measure(ctx: CanvasRenderingContext2D, a: Pt, b: Pt) {
    const ax = this.xOf(a.time),
      ay = this.y(a.price),
      bx = this.xOf(b.time),
      by = this.y(b.price);
    if (ax === null || ay === null || bx === null || by === null) return;
    const up = b.price >= a.price;
    const col = up ? SIGNAL : ALERT;
    ctx.fillStyle = up ? "rgba(198,244,50,0.12)" : "rgba(255,77,77,0.12)";
    ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    const mx = (ax + bx) / 2,
      my = (ay + by) / 2;
    ctx.moveTo(mx, ay);
    ctx.lineTo(mx, by);
    ctx.moveTo(ax, my);
    ctx.lineTo(bx, my);
    ctx.stroke();
    ctx.setLineDash([]);
    const dp = b.price - a.price;
    const pct = a.price ? (dp / a.price) * 100 : 0;
    const s = this.span(a.time, b.time);
    const l1 = `${dp >= 0 ? "+" : "−"}${Math.abs(dp).toFixed(2)} (${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(2)}%)`;
    const l2 = `${s.bars} bars, ${s.label}`;
    ctx.font = "500 11px var(--font-jetbrains), ui-monospace, monospace";
    const w = Math.max(ctx.measureText(l1).width, ctx.measureText(l2).width) + 16;
    const bx0 = mx - w / 2,
      by0 = up ? Math.min(ay, by) - 44 : Math.max(ay, by) + 6;
    ctx.fillStyle = col;
    roundRect(ctx, bx0, by0, w, 38, 4);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(l1, mx, by0 + 12);
    ctx.fillText(l2, mx, by0 + 27);
  }
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax,
    dy = by - ay;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
