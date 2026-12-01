"use client";
import { useEffect, useState } from "react";

/**
 * Volmex SVIV: SOL implied volatility from the options market, as an
 * independent check on FEAR30 (which comes from prediction markets).
 * Public endpoint, no key, CORS open; hourly candles.
 */
const URL = "https://rest-v1.volmex.finance/public/iv/history";

export type SvivPoint = { time: number; value: number };

export async function fetchSviv(days = 7): Promise<SvivPoint[]> {
  const to = Math.floor(Date.now() / 1000);
  const from = to - days * 86_400;
  const r = await fetch(`${URL}?symbol=SVIV&resolution=60&from=${from}&to=${to}`);
  if (!r.ok) throw new Error(`Volmex ${r.status}`);
  const j: { s: string; t?: number[]; c?: number[] } = await r.json();
  if (j.s !== "ok" || !j.t || !j.c) return [];
  return j.t.map((t, i) => ({ time: t, value: j.c![i] })).filter((p) => Number.isFinite(p.value));
}

/** SVIV history, refreshed every 5 minutes. `null` while loading, `[]` if unavailable. */
export function useSviv(days = 7) {
  const [data, setData] = useState<SvivPoint[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchSviv(days)
        .then((d) => alive && setData(d))
        .catch(() => alive && setData((prev) => prev ?? []));
    load();
    const id = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [days]);
  return data;
}
