import { connection as dynamicRequest } from "next/server";
import { INDEX_PDA, INDEX_STALE_SECS, PROGRAM_ID } from "@/lib/config";
import { options, pct, serve, snapshot } from "@/lib/publicApi";

/**
 * FEAR30 as a public feed: SOL 30-day implied volatility from PREDICT pm-AMM
 * ladders, read straight from the on-chain index account. Free, no key, CORS open.
 * On-chain programs should read the account itself (see docs/FEED.md).
 */
export const OPTIONS = options;

export async function GET(req: Request) {
  await dynamicRequest();
  return serve(req, 10, async () => {
    const snap = await snapshot();
    const i = snap.index;
    if (!i) return { error: "Index not initialised on this network" };
    return {
      fear30: pct(i.fear30Bps),
      fear30Ema: pct(i.emaBps),
      unit: "annualised implied volatility, %",
      solUsd: i.spotMicro / 1e6,
      updatedAt: i.updatedTs,
      ageSecs: snap.now - i.updatedTs,
      stale: snap.stale,
      staleAfterSecs: INDEX_STALE_SECS,
      depthUsd: i.depthMicro / 1e6,
      laddersUsed: i.laddersUsed,
      strikesUsed: i.strikesUsed,
      ladderVol: i.ladderIds.slice(0, i.laddersUsed).map((id, k) => ({ ladder: id, vol: pct(i.ladderVolBps[k]) })),
      updates: i.updateCount,
      account: INDEX_PDA.toBase58(),
      program: PROGRAM_ID.toBase58(),
      docs: "https://github.com/isaacessuman/unsettled/blob/main/docs/FEED.md",
    };
  });
}
