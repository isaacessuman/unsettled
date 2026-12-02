// Shared plumbing for the free public API (/api/fear30, /api/ladders, /api/perp, …):
// open CORS, a per-IP rate limit and short server-side caches, so traffic costs one
// RPC read per cache window no matter how many people call it.
import { Connection } from "@solana/web3.js";
import { fetchSnapshot, type Snapshot } from "./chain";
import { RPC_URL } from "./config";

export const API_CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,OPTIONS" };
const LIMIT_PER_MIN = Number(process.env.PUBLIC_API_PER_MIN ?? 60);
export const apiConn = () => new Connection(process.env.FEED_RPC_URL ?? RPC_URL, "confirmed");

// Best-effort, per server instance. Fine for a public read-only API.
const hits = new Map<string, number[]>();
function allowed(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= LIMIT_PER_MIN) return false;
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 10_000) hits.clear();
  return true;
}

const cache = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  let p = inflight.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load().finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  const value = await p;
  cache.set(key, { at: Date.now(), value });
  return value;
}

export const snapshot = () => cached<Snapshot>("snapshot", 5_000, () => fetchSnapshot(apiConn()));

/** Wrap a GET handler: rate limit, CORS, cache headers, friendly errors. */
export async function serve(req: Request, maxAgeSecs: number, body: () => Promise<unknown>) {
  if (!allowed(req)) {
    return Response.json({ error: `Rate limit: ${LIMIT_PER_MIN} requests a minute per IP` }, { status: 429, headers: { ...API_CORS, "Retry-After": "60" } });
  }
  try {
    return Response.json(await body(), { headers: { ...API_CORS, "Cache-Control": `public, max-age=${maxAgeSecs}` } });
  } catch {
    return Response.json({ error: "RPC unavailable, try again shortly" }, { status: 503, headers: API_CORS });
  }
}

export const options = () => new Response(null, { headers: API_CORS });
export const pct = (bps: number) => bps / 100;
