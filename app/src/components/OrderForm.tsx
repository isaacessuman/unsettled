"use client";
import { useMemo, useState } from "react";
import { useMarket } from "@/lib/store";
import { sweepLimit, useActions, type Side } from "@/lib/actions";
import { useWalletModal } from "./WalletModal";
import { BPS, HAS_FAUCET, LOT_MICRO_PER_BP, MIN_RESTING_QTY, ORDER_BAND_BPS } from "@/lib/config";
import { equity, freeCollateral, initialMargin, liquidationBps, notional, oiAfterFills, oiCap, openOrderLoss, walkBook } from "@/lib/math";
import type { PerpState, TraderState } from "@/lib/chain";
import { Button, Num, Usd } from "./ui";
import { Tooltip } from "./Tooltip";

const PCTS = [0, 25, 50, 75, 100];
const fmtPos = (n: number) => (n > 0 ? `+${n.toLocaleString()}` : n.toLocaleString());

export function OrderForm({ pickedPrice }: { pickedPrice: { bps: number; n: number } | null }) {
  const { snap, slot, usdc } = useMarket();
  const { placeOrder, faucet, connected } = useActions();
  const { open } = useWalletModal();
  const [side, setSide] = useState<Side>("buy");
  const [type, setType] = useState<"market" | "limit">("market");
  const [unit, setUnit] = useState<"contracts" | "usd">("contracts");
  const [sizeStr, setSizeStr] = useState("100");
  const [pxStr, setPxStr] = useState("");
  const [reduceOnly, setReduceOnly] = useState(false);
  const [postOnly, setPostOnly] = useState(false);
  const [tpsl, setTpsl] = useState(false);
  const [tpStr, setTpStr] = useState("");
  const [slStr, setSlStr] = useState("");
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
  const ix = idx?.emaBps ?? 0;
  const me = perp && slot >= 0 ? perp.traders[slot] : null;
  const pos = me?.position ?? 0;
  const reducing = pos !== 0 && (side === "buy" ? pos < 0 : pos > 0);
  const stale = !!snap?.stale;
  const typedLimit = Math.round(Number(pxStr) * 100) || null;

  // Size in contracts from whichever unit the user types in.
  const refForUnit = type === "limit" && +pxStr > 0 ? Math.round(+pxStr * 100) : ix;
  const rawSize = Number(sizeStr) || 0;
  let qty = Math.max(0, Math.floor(unit === "contracts" ? rawSize : refForUnit > 0 ? (rawSize * 1e6) / (refForUnit * LOT_MICRO_PER_BP) : 0));
  if (reduceOnly) qty = reducing ? Math.min(qty, Math.abs(pos)) : 0;
  // Stale index: the program only accepts an IOC no larger than the position it reduces.
  else if (stale && reducing) qty = Math.min(qty, Math.abs(pos));

  /**
   * Most contracts this side can take: closing the position plus what account and
   * wallet USDC can margin once the expected fill loss and fees are paid, within the
   * position cap, the open-interest cap (either side) and, for market orders, what
   * the book can fill within MAX_FILLS maker orders.
   */
  const maxQty = useMemo(() => {
    if (!perp || !idx || !ix) return 0;
    if (reduceOnly || stale) return reducing ? Math.abs(pos) : 0;
    const lim = type === "market" ? null : (typedLimit ?? ix);
    const cap = oiCap(perp, idx.depthMicro, ix);
    const feasible = (n: number) => {
      const e = evaluate(perp, me, slot, ix, side, type, n, lim);
      if (e.limit === null) return false;
      if (type === "market" && e.filled < n) return false;
      if (e.worstAfter > perp.maxPosition && !(e.worstAfter < e.worstBefore)) return false;
      if (e.oiAfter > perp.openInterest && e.oiAfter > cap) return false;
      return depositFor(perp, me, slot, ix, e, true) <= (usdc ?? 0);
    };
    let lo = reducing ? Math.abs(pos) : 0;
    let hi = lo + perp.maxPosition + Math.abs(pos);
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (feasible(mid)) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }, [perp, idx, ix, me, slot, usdc, side, type, typedLimit, reducing, pos, reduceOnly, stale]);

  const pct = maxQty > 0 ? Math.min(100, Math.round((qty / maxQty) * 100)) : 0;
  const setFromPct = (p: number) => {
    const q = Math.floor((maxQty * p) / 100);
    setSizeStr(unit === "contracts" ? String(q) : ((q * ix * LOT_MICRO_PER_BP) / 1e6).toFixed(2));
  };

  const bestAsk = perp?.asks[0]?.priceBps;
  const bestBid = perp?.bids[0]?.priceBps;

  const q = useMemo(() => {
    if (!perp || !idx) return null;
    const e = evaluate(perp, me, slot, ix, side, type, qty, typedLimit);
    const limit = e.limit;
    const band = Math.floor((ix * ORDER_BAND_BPS) / BPS);
    const inBand = limit !== null && limit > ix - band && limit < ix + band;
    // Average fill price for market orders, walking the book as the program matches it.
    const avg = type === "market" ? e.avg : null;
    const refPx = avg ?? limit ?? ix;
    const base = me ?? emptyTrader(perp);
    const signed = side === "buy" ? qty : -qty;
    const after = { ...base, position: base.position + signed, quote: base.quote - Math.round(signed * refPx * LOT_MICRO_PER_BP) };
    const crosses = limit !== null && (side === "buy" ? bestAsk !== undefined && limit >= bestAsk : bestBid !== undefined && limit <= bestBid);
    const takerNow = type === "market" || crosses;
    const feeMicro = e.feeMicro;
    const imAfter = e.imAfter;
    const deposit = depositFor(perp, me, slot, ix, e, takerNow);
    const collAfter = after.collateral + deposit - (takerNow ? feeMicro : 0);
    const liq = liquidationBps(perp, { ...after, collateral: collAfter });
    const eqAfter = equity(perp, { ...after, collateral: collAfter }, ix);
    const lev = eqAfter > 0 ? notional(Math.abs(after.position), ix) / eqAfter : 0;
    const slip = avg !== null && ix ? ((avg - (side === "buy" ? (bestAsk ?? avg) : (bestBid ?? avg))) / avg) * 100 : 0;
    // Limit orders: under 100 contracts that fill nothing are refused; a small leftover is dropped.
    const leftover = type === "limit" && limit !== null ? qty - e.filled : 0;
    const tooSmall = leftover > 0 && leftover < MIN_RESTING_QTY && e.filled === 0;
    const dropped = leftover > 0 && leftover < MIN_RESTING_QTY && e.filled > 0 ? leftover : 0;
    return { limit, avg, inBand, crosses, takerNow, notionalMicro: notional(qty, refPx), feeMicro, imAfter, deposit, liq, lev, slip, posAfter: after.position, tooSmall, dropped, filled: e.filled };
  }, [perp, idx, ix, side, type, qty, typedLimit, slot, me, bestAsk, bestBid]);

  const short = q ? (usdc ?? 0) < q.deposit : false;
  const postBlocked = type === "limit" && postOnly && !!q?.crosses;

  // TP/SL ride along with market orders that open or add (set in the same transaction).
  const tpslAllowed = type === "market" && !reduceOnly && !(q && q.posAfter === 0);
  const useTpsl = tpsl && tpslAllowed;
  const longAfter = (q?.posAfter ?? (side === "buy" ? 1 : -1)) > 0;
  const tpBps = useTpsl ? Math.round(+tpStr * 100) || 0 : 0;
  const slBps = useTpsl ? Math.round(+slStr * 100) || 0 : 0;
  const tpBad = tpBps > 0 && (longAfter ? tpBps <= ix : tpBps >= ix);
  const slBad = slBps > 0 && (longAfter ? slBps >= ix : slBps <= ix);
  const fillRef = q?.avg ?? ix;
  const pnlAt = (bps: number) => ((bps - fillRef) * (q?.posAfter ?? 0) * LOT_MICRO_PER_BP) / 1e6;

  // TP/SL is set in the same transaction, so the order must fill as sized (else set_triggers fails).
  const tpslTooBig = useTpsl && qty > maxQty;
  const blocked = !q || qty <= 0 || q.limit === null || !q.inBand || busy || (stale && !reducing) || postBlocked || tpBad || slBad || !!q?.tooSmall || tpslTooBig;

  const submit = async () => {
    if (!q || q.limit === null) return;
    setBusy(true);
    try {
      // Stale index: only an IOC reduce is accepted, so force IOC.
      await placeOrder(side, q.limit, qty, type === "market" || stale, q.deposit, undefined, useTpsl ? { tpBps, slBps } : undefined);
    } catch {
      // placeOrder shows its own error toast.
    } finally {
      setBusy(false);
    }
  };

  const verb = side === "buy" ? "Long" : "Short";
  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-3 border-b border-graphite px-3 py-2.5">
        <span className="t-title">Order ticket</span>
        <span className="t-label">FEAR30-PERP</span>
      </div>
      {/* Side */}
      <div className="grid grid-cols-2 gap-px p-2">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setSide(s)}
            aria-pressed={side === s}
            className={`rounded-sm py-2.5 font-mono text-[12.5px] font-semibold uppercase tracking-[0.08em] transition ${
              side === s ? (s === "buy" ? "bg-signal text-ink" : "bg-alert text-ink") : s === "buy" ? "border border-graphite text-signal/80 hover:text-signal" : "border border-graphite text-alert/80 hover:text-alert"
            }`}
          >
            {s === "buy" ? "Long" : "Short"}
          </button>
        ))}
      </div>

      {/* Type */}
      <div className="flex items-center gap-4 border-b border-graphite px-3 text-[12.5px]">
        {(["market", "limit"] as const).map((t) => (
          <button key={t} onClick={() => setType(t)} aria-pressed={type === t} className={`relative py-2.5 font-mono text-[11.5px] font-medium uppercase tracking-[0.08em] ${type === t ? "text-bone" : "text-faint hover:text-muted"}`}>
            {t === "market" ? "Market" : "Limit"}
            {type === t && <span className="absolute inset-x-0 -bottom-px h-[2px] bg-signal" />}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1 rounded-md bg-raise px-1.5 py-0.5 text-[10.5px] text-muted">
          Up to {perp ? Math.round(BPS / perp.imBps) : 3}×
          <Tooltip text="Initial margin is a third of position value. Margin uses the smoothed FEAR30, not the raw reading." />
        </span>
      </div>

      <div className="space-y-3 p-3">
        <div className="flex items-center justify-between text-[11.5px]">
          <span className="text-faint">Available</span>
          <span className="num text-muted">
            <Usd micro={(me && perp ? Math.max(0, freeCollateral(perp, me, slot, ix)) : 0) + (usdc ?? 0)} />
            {me && perp && (usdc ?? 0) > 0 && <span className="text-faint"> incl. wallet</span>}
          </span>
        </div>

        {type === "limit" && (
          <Input
            label="Price"
            value={pxStr}
            onChange={(v) => setPxStr(v.replace(/[^0-9.]/g, ""))}
            placeholder={(ix / 100).toFixed(2)}
            right={
              <span className="flex gap-1">
                {[
                  { k: "Mid", v: bestBid !== undefined && bestAsk !== undefined ? (bestBid + bestAsk) / 2 : ix },
                  { k: side === "buy" ? "Bid" : "Ask", v: side === "buy" ? bestBid : bestAsk },
                ].map((b) => (
                  <button key={b.k} disabled={b.v === undefined} onClick={() => b.v !== undefined && setPxStr((b.v / 100).toFixed(2))} className="rounded bg-raise px-1.5 py-0.5 text-[10.5px] text-muted hover:text-bone">
                    {b.k}
                  </button>
                ))}
              </span>
            }
          />
        )}

        <Input
          label="Size"
          value={sizeStr}
          onChange={(v) => setSizeStr(v.replace(unit === "contracts" ? /[^0-9]/g : /[^0-9.]/g, ""))}
          right={
            <button
              onClick={() => {
                const next = unit === "contracts" ? "usd" : "contracts";
                setSizeStr(next === "usd" ? ((qty * refForUnit * LOT_MICRO_PER_BP) / 1e6).toFixed(2) : String(qty));
                setUnit(next);
              }}
              className="flex items-center gap-1 rounded bg-raise px-1.5 py-0.5 text-[10.5px] text-muted hover:text-bone"
              title="Switch unit"
            >
              {unit === "contracts" ? "Contracts" : "USD"}
              <svg viewBox="0 0 10 10" className="size-2" aria-hidden="true"><path d="M2 4l3-3 3 3M2 6l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
            </button>
          }
          sub={unit === "contracts" ? (q ? `≈ $${(q.notionalMicro / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 })}` : "") : `= ${qty.toLocaleString()} contracts`}
        />

        {/* Size slider */}
        <div className="pt-1">
          <div className="relative h-5">
            <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-graphite" />
            <div className={`absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full ${side === "buy" ? "bg-signal" : "bg-alert"}`} style={{ width: `${pct}%` }} />
            {PCTS.map((p) => (
              <span key={p} className={`absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] border ${pct >= p ? (side === "buy" ? "border-signal bg-signal" : "border-alert bg-alert") : "border-faint bg-panel"}`} style={{ left: `${p}%` }} />
            ))}
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={pct}
              onChange={(e) => setFromPct(+e.target.value)}
              aria-label="Size as share of maximum"
              className="absolute inset-0 w-full cursor-pointer opacity-0"
              disabled={maxQty === 0}
            />
          </div>
          <div className="mt-1 flex justify-between text-[10.5px]">
            {PCTS.map((p) => (
              <button key={p} onClick={() => setFromPct(p)} className={`num ${pct === p ? "text-bone" : "text-faint hover:text-muted"}`} disabled={maxQty === 0}>
                {p}%
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px]">
          <Check on={reduceOnly} onChange={setReduceOnly} hint="Only shrinks your current position, never flips it.">Reduce only</Check>
          {type === "limit" && <Check on={postOnly} onChange={setPostOnly} hint="Only rests on the book as a maker. Blocked if it would fill right away.">Post only</Check>}
          {tpslAllowed && (
            <Check on={tpsl} onChange={setTpsl} hint="Closes the whole position when the smoothed FEAR30 reaches either level. Stored on-chain; anyone (our keeper included) can trigger it.">
              TP/SL
            </Check>
          )}
        </div>

        {useTpsl && (
          <div className="grid grid-cols-2 gap-2">
            {([
              { k: "TP", v: tpStr, set: setTpStr, bad: tpBad, bps: tpBps, ph: ((longAfter ? ix * 1.1 : ix * 0.9) / 100).toFixed(2) },
              { k: "SL", v: slStr, set: setSlStr, bad: slBad, bps: slBps, ph: ((longAfter ? ix * 0.9 : ix * 1.1) / 100).toFixed(2) },
            ] as const).map((f) => (
              <label key={f.k} className="block">
                <span className={`flex items-center rounded-lg border bg-ink px-2.5 focus-within:border-bone/40 ${f.bad ? "border-alert/60" : "border-graphite"}`}>
                  <span className="w-6 shrink-0 text-[11px] text-faint">{f.k}</span>
                  <input
                    suppressHydrationWarning
                    inputMode="decimal"
                    value={f.v}
                    placeholder={f.ph}
                    onChange={(e) => f.set(e.target.value.replace(/[^0-9.]/g, ""))}
                    className="num w-full min-w-0 bg-transparent py-1.5 text-right text-[13px] text-bone outline-none placeholder:text-faint"
                    aria-label={f.k === "TP" ? "Take-profit level" : "Stop-loss level"}
                  />
                </span>
                <span className={`num mt-1 block text-right text-[10.5px] ${f.bad ? "text-alert" : "text-faint"}`}>
                  {f.bad ? (f.k === "TP" ? (longAfter ? "Must be above index" : "Must be below index") : longAfter ? "Must be below index" : "Must be above index") : f.bps ? `${pnlAt(f.bps) >= 0 ? "+" : "−"}$${Math.abs(pnlAt(f.bps)).toFixed(2)}` : "off"}
                </span>
              </label>
            ))}
          </div>
        )}

        {!connected ? (
          <Button className="w-full" onClick={open}>Connect wallet</Button>
        ) : short && HAS_FAUCET ? (
          <Button tone="bone" className="w-full" onClick={faucet}>Get test USDC</Button>
        ) : (
          <Button tone={side === "buy" ? "signal" : "alert"} className="w-full rounded-sm py-3 font-mono uppercase tracking-[0.08em]" disabled={blocked || short} onClick={submit}>
            {busy ? "Confirm in wallet…" : short ? "Not enough USDC" : reduceOnly && !reducing ? "No position to reduce" : `${type === "market" ? "Market" : "Limit"} ${verb} ${qty.toLocaleString()}`}
          </Button>
        )}

        {q && q.limit !== null && !q.inBand && <p className="text-[11.5px] text-alert">Price must be within 50% of FEAR30.</p>}
        {q && q.limit === null && type === "market" && qty > 0 && <p className="text-[11.5px] text-bone">No {side === "buy" ? "sellers" : "buyers"} on the book right now. Try a limit order.</p>}
        {postBlocked && <p className="text-[11.5px] text-alert">This price would fill right away. Move it behind the {side === "buy" ? "best ask" : "best bid"} or turn off Post only.</p>}
        {stale && <p className="text-[11.5px] text-alert">FEAR30 is stale. Only orders that reduce your position are allowed.</p>}
        {q?.tooSmall && <p className="text-[11.5px] text-alert">Limit orders that rest on the book need at least {MIN_RESTING_QTY} contracts.</p>}
        {q && q.dropped > 0 && <p className="text-[11.5px] text-muted">{q.filled.toLocaleString()} fill now; the last {q.dropped} are under {MIN_RESTING_QTY} and won&apos;t rest.</p>}
        {tpslTooBig && <p className="text-[11.5px] text-alert">With TP/SL the whole size must fill now. Lower it to {maxQty.toLocaleString()} or less.</p>}

        <dl className="space-y-1 border-t border-graphite pt-2.5 text-[12px]">
          {type === "market" ? (
            <Line k="Est. fill price" v={q?.avg ? <Num value={q.avg / 100} /> : "—"} sub={q && q.slip > 0.005 ? `${q.slip.toFixed(2)}% impact` : undefined} />
          ) : (
            <Line k={q?.crosses ? "Fills now up to" : "Rests at"} v={q?.limit ? <Num value={q.limit / 100} /> : "—"} />
          )}
          {connected && q && qty > 0 && (
            <Line
              k="Position"
              v={
                <span className="num">
                  <span className="text-faint">{fmtPos(pos)} →</span> <span className={q.posAfter > 0 ? "text-signal" : q.posAfter < 0 ? "text-alert" : "text-bone"}>{fmtPos(q.posAfter)}</span>
                </span>
              }
            />
          )}
          <Line k="Order value" v={<Usd micro={q?.notionalMicro} />} />
          <Line k="Margin required" hint="A third of position value (3×), plus any loss your open orders would lock in at today's index." v={<Usd micro={q?.imAfter} />} />
          <Line k="Leverage after" v={q ? <span className="num">{q.lev.toFixed(2)}×</span> : "—"} />
          <Line k="Liquidation price" hint="Smoothed FEAR30 level where your equity hits maintenance margin (20% of position value)." v={q?.liq ? <Num value={q.liq / 100} className="text-alert" /> : <span className="text-faint">None</span>} />
          <Line k={q?.takerNow && perp ? `Fee (${(perp.takerFeeBps / 100).toFixed(2)}%)` : "Fee"} v={q?.takerNow ? <Usd micro={q.feeMicro} /> : <span className="text-faint">$0.00 as maker</span>} />
          {q && q.deposit > 0 && <Line k="Deposits from wallet" v={<Usd micro={q.deposit} className="text-signal" />} hint="Added to your account in the same transaction as the order." />}
        </dl>
      </div>
    </div>
  );
}

const emptyTrader = (perp: PerpState): TraderState => ({ owner: "", collateral: 0, position: 0, quote: 0, fundingSnapshot: perp.cumFunding, openBids: 0, openAsks: 0, tpBps: 0, slBps: 0, lastActiveTs: 0 });

type Eval = {
  limit: number | null;
  filled: number;
  avg: number | null;
  /** Equity lost right away by filling away from the index EMA (negative = gain). */
  fillLossMicro: number;
  feeMicro: number;
  /** Initial margin after the order, including the instant loss of any resting remainder. */
  imAfter: number;
  worstAfter: number;
  worstBefore: number;
  oiAfter: number;
  /** Only shrinks the position (no flip, no extra worst case): the program then needs
   *  equity ≥ open-order loss instead of initial margin (perp.rs place_order). */
  reduces: boolean;
  /** Open-order loss after the order (existing orders + any resting remainder). */
  openLossAfter: number;
};

/**
 * What an order of `qty` would do on-chain: walk the book like perp::place_order
 * (own orders skipped but using an iteration, at most MAX_FILLS makers), then the
 * remainder rests (limit) or is dropped (market IOC).
 */
function evaluate(perp: PerpState, me: TraderState | null, slot: number, ix: number, side: Side, type: "market" | "limit", qty: number, typedLimit: number | null): Eval {
  const limit = type === "market" ? sweepLimit(side, qty, perp, ix, 0.01, slot) : typedLimit;
  const w = limit !== null && qty > 0 ? walkBook(perp, side, qty, slot, limit) : { fills: [], filled: 0, avgBps: null };
  const dir = side === "buy" ? 1 : -1;
  let fillLossMicro = 0;
  let feeMicro = 0;
  for (const f of w.fills) {
    fillLossMicro += notional(f.qty, dir * (f.priceBps - ix));
    feeMicro += Math.ceil((notional(f.qty, f.priceBps) * perp.takerFeeBps) / BPS);
  }
  // The program drops remainders under MIN_RESTING_QTY.
  const left = type === "limit" && limit !== null ? qty - w.filled : 0;
  const rest = left >= MIN_RESTING_QTY ? left : 0;
  const restLoss = limit !== null ? notional(rest, Math.max(0, dir * (limit - ix))) : 0;
  const base = me ?? emptyTrader(perp);
  const after = {
    ...base,
    position: base.position + dir * w.filled,
    openBids: base.openBids + (side === "buy" ? rest : 0),
    openAsks: base.openAsks + (side === "sell" ? rest : 0),
  };
  const worst = (t: TraderState) => Math.max(Math.abs(t.position + t.openBids), Math.abs(t.position - t.openAsks));
  const worstAfter = worst(after);
  const worstBefore = worst(base);
  const reduces =
    worstAfter <= worstBefore &&
    Math.abs(after.position) < Math.abs(base.position) &&
    (after.position === 0 || after.position > 0 === base.position > 0);
  return {
    limit,
    filled: w.filled,
    avg: w.avgBps,
    fillLossMicro,
    feeMicro,
    imAfter: initialMargin(perp, after, slot, ix) + restLoss,
    worstAfter,
    worstBefore,
    oiAfter: oiAfterFills(perp, slot, side, w.fills),
    reduces,
    openLossAfter: openOrderLoss(perp, slot, ix) + restLoss,
  };
}

/**
 * Wallet USDC to deposit with the order so the program's post-fill check
 * (equity ≥ initial margin, perp.rs) passes: the new margin, plus the equity a
 * fill away from the index EMA loses at once, plus the taker fee, less what the
 * account already has; 10% headroom, rounded up to the cent.
 */
function depositFor(perp: PerpState, me: TraderState | null, slot: number, ix: number, e: Eval, takerNow: boolean) {
  const have = me ? freeCollateral(perp, me, slot, ix) + initialMargin(perp, me, slot, ix) : 0;
  const required = e.reduces ? e.openLossAfter : e.imAfter;
  const needed = Math.max(0, required + Math.max(0, e.fillLossMicro) + (takerNow ? e.feeMicro : 0) - have);
  return needed > 0 ? Math.ceil((needed * 1.1) / 1e4) * 1e4 : 0;
}

function Input({ label, value, onChange, placeholder, right, sub }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; right?: React.ReactNode; sub?: string }) {
  return (
    <label className="block">
      <span className="flex items-center rounded-lg border border-graphite bg-ink px-2.5 focus-within:border-bone/40">
        <span className="w-12 shrink-0 text-[11.5px] text-faint">{label}</span>
        <input
          suppressHydrationWarning
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="num w-full min-w-0 bg-transparent py-2 text-right text-[14px] text-bone outline-none placeholder:text-faint"
        />
        <span className="ml-2 shrink-0">{right}</span>
      </span>
      {sub && <span className="num mt-1 block text-right text-[10.5px] text-faint">{sub}</span>}
    </label>
  );
}

function Check({ on, onChange, children, hint }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode; hint?: string }) {
  return (
    <span className="flex items-center gap-1">
      <button role="checkbox" aria-checked={on} onClick={() => onChange(!on)} className="flex items-center gap-1.5 text-muted hover:text-bone">
        <span className={`grid size-3.5 place-items-center rounded-[4px] border ${on ? "border-signal bg-signal" : "border-faint"}`}>
          {on && <svg viewBox="0 0 10 10" className="size-2.5 text-ink" aria-hidden="true"><path d="M2 5.2l2 2 4-4.4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>}
        </span>
        {children}
      </button>
      {hint && <Tooltip text={hint} />}
    </span>
  );
}

function Line({ k, v, hint, sub }: { k: string; v: React.ReactNode; hint?: string; sub?: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="flex items-center gap-1 text-faint">
        {k}
        {hint && <Tooltip text={hint} />}
      </dt>
      <dd className="num text-bone/90">
        {sub && <span className="mr-1.5 text-[10.5px] text-faint">{sub}</span>}
        {v}
      </dd>
    </div>
  );
}
