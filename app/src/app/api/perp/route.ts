import { connection as dynamicRequest } from "next/server";
import { LOT_MICRO_PER_BP, PERP_PDA } from "@/lib/config";
import { fundingRatePct, markBps, oiCap } from "@/lib/math";
import { options, pct, serve, snapshot } from "@/lib/publicApi";

/** The FEAR30 perp: order book by price level, mark, funding, open interest and fees. */
export const OPTIONS = options;

const levels = (os: { priceBps: number; qty: number }[]) => {
  const m = new Map<number, number>();
  for (const o of os) m.set(o.priceBps, (m.get(o.priceBps) ?? 0) + o.qty);
  return [...m].map(([p, qty]) => ({ price: pct(p), contracts: qty }));
};

export async function GET(req: Request) {
  await dynamicRequest();
  return serve(req, 5, async () => {
    const { perp: p, index: i, stale } = await snapshot();
    if (!p || !i) return { error: "Perp not initialised on this network" };
    return {
      market: "FEAR30-PERP",
      account: PERP_PDA.toBase58(),
      contract: `$${LOT_MICRO_PER_BP / 1e6} per FEAR30 bp: at FEAR30 80.00, one contract is $0.80 notional`,
      index: pct(i.emaBps),
      mark: pct(markBps(p, i.emaBps)),
      lastTrade: p.lastTradeBps ? pct(p.lastTradeBps) : null,
      fundingPctPerDay: +fundingRatePct(p, i.emaBps).toFixed(4),
      openInterest: p.openInterest,
      openInterestCap: oiCap(p, i.depthMicro, i.emaBps),
      indexStale: stale,
      fees: { takerPct: pct(p.takerFeeBps), liquidationPct: pct(p.liqFeeBps) },
      margin: { initialPct: pct(p.imBps), maintenancePct: pct(p.mmBps) },
      // Risk changes are timelocked a day; anyone can apply them after effectiveAt.
      pendingRiskChange: p.pendingRisk
        ? {
            effectiveAt: new Date(p.pendingRisk.effectiveTs * 1000).toISOString(),
            margin: { initialPct: pct(p.pendingRisk.imBps), maintenancePct: pct(p.pendingRisk.mmBps) },
            fees: { takerPct: pct(p.pendingRisk.takerFeeBps), liquidationPct: pct(p.pendingRisk.liqFeeBps) },
            maxPosition: p.pendingRisk.maxPosition,
            maxOpenInterest: p.pendingRisk.maxOpenInterest,
          }
        : null,
      insuranceUsd: p.insurance / 1e6,
      traders: p.traderCount,
      bids: levels(p.bids),
      asks: levels(p.asks),
    };
  });
}
