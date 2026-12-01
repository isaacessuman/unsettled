"use client";
import { useMemo, useState } from "react";
import { useMarket } from "@/lib/store";
import { sweepLimit, useActions, type Side } from "@/lib/actions";
import { useWalletModal } from "./WalletModal";
import { BPS, IS_LOCAL, LOT_MICRO_PER_BP, ORDER_BAND_BPS } from "@/lib/config";
import { freeCollateral, initialMargin, liquidationBps, notional } from "@/lib/math";
import { Button, Card, Field, Num, Row, Segmented, Usd } from "./ui";

export function OrderForm({ pickedPrice }: { pickedPrice: { bps: number; n: number } | null }) {
  const { snap, slot, usdc } = useMarket();
  const { placeOrder, faucet, connected } = useActions();
  const { open } = useWalletModal();
  const [side, setSide] = useState<Side>("buy");
  const [type, setType] = useState<"market" | "limit">("market");
  const [qtyStr, setQtyStr] = useState("100");
  const [pxStr, setPxStr] = useState("");
  const [busy, setBusy] = useState(false);

  // Clicking a book level fills the limit price (adjust state during render).
  const [seenPick, setSeenPick] = useState(pickedPrice);
  if (pickedPrice !== seenPick) {
    setSeenPick(pickedPrice);
    if (pickedPrice) {
      setType("limit");
      setPxStr((pickedPrice.bps / 100).toFixed(2));
    }
  }

  const perp = snap?.perp;
  const idx = snap?.index;
  const qty = Math.max(0, Math.floor(Number(qtyStr) || 0));

  const q = useMemo(() => {
    if (!perp || !idx) return null;
    const ix = idx.emaBps;
    const limit = type === "market" ? sweepLimit(side, qty, perp, ix, 0.01) : Math.round(Number(pxStr) * 100);
    const band = Math.floor((ix * ORDER_BAND_BPS) / BPS);
    const inBand = limit !== null && limit > ix - band && limit < ix + band;
    const refPx = limit ?? ix;
    const me = slot >= 0 ? perp.traders[slot] : null;
    const base = me ?? { owner: "", collateral: 0, position: 0, quote: 0, fundingSnapshot: perp.cumFunding, openBids: 0, openAsks: 0 };
    const signed = side === "buy" ? qty : -qty;
    // Margin as if the whole order filled at refPx.
    const after = { ...base, position: base.position + signed, quote: base.quote - Math.round(signed * refPx * LOT_MICRO_PER_BP) };
    const feeMicro = Math.ceil((notional(qty, refPx) * perp.takerFeeBps) / BPS);
    const imAfter = initialMargin(perp, after, slot, ix);
    const freeNow = me ? freeCollateral(perp, me, slot, ix) : 0;
    const imNow = me ? initialMargin(perp, me, slot, ix) : 0;
    const needed = Math.max(0, imAfter - imNow - freeNow) + (type === "market" ? feeMicro : 0);
    const deposit = needed > 0 ? Math.ceil((needed * 1.1) / 1e4) * 1e4 : 0;
    const liq = liquidationBps(perp, { ...after, collateral: after.collateral + deposit - feeMicro });
    const reduces = base.position !== 0 && Math.sign(signed) !== Math.sign(base.position) && qty <= Math.abs(base.position);
    return { limit, inBand, notionalMicro: notional(qty, refPx), feeMicro, imAfter, deposit, liq, reduces };
  }, [perp, idx, side, type, qty, pxStr, slot]);

  const stale = !!snap?.stale;
  const short = q ? (usdc ?? 0) < q.deposit : false;
  const blocked = !q || qty <= 0 || q.limit === null || !q.inBand || busy || (stale && !q.reduces);

  const submit = async () => {
    if (!q || q.limit === null) return;
    setBusy(true);
    try {
      await placeOrder(side, q.limit, qty, type === "market" || stale, q.deposit);
    } catch {
    } finally {
      setBusy(false);
    }
  };

  const verb = side === "buy" ? "Long" : "Short";
  return (
    <Card title="Place order">
      <div className="space-y-4 p-4">
        <Segmented
          value={side}
          onChange={setSide}
          options={[
            { value: "buy", label: "Long", tone: "signal" },
            { value: "sell", label: "Short", tone: "alert" },
          ]}
        />
        <Segmented size="sm" value={type} onChange={setType} options={[{ value: "market", label: "Market" }, { value: "limit", label: "Limit" }]} />
        {type === "limit" && (
          <Field label="Price (FEAR30)" suffix="vol pts" inputMode="decimal" placeholder={idx ? (idx.emaBps / 100).toFixed(2) : ""} value={pxStr} onChange={(e) => setPxStr(e.target.value.replace(/[^0-9.]/g, ""))} />
        )}
        <Field
          label="Size"
          suffix="contracts"
          inputMode="numeric"
          value={qtyStr}
          onChange={(e) => setQtyStr(e.target.value.replace(/[^0-9]/g, ""))}
          right={<span className="num text-faint">= {q ? <Usd micro={q.notionalMicro} dp={2} /> : "—"}</span>}
        />
        <div className="flex gap-2">
          {[50, 100, 500, 1000].map((v) => (
            <button key={v} onClick={() => setQtyStr(String(v))} className="num flex-1 rounded-lg border border-graphite py-1 text-xs text-muted hover:text-bone">
              {v}
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-graphite bg-ink/60 px-3 py-2">
          <Row k={type === "market" ? "Worst price" : "Limit"} v={q?.limit ? <Num value={q.limit / 100} /> : "—"} />
          <Row k="Margin required" hint="Initial margin is a third of position value (3× leverage), plus any loss your open orders would lock in at today's index." v={<Usd micro={q?.imAfter} />} />
          <Row k={type === "market" ? "Fee" : "Fee if it fills now"} v={<Usd micro={q?.feeMicro} />} tone="muted" />
          <Row k="Liquidation at" hint="Smoothed FEAR30 level where your equity hits maintenance margin (20% of position value)." v={q?.liq ? <Num value={q.liq / 100} /> : "None"} tone={q?.liq ? "alert" : "muted"} />
          {q && q.deposit > 0 && <Row k="Deposit from wallet" v={<Usd micro={q.deposit} />} tone="signal" />}
        </div>
        {q && q.limit !== null && !q.inBand && <p className="text-xs text-alert">Price must be within 50% of FEAR30.</p>}
        {q && q.limit === null && type === "market" && <p className="text-xs text-bone">No {side === "buy" ? "sellers" : "buyers"} on the book right now. Try a limit order.</p>}
        {stale && <p className="text-xs text-alert">FEAR30 is stale. Only orders that reduce your position are allowed.</p>}

        {!connected ? (
          <Button className="w-full" onClick={open}>Connect wallet</Button>
        ) : short && IS_LOCAL ? (
          <Button tone="bone" className="w-full" onClick={faucet}>Get test USDC</Button>
        ) : (
          <Button tone={side === "buy" ? "signal" : "alert"} className="w-full" disabled={blocked || short} onClick={submit}>
            {busy ? "Sending…" : short ? "Not enough USDC" : `${verb} ${qty.toLocaleString()} FEAR30`}
          </Button>
        )}
        <p className="text-center text-[11px] text-faint">1 contract = $0.01 per FEAR30 point · up to 3× leverage</p>
      </div>
    </Card>
  );
}
