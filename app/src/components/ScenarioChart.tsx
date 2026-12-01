"use client";
import { useMemo, useState } from "react";
import { fmtSigned, hedgeScenario, type HedgePlan } from "@/lib/math";

type Props = { lpUsd: number; rangePct: number | null; plan: HedgePlan };

/** LP vs hedged P&L across where FEAR30 could be in 30 days. */
export function ScenarioChart({ lpUsd, rangePct, plan }: Props) {
  const W = 560, H = 240, PL = 52, PR = 12, PT = 14, PB = 28;
  const [hover, setHover] = useState<number | null>(null);
  const now = plan.sigma * 100;
  const lo = Math.max(10, Math.floor(now - 45));
  const hi = Math.ceil(now + 75);

  const data = useMemo(() => {
    const xs: number[] = [];
    for (let v = lo; v <= hi; v += 1) xs.push(v);
    return xs.map((v) => ({ v, ...hedgeScenario(lpUsd, rangePct, plan, v / 100) }));
  }, [lo, hi, lpUsd, rangePct, plan]);

  const ys = data.flatMap((d) => [d.lp, d.net, d.hedge]);
  const yMin = Math.min(0, ...ys), yMax = Math.max(0, ...ys);
  const pad = (yMax - yMin) * 0.08 || 1;
  const sx = (v: number) => PL + ((v - lo) / (hi - lo)) * (W - PL - PR);
  const sy = (y: number) => PT + (1 - (y - (yMin - pad)) / (yMax + pad - (yMin - pad))) * (H - PT - PB);
  const path = (k: "lp" | "net" | "hedge") => data.map((d, i) => `${i ? "L" : "M"}${sx(d.v).toFixed(1)} ${sy(d[k]).toFixed(1)}`).join(" ");
  const ticks = niceTicks(yMin - pad, yMax + pad, 4);
  const h = hover !== null ? data.find((d) => d.v === hover) : null;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none select-none"
        onPointerMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W;
          const v = Math.round(lo + ((x - PL) / (W - PL - PR)) * (hi - lo));
          setHover(Math.min(hi, Math.max(lo, v)));
        }}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label="Profit and loss of your LP with and without the hedge, across FEAR30 levels"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PL} x2={W - PR} y1={sy(t)} y2={sy(t)} stroke={t === 0 ? "#64635E" : "rgba(242,240,234,0.06)"} strokeDasharray={t === 0 ? "3 3" : undefined} />
            <text x={PL - 8} y={sy(t) + 3.5} textAnchor="end" className="fill-faint font-mono text-[10px]">
              {fmtK(t)}
            </text>
          </g>
        ))}
        {[lo, Math.round(now), hi].map((v) => (
          <text key={v} x={sx(v)} y={H - 8} textAnchor={v === lo ? "start" : v === hi ? "end" : "middle"} className="fill-faint font-mono text-[10px]">
            {v === Math.round(now) ? `today ${v}` : v}
          </text>
        ))}
        <line x1={sx(now)} x2={sx(now)} y1={PT} y2={H - PB} stroke="rgba(242,240,234,0.15)" />
        <path d={path("lp")} fill="none" stroke="#FF4D4D" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <path d={path("hedge")} fill="none" stroke="rgba(242,240,234,0.35)" strokeWidth="1.25" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        <path d={path("net")} fill="none" stroke="#C6F432" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
        {h && (
          <g>
            <line x1={sx(h.v)} x2={sx(h.v)} y1={PT} y2={H - PB} stroke="#F2F0EA" strokeOpacity="0.4" />
            <circle cx={sx(h.v)} cy={sy(h.lp)} r="3.5" fill="#FF4D4D" />
            <circle cx={sx(h.v)} cy={sy(h.net)} r="3.5" fill="#C6F432" />
          </g>
        )}
      </svg>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-alert" /> LP alone</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-signal" /> LP + hedge</span>
        <span className="flex items-center gap-1.5"><span className="h-px w-4 border-t border-dashed border-bone/40" /> Hedge only</span>
        <span className="ml-auto num text-bone">
          {h ? (
            <>
              FEAR30 {h.v}: LP <span className="text-alert">{fmtSigned(h.lp, 0)}</span> · hedged <span className="text-signal">{fmtSigned(h.net, 0)}</span>
            </>
          ) : (
            <span className="text-faint">Hover to explore</span>
          )}
        </span>
      </div>
    </div>
  );
}

function niceTicks(min: number, max: number, n: number) {
  const span = max - min;
  const step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0 || 1));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? mag * 10;
  const out: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max; t += step) out.push(Math.round(t * 1e6) / 1e6);
  return out;
}

function fmtK(v: number) {
  const a = Math.abs(v);
  const s = a >= 1000 ? `${(a / 1000).toFixed(a >= 10_000 ? 0 : 1)}k` : a.toFixed(0);
  return `${v < 0 ? "−" : v > 0 ? "+" : ""}$${s}`;
}
