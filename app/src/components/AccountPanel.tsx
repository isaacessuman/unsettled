"use client";
import { useState } from "react";
import { useMarket } from "@/lib/store";
import { useActions } from "@/lib/actions";
import { explorerTx } from "@/lib/config";
import { entryBps, equity, freeCollateral, fundingPerDay, initialMargin, liquidationBps, maintenanceMargin, markBps, notional, pendingFunding } from "@/lib/math";
import { Tooltip } from "./Tooltip";
import { Usd } from "./ui";
import { useWalletModal } from "./WalletModal";

type Tab = "positions" | "orders" | "fills" | "balances";

/** Bottom panel: positions, open orders, your fills and balances. */
export function AccountPanel() {
  const { snap, slot, fills, usdc, sol } = useMarket();
  const { closePosition, cancel, placeOrder, setTriggers, connected } = useActions();
  const [editTpsl, setEditTpsl] = useState(false);
  const { open } = useWalletModal();
  const [tab, setTab] = useState<Tab>("positions");
  const [busy, setBusy] = useState<string | null>(null);

  const perp = snap?.perp;
  const idx = snap?.index;
  const ix = idx?.emaBps ?? 0;
  const t = perp && slot >= 0 ? perp.traders[slot] : null;
  const myOrders = perp
    ? [...perp.bids.map((o) => ({ ...o, side: "buy" as const })), ...perp.asks.map((o) => ({ ...o, side: "sell" as const }))].filter((o) => o.trader === slot)
    : [];
  const myFills = slot >= 0 ? fills.filter((f) => f.trader === slot) : [];
  const hasPos = !!t && t.position !== 0;

  const run = async (key: string, f: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await f();
    } catch {
    } finally {
      setBusy(null);
    }
  };

  const tabs: { k: Tab; label: string; n?: number }[] = [
    { k: "positions", label: "Positions", n: hasPos ? 1 : 0 },
    { k: "orders", label: "Open orders", n: myOrders.length },
    { k: "fills", label: "Trade history" },
    { k: "balances", label: "Balances" },
  ];

  /** Reduce the position by `qty` with an IOC that sweeps the book (3% slippage cap). */
  const closeHalf = async (qty: number) => {
    if (!perp || !t || !t.position) return;
    const out = t.position > 0 ? "sell" : "buy";
    const book = out === "sell" ? perp.bids : perp.asks;
    if (!book.length) throw new Error("The book is empty on that side right now");
    let left = qty;
    let px = book[0].priceBps;
    for (const o of book) {
      px = o.priceBps;
      left -= o.qty;
      if (left <= 0) break;
    }
    const lim = out === "sell" ? Math.floor(px * 0.97) : Math.ceil(px * 1.03);
    return placeOrder(out, lim, qty, true, 0, `Close ${qty.toLocaleString()}`);
  };

  let body: React.ReactNode;
  if (!connected) {
    body = (
      <Empty>
        <button onClick={open} className="text-bone underline decoration-faint underline-offset-4 hover:decoration-bone">Connect a wallet</button> to see your positions and orders.
      </Empty>
    );
  } else if (!perp || !idx) {
    body = <Empty>Loading…</Empty>;
  } else if (tab === "positions") {
    if (!t || !hasPos) body = <Empty>No open position. Your trades will show up here.</Empty>;
    else {
      const mark = markBps(perp, ix);
      const entry = entryBps(t);
      const upnl = t.quote + notional(t.position, ix);
      const fund = -pendingFunding(perp, t);
      const eq = equity(perp, t, ix);
      const value = notional(Math.abs(t.position), ix);
      const liq = liquidationBps(perp, t);
      const mm = maintenanceMargin(perp, t, ix);
      const roe = t.collateral > 0 ? (upnl / t.collateral) * 100 : 0;
      const half = Math.max(1, Math.floor(Math.abs(t.position) / 2));
      const long = t.position > 0;
      const fundNextHour = -(t.position * fundingPerDay(perp, ix)) / 24;
      body = (
        <Table head={["Market", "Size", "Value", "Break-even", "Mark", "Liq. price", "Margin", "Unrealised P&L", "Funding", "TP / SL", ""]}>
          <tr className="border-t border-graphite/60">
            <Td>
              <span className="flex items-center gap-2">
                <span className={`h-6 w-0.5 rounded-full ${long ? "bg-signal" : "bg-alert"}`} />
                <span>
                  <span className="block font-medium text-bone">FEAR30</span>
                  <span className={`text-[11px] ${long ? "text-signal" : "text-alert"}`}>{long ? "Long" : "Short"} · {(value / Math.max(1, eq)).toFixed(2)}×</span>
                </span>
              </span>
            </Td>
            <Td num className={long ? "text-signal" : "text-alert"}>{long ? "+" : "−"}{Math.abs(t.position).toLocaleString()}</Td>
            <Td num><Usd micro={value} /></Td>
            <Td num>{(entry / 100).toFixed(2)}</Td>
            <Td num>{(mark / 100).toFixed(2)}</Td>
            <Td num className="text-alert">{liq ? (liq / 100).toFixed(2) : "—"}</Td>
            <Td num>
              <Usd micro={eq} />
              <span className="block text-[10.5px] text-faint">maint. <Usd micro={mm} /></span>
            </Td>
            <Td num className={upnl >= 0 ? "text-signal" : "text-alert"}>
              <Usd micro={upnl} signed />
              <span className="block text-[10.5px]">({roe >= 0 ? "+" : ""}{roe.toFixed(2)}%)</span>
            </Td>
            <Td num className={fund >= 0 ? "text-muted" : "text-alert"}>
              <Usd micro={fund} signed />
              <span className="block text-[10.5px] text-faint" title="Funding is paid continuously from the gap between mark and index. Estimate for the next hour at the current rate.">
                next 1h <Usd micro={fundNextHour} signed />
              </span>
            </Td>
            <Td num>
              <button onClick={() => setEditTpsl((v) => !v)} className="group inline-flex flex-col items-end" aria-label="Edit take-profit and stop-loss">
                <span>
                  <span className={t.tpBps ? "text-signal" : "text-faint"}>{t.tpBps ? (t.tpBps / 100).toFixed(2) : "—"}</span>
                  <span className="text-faint"> / </span>
                  <span className={t.slBps ? "text-alert" : "text-faint"}>{t.slBps ? (t.slBps / 100).toFixed(2) : "—"}</span>
                </span>
                <span className="text-[10.5px] text-faint group-hover:text-bone">{editTpsl ? "close" : "edit"}</span>
              </button>
            </Td>
            <Td>
              <span className="flex justify-end gap-1.5">
                <SmallBtn disabled={!!busy} onClick={() => run("half", () => closeHalf(half))}>Close 50%</SmallBtn>
                <SmallBtn disabled={!!busy} onClick={() => run("close", closePosition)} strong>
                  {busy === "close" ? "Closing…" : "Market close"}
                </SmallBtn>
              </span>
            </Td>
          </tr>
          {editTpsl && (
            <tr>
              <td colSpan={11} className="border-t border-graphite/60 bg-ink/40 px-3 py-3">
                <TpslEditor
                  long={long}
                  indexBps={ix}
                  entryBps={entry}
                  position={t.position}
                  tp={t.tpBps}
                  sl={t.slBps}
                  busy={busy === "tpsl"}
                  onSave={(tp, sl) =>
                    run("tpsl", async () => {
                      await setTriggers(tp, sl);
                      setEditTpsl(false);
                    })
                  }
                />
              </td>
            </tr>
          )}
        </Table>
      );
    }
  } else if (tab === "orders") {
    body = myOrders.length ? (
      <Table
        head={["Side", "Price", "Size", "Value", "Distance", ""]}
        headRight={
          <SmallBtn disabled={!!busy} onClick={() => run("all", () => cancel(0))}>
            {busy === "all" ? "Cancelling…" : "Cancel all"}
          </SmallBtn>
        }
      >
        {myOrders.map((o) => (
          <tr key={o.id} className="border-t border-graphite/60">
            <Td className={o.side === "buy" ? "text-signal" : "text-alert"}>{o.side === "buy" ? "Buy / Long" : "Sell / Short"}</Td>
            <Td num>{(o.priceBps / 100).toFixed(2)}</Td>
            <Td num>{o.qty.toLocaleString()}</Td>
            <Td num><Usd micro={notional(o.qty, o.priceBps)} /></Td>
            <Td num className="text-muted">{ix ? `${(((o.priceBps - ix) / ix) * 100).toFixed(2)}%` : "—"}</Td>
            <Td>
              <span className="flex justify-end">
                <SmallBtn disabled={!!busy} onClick={() => run(`c${o.id}`, () => cancel(o.id))}>{busy === `c${o.id}` ? "…" : "Cancel"}</SmallBtn>
              </span>
            </Td>
          </tr>
        ))}
      </Table>
    ) : (
      <Empty>No open orders. Limit orders that don&apos;t fill right away rest here.</Empty>
    );
  } else if (tab === "fills") {
    body = myFills.length ? (
      <Table head={["Time", "Side", "Price", "Size", "Value", "Fee", ""]}>
        {myFills.slice(0, 50).map((f, i) => (
          <tr key={`${f.sig}-${i}`} className="border-t border-graphite/60">
            <Td num className="!text-left text-muted">{new Date(f.time * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</Td>
            <Td className={f.side === "buy" ? "text-signal" : "text-alert"}>{f.side === "buy" ? "Buy" : "Sell"}</Td>
            <Td num>{(f.priceBps / 100).toFixed(2)}</Td>
            <Td num>{f.qty.toLocaleString()}</Td>
            <Td num><Usd micro={notional(f.qty, f.priceBps)} /></Td>
            <Td num className="text-muted"><Usd micro={Math.ceil((notional(f.qty, f.priceBps) * perp.takerFeeBps) / 1e4)} /></Td>
            <Td>
              <a href={explorerTx(f.sig)} target="_blank" rel="noreferrer" className="block text-right text-faint hover:text-bone" aria-label="View transaction">↗</a>
            </Td>
          </tr>
        ))}
      </Table>
    ) : (
      <Empty>No trades yet. Market orders you send show up here; fills of your resting orders show in your position.</Empty>
    );
  } else {
    const free = t ? Math.max(0, freeCollateral(perp, t, slot, ix)) : 0;
    const im = t ? initialMargin(perp, t, slot, ix) : 0;
    body = (
      <Table head={["Asset", "Wallet", "In account", "Margin in use", "Free to withdraw"]}>
        <tr className="border-t border-graphite/60">
          <Td className="font-medium text-bone">USDC</Td>
          <Td num><Usd micro={usdc} /></Td>
          <Td num><Usd micro={t?.collateral ?? 0} /></Td>
          <Td num><Usd micro={im} /></Td>
          <Td num><Usd micro={free} /></Td>
        </tr>
        <tr className="border-t border-graphite/60">
          <Td className="font-medium text-bone">SOL</Td>
          <Td num>{sol !== null ? (sol / 1e9).toFixed(4) : "—"}</Td>
          <Td num className="text-faint">—</Td>
          <Td num className="text-faint">—</Td>
          <Td num className="text-faint">—</Td>
        </tr>
      </Table>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 overflow-x-auto border-b border-graphite px-2 [scrollbar-width:none]" role="tablist">
        {tabs.map((x) => (
          <button key={x.k} role="tab" aria-selected={tab === x.k} onClick={() => setTab(x.k)} className={`relative shrink-0 px-2.5 py-2 text-[12.5px] font-medium ${tab === x.k ? "text-bone" : "text-faint hover:text-muted"}`}>
            {x.label}
            {x.n ? <span className="num ml-1.5 rounded bg-raise px-1 text-[10.5px] text-muted">{x.n}</span> : null}
            {tab === x.k && <span className="absolute inset-x-2.5 -bottom-px h-px bg-bone" />}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">{body}</div>
    </div>
  );
}

function Table({ head, children, headRight }: { head: string[]; children: React.ReactNode; headRight?: React.ReactNode }) {
  return (
    <table className="w-full min-w-[720px] text-[12.5px]">
      <thead className="sticky top-0 bg-panel">
        <tr>
          {head.map((h, i) => (
            <th key={i} className={`px-3 py-1.5 text-[10.5px] font-normal text-faint ${i === 0 ? "text-left" : "text-right"}`}>
              {i === head.length - 1 && headRight ? <span className="flex justify-end">{headRight}</span> : h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

function Td({ children, num, className = "" }: { children: React.ReactNode; num?: boolean; className?: string }) {
  return <td className={`px-3 py-2 ${num ? "num text-right" : ""} ${className}`}>{children}</td>;
}

function SmallBtn({ children, onClick, disabled, strong }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; strong?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`rounded-md px-2 py-1 text-[11.5px] font-medium transition disabled:opacity-50 ${strong ? "bg-bone text-ink hover:bg-white" : "border border-graphite text-muted hover:border-bone/30 hover:text-bone"}`}
    >
      {children}
    </button>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-8 text-center text-[12.5px] text-faint">{children}</p>;
}

/** Inline editor for take-profit / stop-loss on the smoothed FEAR30. */
function TpslEditor({ long, indexBps, entryBps, position, tp, sl, busy, onSave }: { long: boolean; indexBps: number; entryBps: number; position: number; tp: number; sl: number; busy: boolean; onSave: (tp: number, sl: number) => void }) {
  const [tpStr, setTp] = useState(tp ? (tp / 100).toFixed(2) : "");
  const [slStr, setSl] = useState(sl ? (sl / 100).toFixed(2) : "");
  const tpB = Math.round(+tpStr * 100) || 0;
  const slB = Math.round(+slStr * 100) || 0;
  const tpBad = tpB > 0 && (long ? tpB <= indexBps : tpB >= indexBps);
  const slBad = slB > 0 && (long ? slB >= indexBps : slB <= indexBps);
  const pnl = (bps: number) => ((bps - entryBps) * position * 100) / 1e6;
  const field = (label: string, v: string, set: (v: string) => void, bad: boolean, bps: number, tone: string, needAbove: boolean) => (
    <label className="flex items-center gap-2">
      <span className={`w-20 text-[11.5px] ${tone}`}>{label}</span>
      <input
        suppressHydrationWarning
        inputMode="decimal"
        value={v}
        placeholder="off"
        onChange={(e) => set(e.target.value.replace(/[^0-9.]/g, ""))}
        className={`num w-24 rounded-md border bg-ink px-2 py-1 text-right text-[12.5px] text-bone outline-none focus:border-bone/40 ${bad ? "border-alert/60" : "border-graphite"}`}
      />
      <span className={`num w-28 text-[11px] ${bad ? "text-alert" : "text-faint"}`}>
        {bad ? `Must be ${needAbove ? "above" : "below"} ${(indexBps / 100).toFixed(2)}` : bps ? `${pnl(bps) >= 0 ? "+" : "−"}$${Math.abs(pnl(bps)).toFixed(2)} at level` : ""}
      </span>
    </label>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <span className="flex items-center gap-1 text-[11.5px] text-muted">
        Close the whole position when the smoothed FEAR30 reaches
        <Tooltip text="Stored on-chain in your trader slot. Anyone can execute it once the level is reached; our keeper checks every time it cranks. It fills against the book within 5% of the index." />
      </span>
      {field("Take profit", tpStr, setTp, tpBad, tpB, "text-signal", long)}
      {field("Stop loss", slStr, setSl, slBad, slB, "text-alert", !long)}
      <span className="ml-auto flex gap-1.5">
        {tp || sl ? (
          <SmallBtn disabled={busy} onClick={() => onSave(0, 0)}>
            Remove
          </SmallBtn>
        ) : null}
        <SmallBtn strong disabled={busy || tpBad || slBad || (!tpB && !slB) || (tpB === tp && slB === sl)} onClick={() => onSave(tpB, slB)}>
          {busy ? "Saving…" : "Save"}
        </SmallBtn>
      </span>
    </div>
  );
}
