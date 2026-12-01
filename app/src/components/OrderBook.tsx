"use client";
import { useMemo } from "react";
import type { OrderState } from "@/lib/chain";
import { Card, Num } from "./ui";

type Level = { price: number; qty: number; cum: number; mine: boolean };

function levels(orders: OrderState[], mySlot: number, rows: number): Level[] {
  const map = new Map<number, Level>();
  for (const o of orders) {
    const l = map.get(o.priceBps) ?? { price: o.priceBps, qty: 0, cum: 0, mine: false };
    l.qty += o.qty;
    l.mine ||= o.trader === mySlot;
    map.set(o.priceBps, l);
  }
  const out = [...map.values()].slice(0, rows);
  let c = 0;
  for (const l of out) l.cum = c += l.qty;
  return out;
}

function BookRow({ l, side, max, onPick }: { l: Level; side: "bid" | "ask"; max: number; onPick: (bps: number) => void }) {
  return (
    <button
      onClick={() => onPick(l.price)}
      className="relative grid w-full grid-cols-3 px-4 py-[3px] text-right text-[12.5px] hover:bg-raise"
      aria-label={`${side === "bid" ? "Bid" : "Ask"} ${(l.price / 100).toFixed(2)}, ${l.qty} contracts. Use this price.`}
    >
      <span
        className={`absolute inset-y-0 right-0 transition-[width] duration-500 ${side === "bid" ? "bg-signal/10" : "bg-alert/10"}`}
        style={{ width: `${(l.cum / max) * 100}%` }}
        aria-hidden="true"
      />
      <span className={`num relative text-left ${side === "bid" ? "text-signal" : "text-alert"}`}>
        {(l.price / 100).toFixed(2)}
        {l.mine && <span className="ml-1 text-[9px] text-bone">●</span>}
      </span>
      {/* Keyed by size so it flashes only when the size at this price changes. */}
      <span key={l.qty} className="num relative animate-flash justify-self-end rounded-sm px-1 text-bone">{l.qty.toLocaleString()}</span>
      <span className="num relative text-muted">{l.cum.toLocaleString()}</span>
    </button>
  );
}

export function OrderBook({ bids, asks, markBps, indexBps, mySlot, onPick }: { bids: OrderState[]; asks: OrderState[]; markBps: number | null; indexBps: number | null; mySlot: number; onPick: (bps: number) => void }) {
  const rows = 8;
  const b = useMemo(() => levels(bids, mySlot, rows), [bids, mySlot]);
  const a = useMemo(() => levels(asks, mySlot, rows), [asks, mySlot]);
  const max = Math.max(1, b.at(-1)?.cum ?? 0, a.at(-1)?.cum ?? 0);
  const spread = a[0] && b[0] ? a[0].price - b[0].price : null;

  return (
    <Card title="Order book" right={<span className="text-[11px] text-faint">FEAR30 points · contracts</span>} className="flex flex-col">
      <div className="grid grid-cols-3 px-4 pb-1 pt-2 text-right text-[10.5px] uppercase tracking-[0.08em] text-faint">
        <span className="text-left">Price</span>
        <span>Size</span>
        <span>Total</span>
      </div>
      <div className="flex min-h-[208px] flex-col justify-end">
        {a.length === 0 && <p className="px-4 py-2 text-center text-xs text-faint">No sellers</p>}
        {[...a].reverse().map((l) => (
          <BookRow key={l.price} l={l} side="ask" max={max} onPick={onPick} />
        ))}
      </div>
      <div className="my-1 flex items-center justify-between border-y border-graphite bg-raise/50 px-4 py-2">
        <span className="text-[11px] text-muted">Mark</span>
        <Num value={markBps ? markBps / 100 : null} className="text-base text-bone" />
        <span className="num text-[11px] text-faint">
          {spread !== null ? `spread ${(spread / 100).toFixed(2)}` : indexBps ? `index ${(indexBps / 100).toFixed(2)}` : ""}
        </span>
      </div>
      <div className="min-h-[208px]">
        {b.map((l) => (
          <BookRow key={l.price} l={l} side="bid" max={max} onPick={onPick} />
        ))}
        {b.length === 0 && <p className="px-4 py-2 text-center text-xs text-faint">No buyers</p>}
      </div>
    </Card>
  );
}
