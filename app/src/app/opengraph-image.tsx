import { ImageResponse } from "next/og";

export const alt = "Unsettled: trade Solana's fear. FEAR30 perp and one-tap LP hedge.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  const line = "M0 250 H640 L690 120 L745 350 L790 195 L815 250 H950 L970 232 L990 266 L1005 250 H1200";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0B0B0F", color: "#F2F0EA", padding: 72, position: "relative" }}>
        <svg width="1200" height="630" viewBox="0 0 1200 630" style={{ position: "absolute", left: 0, top: 0 }}>
          <path d={line} fill="none" stroke="#C6F432" strokeWidth="5" strokeLinejoin="round" opacity="0.9" />
        </svg>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <svg width="56" height="56" viewBox="0 0 32 32">
            <path d="M3 17h6l2.6-10 3.2 18 2.7-12v4.5a4.5 4.5 0 0 0 9 0V10" fill="none" stroke="#C6F432" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span style={{ fontSize: 40, fontWeight: 600 }}>unsettled</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: "auto" }}>
          <span style={{ fontSize: 76, fontWeight: 700, letterSpacing: -3, lineHeight: 1.02 }}>Insurance for when Solana goes wild.</span>
          <span style={{ fontSize: 30, color: "#9C9A94", marginTop: 20 }}>FEAR30 perp · one-tap LP hedge · pm-AMM + Pyth · fully on-chain</span>
        </div>
      </div>
    ),
    size,
  );
}
