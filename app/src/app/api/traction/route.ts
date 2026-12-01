import { connection as dynamicRequest } from "next/server";
import { Connection } from "@solana/web3.js";
import { computeTraction, type Traction } from "@/lib/traction";

// Scanning history is slow on a public RPC, so one result is shared for a minute.
const RPC = process.env.TRACTION_RPC_URL ?? process.env.NEXT_PUBLIC_RPC_URL ?? "http://127.0.0.1:8899";
const TTL_MS = 60_000;
let cache: { at: number; data: Traction } | null = null;
let inflight: Promise<Traction> | null = null;

export async function GET() {
  await dynamicRequest();
  if (!cache || Date.now() - cache.at > TTL_MS) {
    inflight ??= computeTraction(new Connection(RPC, "confirmed")).finally(() => (inflight = null));
    try {
      cache = { at: Date.now(), data: await inflight };
    } catch (e) {
      if (!cache) return Response.json({ error: String(e) }, { status: 502 });
    }
  }
  return Response.json(cache.data, { headers: { "cache-control": "public, max-age=30" } });
}
