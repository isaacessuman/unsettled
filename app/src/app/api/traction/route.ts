import { connection as dynamicRequest } from "next/server";
import { Connection } from "@solana/web3.js";
import { computeTraction, type Traction } from "@/lib/traction";
import { RPC_URL } from "@/lib/config";
import { allowed } from "@/lib/publicApi";

// Scanning history is slow on a public RPC, so one result is shared for a minute,
// and a failure is remembered briefly so a flaky RPC isn't hammered.
export const maxDuration = 30;
const RPC = process.env.TRACTION_RPC_URL ?? RPC_URL;
const TTL_MS = 60_000;
const FAIL_TTL_MS = 20_000;
let cache: { at: number; data: Traction } | null = null;
let failedAt = 0;
let inflight: Promise<Traction> | null = null;

export async function GET(req: Request) {
  await dynamicRequest();
  if (!allowed(req, "traction", 30)) return Response.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "60" } });
  const fresh = cache && Date.now() - cache.at < TTL_MS;
  if (!fresh && Date.now() - failedAt > FAIL_TTL_MS) {
    inflight ??= computeTraction(new Connection(RPC, "confirmed")).finally(() => (inflight = null));
    try {
      cache = { at: Date.now(), data: await inflight };
    } catch {
      failedAt = Date.now();
    }
  }
  if (!cache) return Response.json({ error: "RPC unavailable, try again shortly" }, { status: 503 });
  return Response.json(cache.data, { headers: { "cache-control": "public, max-age=30" } });
}
