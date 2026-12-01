"use client";
import { useMarket } from "@/lib/store";
import { explorerTx } from "@/lib/config";
import { useState } from "react";
import { Card } from "./ui";
import { Tooltip } from "./Tooltip";

export function Tape() {
  const { fills: all, slot } = useMarket();
  const [mine, setMine] = useState(false);
  const fills = mine ? all.filter((f) => f.trader === slot) : all;
  return (
    <Card
      title="Recent trades"
      right={
        slot >= 0 ? (
          <span className="flex items-center gap-1.5 text-[11px]">
            <span className="flex rounded-md border border-graphite p-0.5">
              {([false, true] as const).map((m) => (
                <button key={String(m)} onClick={() => setMine(m)} aria-pressed={mine === m} className={`rounded px-1.5 py-0.5 ${mine === m ? "bg-raise text-bone" : "text-faint hover:text-muted"}`}>
                  {m ? "Mine" : "All"}
                </button>
              ))}
            </span>
            <Tooltip text="Mine shows trades you took. Fills of your resting orders show up in your position." />
          </span>
        ) : null
      }
    >
          <div className="max-h-64 overflow-y-auto">
            <table className="w-full text-[12.5px]">
              <thead className="sticky top-0 bg-panel text-[10.5px] uppercase tracking-[0.08em] text-faint">
                <tr>
                  <th className="px-4 py-1.5 text-left font-normal">Time</th>
                  <th className="px-4 py-1.5 text-left font-normal">Side</th>
                  <th className="px-4 py-1.5 text-right font-normal">Price</th>
                  <th className="px-4 py-1.5 text-right font-normal">Size</th>
                  <th className="px-4 py-1.5 text-right font-normal" />
                </tr>
              </thead>
              <tbody>
                {fills.slice(0, 40).map((f, i) => (
                  <tr key={`${f.sig}-${i}`} className={`border-t border-graphite/50 ${f.trader === slot ? "bg-raise/60" : ""}`}>
                    <td className="num px-4 py-1.5 text-muted">{new Date(f.time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</td>
                    <td className={`px-4 py-1.5 ${f.side === "buy" ? "text-signal" : "text-alert"}`}>{f.side === "buy" ? "Buy" : "Sell"}</td>
                    <td className="num px-4 py-1.5 text-right">{(f.priceBps / 100).toFixed(2)}</td>
                    <td className="num px-4 py-1.5 text-right">{f.qty.toLocaleString()}</td>
                    <td className="px-4 py-1.5 text-right">
                      <a href={explorerTx(f.sig)} target="_blank" rel="noreferrer" className="text-faint hover:text-bone" aria-label="View transaction">↗</a>
                    </td>
                  </tr>
                ))}
                {fills.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-faint">{mine ? "You haven't taken any trades yet" : "No trades yet"}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
  );
}
