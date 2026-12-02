import { connection as dynamicRequest } from "next/server";
import { fetchHistory, type IndexPoint } from "@/lib/chain";
import { apiConn, cached, options, serve } from "@/lib/publicApi";

/**
 * FEAR30 over time, rebuilt from the index account's transaction logs (every
 * update_index logs the reading). `?hours=24` (1–168).
 */
export const OPTIONS = options;
const MAX_PAGES = 10; // 200 signatures each

async function load(): Promise<IndexPoint[]> {
  const conn = apiConn();
  const points: IndexPoint[] = [];
  let before: string | undefined;
  const floor = Date.now() / 1000 - 168 * 3600;
  for (let page = 0; page < MAX_PAGES; page++) {
    const h = await fetchHistory(conn, 0, undefined, 200, before);
    points.push(...h.points);
    if (!h.full || !h.oldest || (h.points[0]?.time ?? 0) < floor) break;
    before = h.oldest;
  }
  return points.sort((a, b) => a.time - b.time);
}

export async function GET(req: Request) {
  await dynamicRequest();
  const hours = Math.min(168, Math.max(1, Number(new URL(req.url).searchParams.get("hours")) || 24));
  return serve(req, 60, async () => {
    const all = await cached("history", 60_000, load);
    const since = (all.at(-1)?.time ?? Date.now() / 1000) - hours * 3600;
    const points = all.filter((p) => p.time >= since);
    return {
      hours,
      unit: "annualised implied volatility, %",
      points: points.map((p) => ({ t: p.time, fear30: p.fear30 / 100, ema: p.ema / 100, solUsd: p.spot / 1e6 })),
    };
  });
}
