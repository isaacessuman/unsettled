"use client";
import { useMemo, useState } from "react";
import type { Fill, OrderState } from "@/lib/chain";
import { explorerTx } from "@/lib/config";
import { Num } from "./ui";

type Level = { price: number; qty: number; cum: number; mine: boolean };
const TICKS = [1, 10, 50, 100]; // bps: 0.01, 0.10, 0.50, 1.00 points

/** Aggregate orders into levels of `tick` bps; bids round down, asks round up (never better than real). */
function levels(orders: OrderState[], mySlot: number, rows: number, tick: number, side: "bid" | "ask"): Level[] {
  const map = new Map<number, Level>();
  for (const o of orders) {
    const p = side === "bid" ? Math.floor(o.priceBps / tick) * tick : Math.ceil(o.priceBps / tick) * tick;
    const l = map.get(p) ?? { price: p, qty: 0, cum: 0, mine: false };
    l.qty += o.qty;
    l.mine ||= o.trader === mySlot;
    map.set(p, l);
  }
  const out = [...map.values()].sort((a, b) => (side === "bid" ? b.price - a.price : a.price - b.price)).slice(0, rows);
  let c = 0;
  for (const l of out) l.cum = c += l.qty;
  return out;
}

const dp = (tick: number) => (tick >= 100 ? 0 : tick >= 10 ? 1 : 2);

function BookRow({ l, side, max, tick, onPick }: { l: Level; side: "bid" | "ask"; max: number; tick: number; onPick: (bps: number) => void }) {
  const tone = side === "bid" ? "text-signal" : "text-alert";
  return (
    <button
      onClick={() => onPick(l.price)}
      className="group relative grid h-[22px] w-full grid-cols-[1fr_1fr_1fr] items-center px-3 text-right text-[12px] hover:bg-raise"
      aria-label={`${side === "bid" ? "Bid" : "Ask"} ${(l.price / 100).toFixed(2)}, ${l.qty} contracts. Use this price.`}
    >
      <span className={`absolute inset-y-[1px] right-0 transition-[width] duration-300 ${side === "bid" ? "bg-signal/[0.09]" : "bg-alert/[0.09]"}`} style={{ width: `${(l.cum / max) * 100}%` }} aria-hidden="true" />
      <span className={`num relative flex items-center gap-1 text-left ${tone}`}>
        {(l.price / 100).toFixed(Math.max(dp(tick), 2))}
        {l.mine && <span className="size-1 rounded-full bg-bone" title="Your order" />}
      </span>
      {/* Keyed by size so it flashes only when the size at this price changes. */}
      <span key={l.qty} className="num relative animate-flash justify-self-end rounded-sm px-1 text-bone/90">{l.qty.toLocaleString()}</span>
      <span className="num relative text-muted">{l.cum.toLocaleString()}</span>
    </button>
  );
}

export function OrderBook({
  bids,
  asks,
  markBps,
  indexBps,
  mySlot,
  fills,
  onPick,
}: {
  bids: OrderState[];
  asks: OrderState[];
  markBps: number | null;
  indexBps: number | null;
  mySlot: number;
  fills: Fill[];
  onPick: (bps: number) => void;
}) {
  const [tab, setTab] = useState<"book" | "trades">("book");
  const [tick, setTick] = useState(1);
  const rows = 11;
  const b = useMemo(() => levels(bids, mySlot, rows, tick, "bid"), [bids, mySlot, tick]);
  const a = useMemo(() => levels(asks, mySlot, rows, tick, "ask"), [asks, mySlot, tick]);
  const max = Math.max(1, b.at(-1)?.cum ?? 0, a.at(-1)?.cum ?? 0);
  const bestBid = bids[0]?.priceBps;
  const bestAsk = asks[0]?.priceBps;
  const spread = bestBid !== undefined && bestAsk !== undefined ? bestAsk - bestBid : null;
  const lastFill = fills[0];
  const prevFill = fills.find((f) => f.priceBps !== lastFill?.priceBps);
  const lastUp = lastFill && prevFill ? lastFill.priceBps >= prevFill.priceBps : true;
  const bidTotal = bids.reduce((s, o) => s + o.qty, 0);
  const askTotal = asks.reduce((s, o) => s + o.qty, 0);
  const bidShare = bidTotal + askTotal > 0 ? bidTotal / (bidTotal + askTotal) : 0.5;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-graphite px-2">
        <div className="flex" role="tablist">
          {(["book", "trades"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`relative px-2.5 py-2.5 font-mono text-[11.5px] font-medium uppercase tracking-[0.08em] ${tab === t ? "text-bone" : "text-faint hover:text-muted"}`}>
              {t === "book" ? "Order book" : "Trades"}
              {tab === t && <span className="absolute inset-x-2.5 -bottom-px h-[2px] bg-signal" />}
            </button>
          ))}
        </div>
        {tab === "book" && (
          <select
            value={tick}
            onChange={(e) => setTick(+e.target.value)}
            aria-label="Group price levels"
            className="num cursor-pointer rounded-md border border-graphite bg-ink px-1.5 py-0.5 text-[11px] text-muted outline-none hover:text-bone"
          >
            {TICKS.map((t) => (
              <option key={t} value={t}>{(t / 100).toFixed(2)}</option>
            ))}
          </select>
        )}
      </div>

      {tab === "book" ? (
        <>
          <div className="t-label grid grid-cols-3 px-3 pb-1 pt-2 text-right">
            <span className="text-left">Price</span>
            <span>Size</span>
            <span>Total</span>
          </div>
          <div className="flex flex-1 flex-col justify-end overflow-hidden">
            {a.length === 0 && <p className="px-3 py-2 text-center text-[11px] text-faint">No sellers</p>}
            {[...a].reverse().map((l) => (
              <BookRow key={l.price} l={l} side="ask" max={max} tick={tick} onPick={onPick} />
            ))}
          </div>
          <div className="my-0.5 grid grid-cols-3 items-center border-y border-graphite bg-raise/40 px-3 py-1.5">
            <span className={`num flex items-center gap-1 text-[15px] font-medium ${lastUp ? "text-signal" : "text-alert"}`}>
              {lastFill ? (lastFill.priceBps / 100).toFixed(2) : "—"}
              <svg viewBox="0 0 10 10" className={`size-2.5 ${lastUp ? "" : "rotate-180"}`} aria-hidden="true"><path d="M5 1.5l3.5 5h-7z" fill="currentColor" /></svg>
            </span>
            <span className="text-right text-[11px] text-faint">
              Mark <Num value={markBps ? markBps / 100 : null} className="text-muted" />
            </span>
            <span className="num text-right text-[11px] text-faint">
              {spread !== null ? (
                <>
                  {(spread / 100).toFixed(2)} <span className="text-faint/80">({indexBps ? ((spread / indexBps) * 100).toFixed(2) : "—"}%)</span>
                </>
              ) : (
                "—"
              )}
            </span>
          </div>
          <div className="flex-1 overflow-hidden">
            {b.map((l) => (
              <BookRow key={l.price} l={l} side="bid" max={max} tick={tick} onPick={onPick} />
            ))}
            {b.length === 0 && <p className="px-3 py-2 text-center text-[11px] text-faint">No buyers</p>}
          </div>
          {/* Bid / ask imbalance */}
          <div className="flex items-center gap-2 border-t border-graphite px-3 py-1.5 text-[10.5px]">
            <span className="num text-signal">B {Math.round(bidShare * 100)}%</span>
            <div className="flex h-1 flex-1 overflow-hidden rounded-full bg-alert/50">
              <div className="h-full bg-signal/70 transition-[width] duration-500" style={{ width: `${bidShare * 100}%` }} />
            </div>
            <span className="num text-alert">{Math.round((1 - bidShare) * 100)}% S</span>
          </div>
        </>
      ) : (
        <TradesList fills={fills} mySlot={mySlot} />
      )}
    </div>
  );
}

export function TradesList({ fills, mySlot }: { fills: Fill[]; mySlot: number }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="t-label sticky top-0 grid grid-cols-[1fr_1fr_1fr] bg-panel px-3 pb-1 pt-2 text-right">
        <span className="text-left">Price</span>
        <span>Size</span>
        <span>Time</span>
      </div>
      {fills.slice(0, 60).map((f, i) => (
        <a
          key={`${f.sig}-${i}`}
          href={explorerTx(f.sig)}
          target="_blank"
          rel="noreferrer"
          className={`grid h-[22px] grid-cols-[1fr_1fr_1fr] items-center px-3 text-right text-[12px] hover:bg-raise ${f.trader === mySlot ? "bg-raise/50" : ""}`}
          title="View transaction"
        >
          <span className={`num text-left ${f.side === "buy" ? "text-signal" : "text-alert"}`}>{(f.priceBps / 100).toFixed(2)}</span>
          <span className="num text-bone/90">{f.qty.toLocaleString()}</span>
          <span className="num text-faint">{new Date(f.time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}</span>
        </a>
      ))}
      {fills.length === 0 && <p className="px-3 py-6 text-center text-[12px] text-faint">No trades yet</p>}
    </div>
  );
}
