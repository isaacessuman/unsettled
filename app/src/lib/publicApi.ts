// Shared plumbing for the free public API (/api/fear30, /api/ladders, /api/perp, …):
// open CORS, a per-IP rate limit and short server-side caches, so traffic costs one
// RPC read per cache window no matter how many people call it.
import { Connection } from "@solana/web3.js";
import { fetchSnapshot, type Snapshot } from "./chain";
import { RPC_URL } from "./config";

export const API_CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,OPTIONS" };
const envLimit = Number(process.env.PUBLIC_API_PER_MIN);
const LIMIT_PER_MIN = Number.isFinite(envLimit) && envLimit > 0 ? envLimit : 60;
export const apiConn = () => new Connection(process.env.FEED_RPC_URL ?? RPC_URL, "confirmed");

// Best-effort, per server instance. Fine for a public read-only API.
const hits = new Map<string, number[]>();
/**
 * The caller's IP. On Vercel (x-vercel-forwarded-for) and Netlify (x-nf-client-connection-ip)
 * the platform sets the header and clients can't forge it. Elsewhere we take the last x-forwarded-for hop, the one our own proxy added
 * (earlier hops are whatever the client sent).
 */
export const clientIp = (req: Request) =>
  (process.env.VERCEL ? req.headers.get("x-vercel-forwarded-for") : null) ||
  (process.env.NETLIFY ? req.headers.get("x-nf-client-connection-ip") : null) ||
  req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ||
  req.headers.get("x-real-ip") ||
  "local";
/** True if this IP is under `limit` requests a minute in `bucket` (and counts this one). */
export function allowed(req: Request, bucket = "api", limit = LIMIT_PER_MIN) {
  const key = `${bucket}:${clientIp(req)}`;
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= limit) return false;
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 20_000) for (const k of [...hits.keys()].slice(0, 5_000)) hits.delete(k);
  return true;
}

const cache = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
const FAIL_TTL_MS = 3_000;
const failures = new Map<string, { at: number; err: unknown }>();

export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  // A recent failure is replayed briefly, so a down RPC isn't hammered by every request.
  const fail = failures.get(key);
  if (fail && Date.now() - fail.at < FAIL_TTL_MS) throw fail.err;
  let p = inflight.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load()
      .catch((err) => {
        failures.set(key, { at: Date.now(), err });
        throw err;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  const value = await p;
  failures.delete(key);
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
