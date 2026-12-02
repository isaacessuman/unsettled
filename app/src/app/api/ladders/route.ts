import { connection as dynamicRequest } from "next/server";
import { options, serve, snapshot } from "@/lib/publicApi";

/**
 * Every Unsettled ladder: for each strike, the market's live probability that SOL
 * settles below it (pm-AMM price), the implied volatility that price means, and the
 * money in the pool. Settled ladders include the Pyth settlement price and winners.
 */
export const OPTIONS = options;

export async function GET(req: Request) {
  await dynamicRequest();
  return serve(req, 10, async () => {
    const snap = await snapshot();
    return {
      solUsd: snap.spotMicro === null ? null : snap.spotMicro / 1e6,
      now: snap.now,
      ladders: snap.ladders.map((l) => ({
        id: l.id,
        account: l.address,
        expiresAt: l.expiryTs,
        settled: l.settled,
        settlePriceUsd: l.settled ? l.settlePriceMicro / 1e6 : null,
        strikes: l.strikes
          .filter((s) => s.created)
          .map((s) => ({
            strikeUsd: s.strikeMicro / 1e6,
            market: s.market,
            probBelow: s.probBelow === null ? null : +s.probBelow.toFixed(5),
            impliedVol: s.sigma === null ? null : +(s.sigma * 100).toFixed(2),
            poolUsd: +(s.valueMicro / 1e6).toFixed(2),
            resolved: s.resolved || !!s.pool?.resolved,
            winner: s.pool?.resolved ? (s.pool.winningSide === 1 ? "below" : "at_or_above") : null,
          })),
      })),
    };
  });
}
