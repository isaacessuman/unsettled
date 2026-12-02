import { connection as dynamicRequest } from "next/server";
import { Connection } from "@solana/web3.js";
import { fetchSnapshot } from "@/lib/chain";
import { INDEX_PDA, INDEX_STALE_SECS, PROGRAM_ID, RPC_URL } from "@/lib/config";

/**
 * FEAR30 as a public feed: SOL 30-day implied volatility from PREDICT pm-AMM
 * ladders, read straight from the on-chain index account. Free, no key, CORS open.
 * On-chain programs should read the account itself (see docs/FEED.md).
 */
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,OPTIONS" };
const RPC = process.env.FEED_RPC_URL ?? RPC_URL;

let cache: { at: number; body: unknown } | null = null;

export async function OPTIONS() {
  return new Response(null, { headers: CORS });
}

export async function GET() {
  await dynamicRequest();
  if (!cache || Date.now() - cache.at > 10_000) {
    try {
      const snap = await fetchSnapshot(new Connection(RPC, "confirmed"));
      const i = snap.index;
      cache = {
        at: Date.now(),
        body: i
          ? {
              fear30: i.fear30Bps / 100,
              fear30Ema: i.emaBps / 100,
              unit: "annualised implied volatility, %",
              solUsd: i.spotMicro / 1e6,
              updatedAt: i.updatedTs,
              ageSecs: snap.now - i.updatedTs,
              stale: snap.stale,
              staleAfterSecs: INDEX_STALE_SECS,
              depthUsd: i.depthMicro / 1e6,
              laddersUsed: i.laddersUsed,
              strikesUsed: i.strikesUsed,
              ladderVol: i.ladderIds.slice(0, i.laddersUsed).map((id, k) => ({ ladder: id, vol: i.ladderVolBps[k] / 100 })),
              updates: i.updateCount,
              account: INDEX_PDA.toBase58(),
              program: PROGRAM_ID.toBase58(),
              docs: "https://github.com/isaacessuman/unsettled/blob/main/docs/FEED.md",
            }
          : { error: "Index not initialised on this network" },
      };
    } catch {
      return Response.json({ error: "RPC unavailable, try again shortly" }, { status: 503, headers: CORS });
    }
  }
  return Response.json(cache.body, { headers: { ...CORS, "Cache-Control": "public, max-age=10" } });
}
