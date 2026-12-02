"use client";
import { useState } from "react";
import { useMarket } from "@/lib/store";
import { useActions } from "@/lib/actions";
import { entryBps, equity, freeCollateral, liquidationBps, maintenanceMargin, notional, pendingFunding } from "@/lib/math";
import { Button, Card, Field, Num, Row, Usd } from "./ui";

export function PositionCard({ compact = false }: { compact?: boolean }) {
  const { snap, slot, usdc } = useMarket();
  const { closePosition, withdraw, deposit, cancel, connected } = useActions();
  const [amt, setAmt] = useState("");
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [busy, setBusy] = useState(false);

  const perp = snap?.perp;
  const idx = snap?.index;
  if (!connected) {
    return (
      <Card title="Your position">
        <p className="px-4 py-6 text-sm text-muted">Connect a wallet to see your position.</p>
      </Card>
    );
  }
  if (!perp || !idx) return null;
  const t = slot >= 0 ? perp.traders[slot] : null;
  const ix = idx.emaBps;
  const eq = t ? equity(perp, t, ix) : 0;
  const upnl = t ? t.quote + notional(t.position, ix) - pendingFunding(perp, t) : 0;
  const liq = t ? liquidationBps(perp, t) : null;
  const mm = t ? maintenanceMargin(perp, t, ix) : 0;
  const health = t && t.position !== 0 && mm > 0 ? Math.max(0, Math.min(1, (eq - mm) / eq)) : 1;
  // Withdraw settles funding first, including what accrues before the transaction lands.
  // While FEAR30 is stale only flat accounts with no orders can withdraw (perp_ix.rs handle_withdraw).
  const lockedByStale = !!t && !!snap?.stale && (t.position !== 0 || t.openBids > 0 || t.openAsks > 0);
  const free = t && !lockedByStale ? Math.max(0, freeCollateral(perp, t, slot, ix, snap!.now + 60)) : 0;
  const myOrders = [...perp.bids.map((o) => ({ ...o, side: "buy" as const })), ...perp.asks.map((o) => ({ ...o, side: "sell" as const }))].filter((o) => o.trader === slot);

  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
      setAmt("");
    } catch {
      // Every action in useActions shows its own error toast.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Your position"
      right={
        t && t.position !== 0 ? (
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${t.position > 0 ? "bg-signal/15 text-signal" : "bg-alert/15 text-alert"}`}>
            {t.position > 0 ? "LONG" : "SHORT"} {Math.abs(t.position).toLocaleString()}
          </span>
        ) : null
      }
    >
      <div className="px-4 py-3">
        {!t ? (
          <p className="py-2 text-sm text-muted">No account yet. Your first deposit or trade opens one.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 pb-3">
              <div>
                <p className="text-[11px] uppercase tracking-[0.08em] text-faint">Unrealised P&amp;L</p>
                <Usd micro={upnl} signed className={`text-xl ${upnl > 0 ? "text-signal" : upnl < 0 ? "text-alert" : "text-bone"}`} />
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-[0.08em] text-faint">Equity</p>
                <Usd micro={eq} className="text-xl" />
              </div>
            </div>
            {t.position !== 0 && (
              <div className="mb-2">
                <div className="mb-1 flex justify-between text-[11px] text-faint">
                  <span>Margin health</span>
                  <span className="num">{Math.round(health * 100)}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-graphite">
                  <div className={`h-full rounded-full transition-all ${health > 0.5 ? "bg-signal" : health > 0.2 ? "bg-bone" : "bg-alert"}`} style={{ width: `${health * 100}%` }} />
                </div>
              </div>
            )}
            <Row k="Entry" v={t.position ? <Num value={entryBps(t) / 100} /> : "—"} />
            <Row k="FEAR30 (smoothed)" v={<Num value={ix / 100} />} />
            <Row k="Liquidation at" hint="Smoothed FEAR30 level where your equity hits maintenance margin." v={liq ? <Num value={liq / 100} /> : "None"} tone={liq ? "alert" : "muted"} />
            <Row k="Collateral" v={<Usd micro={t.collateral} />} />
            <Row k="Free to withdraw" hint="Collateral not needed for margin. Unrealised profit becomes withdrawable once you close." v={<Usd micro={free} />} />
            {t.position !== 0 && (
              <Button tone="ghost" className="mt-3 w-full" disabled={busy} onClick={() => run(() => closePosition())}>
                Close position at market
              </Button>
            )}
          </>
        )}

        {!compact && myOrders.length > 0 && (
          <div className="mt-4 border-t border-graphite pt-3">
            <div className="mb-1 flex items-center justify-between">
              <p className="text-xs text-muted">Open orders</p>
              <button className="text-xs text-muted hover:text-bone" onClick={() => run(() => cancel(0))}>Cancel all</button>
            </div>
            {myOrders.map((o) => (
              <div key={o.id} className="flex items-center justify-between py-1 text-[13px]">
                <span className={`num ${o.side === "buy" ? "text-signal" : "text-alert"}`}>{o.side === "buy" ? "Bid" : "Ask"} {o.qty.toLocaleString()} @ {(o.priceBps / 100).toFixed(2)}</span>
                <button className="text-xs text-faint hover:text-bone" onClick={() => run(() => cancel(o.id))}>Cancel</button>
              </div>
            ))}
          </div>
        )}

        {!compact && (
          <div className="mt-4 border-t border-graphite pt-3">
            <div className="mb-2 flex gap-3 text-xs">
              {(["deposit", "withdraw"] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)} className={mode === m ? "text-bone" : "text-faint hover:text-muted"}>
                  {m === "deposit" ? "Deposit" : "Withdraw"}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <Field
                  label={mode === "deposit" ? `Wallet: ${usdc !== null ? (usdc / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 }) : "—"} USDC` : `Free: ${(free / 1e6).toFixed(2)} USDC`}
                  suffix="USDC"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amt}
                  onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))}
                />
              </div>
              <Button
                tone="ghost"
                className="mt-[22px] h-[46px] py-0"
                disabled={busy || !(+amt > 0) || (mode === "withdraw" && (slot < 0 || +amt * 1e6 > free))}
                onClick={() => run(() => (mode === "deposit" ? deposit(Math.round(+amt * 1e6)) : withdraw(Math.round(+amt * 1e6))))}
              >
                {mode === "deposit" ? "Deposit" : "Withdraw"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
