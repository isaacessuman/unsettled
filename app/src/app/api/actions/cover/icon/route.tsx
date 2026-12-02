import { ImageResponse } from "next/og";
import { connection as dynamicRequest } from "next/server";
import { findStrike, fmtDateUtc, isKey, usdK } from "@/lib/blink";

/** Square card for the Blink: the strike, the date and the live odds. */
export async function GET(req: Request) {
  await dynamicRequest();
  const url = new URL(req.url);
  const market = url.searchParams.get("market");
  const side = url.searchParams.get("side") === "no" ? "no" : "yes";
  const p = isKey(market) ? await findStrike(market).catch(() => null) : null;
  const chance = p ? (side === "yes" ? p.strike.probBelow! : 1 - p.strike.probBelow!) : null;
  const tone = side === "yes" ? "#FF5A4E" : "#C6F432";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0B0B0F", color: "#F2F0EA", padding: 56 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <svg width="44" height="44" viewBox="0 0 32 32">
            <path d="M3 17h6l2.6-10 3.2 18 2.7-12v4.5a4.5 4.5 0 0 0 9 0V10" fill="none" stroke="#C6F432" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span style={{ fontSize: 32, fontWeight: 600 }}>unsettled</span>
          <span style={{ fontSize: 24, color: "#9C9A94", marginLeft: "auto" }}>Crash cover</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: "auto" }}>
          <span style={{ fontSize: 34, color: "#9C9A94" }}>Pays $1 per contract if</span>
          <span style={{ fontSize: 76, fontWeight: 700, letterSpacing: -2, lineHeight: 1.05, color: tone }}>
            {p ? `SOL ${side === "yes" ? "below" : "above"} ${usdK(p.strike.strikeMicro)}` : "SOL crashes"}
          </span>
          <span style={{ fontSize: 34, marginTop: 8 }}>{p ? fmtDateUtc(p.ladder.expiryTs) : "Pick a price and a date"}</span>
          <div style={{ display: "flex", gap: 40, marginTop: 40, fontSize: 30, color: "#9C9A94" }}>
            <span>{chance === null ? "Live odds from pm-AMM" : `Odds ${(chance * 100).toFixed(1)}%`}</span>
            <span>{chance ? `${(1 / chance).toFixed(1)}× if right` : "Settled by Pyth"}</span>
          </div>
        </div>
      </div>
    ),
    // Odds change: let clients re-fetch (ImageResponse defaults to a year-long immutable cache).
    { width: 600, height: 600, headers: { "Cache-Control": "public, max-age=30" } },
  );
}
