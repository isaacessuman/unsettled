// Solana Actions (Blinks): shared headers and helpers for the Crash cover action.
import { Connection, PublicKey } from "@solana/web3.js";
import { type LadderState, type StrikeRow } from "./chain";
import { snapshot } from "./publicApi";
import { CLUSTER, RPC_URL } from "./config";

export const ACTION_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "X-Action-Version": "2.4",
  // Mainnet genesis hash. On the local fork the cluster is still a mainnet copy.
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

export const actionError = (message: string, status = 400) => Response.json({ message }, { status, headers: ACTION_HEADERS });

/** Markets this close to expiry aren't offered (matches the Crash cover page). */
export const MIN_LEFT_SECS = 90;
export const conn = () => new Connection(process.env.ACTIONS_RPC_URL ?? RPC_URL, "confirmed");
export const usdK = (micro: number) => `$${Math.round(micro / 1e6).toLocaleString("en-US")}`;
export const fmtDateUtc = (ts: number) =>
  new Date(ts * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false }) + " UTC";

export type Pick = { ladder: LadderState; strike: StrikeRow; now: number; spotMicro: number | null };

/** The requested market if it's a live Unsettled ladder strike, or the default: deepest crash strike of the nearest ladder. */
export async function findStrike(market: string | null): Promise<Pick | null> {
  // Shared 5-second snapshot, so Blink unfurls cost one RPC read however many people view them.
  const snap = await snapshot();
  const live = snap.ladders
    .filter((l) => !l.settled && l.expiryTs - snap.now > MIN_LEFT_SECS)
    .map((l) => ({ l, strikes: l.strikes.filter((s) => s.created && !s.resolved && s.probBelow !== null) }))
    .filter((x) => x.strikes.length)
    .sort((a, b) => a.l.expiryTs - b.l.expiryTs);
  if (market) {
    for (const { l, strikes } of live) {
      const s = strikes.find((x) => x.market === market);
      if (s) return { ladder: l, strike: s, now: snap.now, spotMicro: snap.spotMicro };
    }
    return null;
  }
  // Prefer a ladder with at least a day left, so a shared link stays useful.
  const pick = live.find((x) => x.l.expiryTs - snap.now > 86_400) ?? live.at(-1);
  if (!pick) return null;
  const s = [...pick.strikes].sort((a, b) => a.strikeMicro - b.strikeMicro)[0];
  return { ladder: pick.l, strike: s, now: snap.now, spotMicro: snap.spotMicro };
}

export const isKey = (s: string | null) => {
  try {
    return !!s && !!new PublicKey(s);
  } catch {
    return false;
  }
};

export const clusterNote = CLUSTER === "mainnet" ? "" : " (test network)";
