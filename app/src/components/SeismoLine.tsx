"use client";
import { useMemo } from "react";
import type { IndexPoint } from "@/lib/chain";

/** Decorative trace of the raw FEAR30 readings, drawn in once on load. */
export function SeismoLine({ points, className = "" }: { points: IndexPoint[]; className?: string }) {
  const W = 1200, H = 220;
  const d = useMemo(() => {
    const pts = points.slice(-160);
    if (pts.length < 2) {
      // Placeholder: calm line with one tremor.
      return `M0 ${H / 2} H${W * 0.45} L${W * 0.48} ${H * 0.15} L${W * 0.51} ${H * 0.88} L${W * 0.54} ${H * 0.35} L${W * 0.56} ${H / 2} H${W}`;
    }
    const vals = pts.map((p) => p.fear30);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const span = Math.max(hi - lo, 200);
    const mid = (hi + lo) / 2;
    return pts
      .map((p, i) => {
        const x = (i / (pts.length - 1)) * W;
        const y = H / 2 - ((p.fear30 - mid) / span) * H * 0.8;
        return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");
  }, [points]);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="fade" x1="0" x2="1">
          <stop offset="0" stopColor="#C6F432" stopOpacity="0" />
          <stop offset="0.25" stopColor="#C6F432" stopOpacity="0.55" />
          <stop offset="1" stopColor="#C6F432" stopOpacity="1" />
        </linearGradient>
      </defs>
      <path
        key={points.length > 1 ? "live" : "idle"}
        d={d}
        fill="none"
        stroke="url(#fade)"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray={1}
        className="animate-draw"
        style={{ strokeDashoffset: 1 }}
      />
    </svg>
  );
}
