"use client";
import { useMarket } from "@/lib/store";
import { explorerTx } from "@/lib/config";
import { Card } from "./ui";

export function Tape() {
  const { fills, slot } = useMarket();
  return (
    <Card title="Recent trades">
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
                    <td colSpan={5} className="px-4 py-6 text-center text-faint">No trades yet</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
  );
}
