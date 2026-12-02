"use client";
import { useState } from "react";
import { useMarket } from "@/lib/store";
import { useActions } from "@/lib/actions";
import { equity, freeCollateral, initialMargin, maintenanceMargin, maxWithdrawMicro, notional } from "@/lib/math";
import { IS_LOCAL } from "@/lib/config";
import { Usd } from "./ui";
import { Tooltip } from "./Tooltip";

/** Account summary under the order ticket, with deposit and withdraw. */
export function AccountBox() {
  const { snap, slot, usdc } = useMarket();
  const { deposit, withdraw, faucet, connected } = useActions();
  const [mode, setMode] = useState<"deposit" | "withdraw" | null>(null);
  const [amt, setAmt] = useState("");
  const [busy, setBusy] = useState(false);
  if (!connected || !snap?.perp || !snap.index) return null;

  const perp = snap.perp;
  const ix = snap.index.emaBps;
  const t = slot >= 0 ? perp.traders[slot] : null;
  const eq = t ? equity(perp, t, ix) : 0;
  const im = t ? initialMargin(perp, t, slot, ix) : 0;
  const mm = t ? maintenanceMargin(perp, t, ix) : 0;
  // Withdraw settles funding first, including what accrues before the transaction lands.
  // While FEAR30 is stale only flat accounts with no orders can withdraw (perp_ix.rs handle_withdraw).
  const lockedByStale = !!t && snap.stale && (t.position !== 0 || t.openBids > 0 || t.openAsks > 0);
  const free = t && !lockedByStale ? Math.max(0, freeCollateral(perp, t, slot, ix, snap.now + 60)) : 0;
  const usage = eq > 0 ? Math.min(1, im / eq) : 0;
  const lev = t && eq > 0 ? notional(Math.abs(t.position), ix) / eq : 0;
  const max = mode === "deposit" ? (usdc ?? 0) : free;
  const maxFill = mode === "deposit" ? Math.floor(max / 1e4) * 1e4 : maxWithdrawMicro(free);
  const tooMuch = +amt * 1e6 > max;

  const submit = async () => {
    const micro = Math.round(+amt * 1e6);
    if (busy || !(micro > 0) || micro > max) return;
    setBusy(true);
    try {
      await (mode === "deposit" ? deposit(micro) : withdraw(micro));
      setAmt("");
      setMode(null);
    } catch {
      // deposit/withdraw show their own error toast.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-graphite p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[12.5px] font-medium text-muted">Account</p>
        {IS_LOCAL && (
          <button onClick={faucet} className="text-[11px] text-faint hover:text-bone">+ Test USDC</button>
        )}
      </div>
      <dl className="space-y-1 text-[12px]">
        <Row k="Equity" v={<Usd micro={eq} />} />
        <Row k="Free collateral" hint="Not needed for margin. Unrealised profit becomes withdrawable once you close." v={<Usd micro={free} />} />
        <Row k="Maintenance margin" v={<Usd micro={mm} />} />
        <Row k="Account leverage" v={<span className="num">{lev.toFixed(2)}×</span>} />
      </dl>
      <div className="mt-2">
        <div className="mb-1 flex justify-between text-[10.5px] text-faint">
          <span>Margin in use</span>
          <span className="num">{Math.round(usage * 100)}%</span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-graphite">
          <div className={`h-full rounded-full transition-all ${usage < 0.6 ? "bg-signal" : usage < 0.85 ? "bg-bone" : "bg-alert"}`} style={{ width: `${usage * 100}%` }} />
        </div>
      </div>

      {mode ? (
        <div className="mt-3 space-y-2">
          <div className="flex items-center rounded-lg border border-graphite bg-ink px-2.5 focus-within:border-bone/40">
            <input
              suppressHydrationWarning
              autoFocus
              inputMode="decimal"
              placeholder="0.00"
              value={amt}
              onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              className="num w-full bg-transparent py-2 text-[14px] text-bone outline-none placeholder:text-faint"
              aria-label={`${mode} amount in USDC`}
            />
            <button onClick={() => setAmt((maxFill / 1e6).toFixed(2))} className="mr-2 rounded bg-raise px-1.5 py-0.5 text-[10.5px] text-muted hover:text-bone">Max</button>
            <span className="text-[11px] text-faint">USDC</span>
          </div>
          <p className="num text-[10.5px] text-faint">{mode === "deposit" ? "Wallet" : "Free"}: <Usd micro={max} /></p>
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => setMode(null)} className="rounded-lg border border-graphite py-1.5 text-[12px] text-muted hover:text-bone">Cancel</button>
            <button disabled={busy || !(+amt > 0) || tooMuch} onClick={submit} className="rounded-lg bg-bone py-1.5 text-[12px] font-semibold text-ink hover:bg-white disabled:bg-graphite disabled:text-faint">
              {busy ? "Confirm in wallet…" : mode === "deposit" ? "Deposit" : "Withdraw"}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button onClick={() => setMode("deposit")} className="rounded-lg border border-graphite py-1.5 text-[12px] font-medium text-bone hover:border-bone/30 hover:bg-raise">Deposit</button>
          <button onClick={() => setMode("withdraw")} disabled={slot < 0} className="rounded-lg border border-graphite py-1.5 text-[12px] font-medium text-bone hover:border-bone/30 hover:bg-raise disabled:text-faint">Withdraw</button>
        </div>
      )}
    </div>
  );
}

function Row({ k, v, hint }: { k: string; v: React.ReactNode; hint?: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="flex items-center gap-1 text-faint">
        {k}
        {hint && <Tooltip text={hint} />}
      </dt>
      <dd className="num text-bone/90">{v}</dd>
    </div>
  );
}
