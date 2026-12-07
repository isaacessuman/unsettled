"use client";
import { useMarket } from "@/lib/store";
import { IS_DEVNET, IS_LOCAL, RPC_URL } from "@/lib/config";

/** One line under the header when the app can't show a live market. */
export function StatusBanner() {
  const { snap, error } = useMarket();
  let msg: string | null = null;
  let tone = "border-alert/30 bg-alert/10 text-alert";
  if (error && !snap) {
    msg = IS_LOCAL
      ? `Can't reach the local fork at ${RPC_URL}. Start it with ./scripts/surfnet.sh; retrying every few seconds.`
      : `Can't reach Solana${IS_DEVNET ? " devnet" : ""} right now. Retrying every few seconds.`;
  } else if (error) {
    msg = "Connection to Solana is flaky. Showing the last data we got; retrying.";
    tone = "border-graphite bg-raise text-muted";
  } else if (snap && (!snap.index || !snap.perp)) {
    msg = "Unsettled isn't initialised on this network yet.";
    tone = "border-graphite bg-raise text-muted";
  } else if (snap?.stale) {
    msg = "FEAR30 hasn't been updated for over 30 minutes. Opening new positions is paused; closing still works.";
    tone = "border-graphite bg-raise text-bone";
  }
  if (!msg) return null;
  return (
    <div role="status" className={`border-b px-4 py-2 text-center text-xs ${tone}`}>
      {msg}
    </div>
  );
}
