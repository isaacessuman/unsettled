import type { Fill, IndexPoint } from "./chain";

export type Candle = { time: number; open: number; high: number; low: number; close: number; ema: number; volume: number; buyVol: number };

export const INTERVALS = [
  { key: "1m", secs: 60 },
  { key: "5m", secs: 300 },
  { key: "15m", secs: 900 },
  { key: "1h", secs: 3600 },
] as const;
export type IntervalKey = (typeof INTERVALS)[number]["key"];

/**
 * OHLC candles of the raw FEAR30 reading per interval (in index points), with the
 * smoothed value at the close and traded contracts from the tape. Each candle opens
 * at the previous close so the chart has no gaps between buckets.
 */
export function buildCandles(points: IndexPoint[], fills: Fill[], secs: number): Candle[] {
  const out: Candle[] = [];
  let cur: Candle | null = null;
  for (const p of points) {
    const t = Math.floor(p.time / secs) * secs;
    const v = p.fear30 / 100;
    if (!cur || cur.time !== t) {
      const open: number = cur ? cur.close : v;
      cur = { time: t, open, high: Math.max(open, v), low: Math.min(open, v), close: v, ema: p.ema / 100, volume: 0, buyVol: 0 };
      out.push(cur);
    } else {
      cur.high = Math.max(cur.high, v);
      cur.low = Math.min(cur.low, v);
      cur.close = v;
      cur.ema = p.ema / 100;
    }
  }
  if (out.length) {
    const byTime = new Map(out.map((c) => [c.time, c]));
    for (const f of fills) {
      const c = byTime.get(Math.floor(f.time / secs) * secs);
      if (!c) continue;
      c.volume += f.qty;
      if (f.side === "buy") c.buyVol += f.qty;
    }
  }
  return out;
}
