"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useMarket } from "@/lib/store";
import { sweepLimit, useActions } from "@/lib/actions";
import { useWalletModal } from "./WalletModal";
import { HAS_FAUCET, LOT_MICRO_PER_BP } from "@/lib/config";
import { concentration, fmtUsd, freeCollateral, hedgePlan, liquidationBps, notional, oiRoom, walkBook } from "@/lib/math";
import { Button, Card, Field, Num, Row, Segmented, Skeleton, Usd } from "./ui";
import { ScenarioChart } from "./ScenarioChart";
import { PositionCard } from "./PositionCard";
import { PageHero } from "./PageHero";

const RANGES = [
  { value: "full", label: "Full", pct: null },
  { value: "50", label: "±50%", pct: 50 },
  { value: "20", label: "±20%", pct: 20 },
  { value: "10", label: "±10%", pct: 10 },
  { value: "5", label: "±5%", pct: 5 },
  { value: "custom", label: "Custom", pct: 0 },
] as const;
type RangeKey = (typeof RANGES)[number]["value"];

const VENUES = ["Orca", "Raydium", "Meteora", "Other"] as const;

export function HedgeFlow() {
  const { snap, slot, usdc } = useMarket();
  const { placeOrder, faucet, connected } = useActions();
  const { open } = useWalletModal();
  const [venue, setVenue] = useState<(typeof VENUES)[number]>("Orca");
  const [lpStr, setLpStr] = useState("10000");
  const [range, setRange] = useState<RangeKey>("10");
  const [customPct, setCustomPct] = useState(15);
  const [strength, setStrength] = useState(100);
  const [bufferX, setBufferX] = useState(2);
  const [busy, setBusy] = useState(false);

  const perp = snap?.perp;
  const idx = snap?.index;
  const lpUsd = Math.max(0, Number(lpStr) || 0);
  const rangePct = range === "custom" ? customPct : RANGES.find((r) => r.value === range)!.pct;

  const calc = useMemo(() => {
    if (!perp || !idx) return null;
    const base = hedgePlan(lpUsd, rangePct, idx.emaBps, perp.imBps);
    const target = Math.round((base.contracts * strength) / 100);
    const existing = slot >= 0 ? perp.traders[slot] : null;
    // The hedge is a net long of `target`: an existing long counts toward it, an existing short must be bought back first.
    const pos = existing?.position ?? 0;
    const held = Math.max(0, pos);
    let contracts = Math.max(0, target - pos);
    // A buy grows open interest by at most the taker's long growth (buying back a short adds none).
    const room = oiRoom(perp, idx) + Math.max(0, -pos);
    const posRoom = Math.max(0, perp.maxPosition - pos - (existing?.openBids ?? 0));
    const capped = contracts > Math.min(room, posRoom);
    contracts = Math.max(0, Math.min(contracts, room, posRoom));
    const plan = { ...base, contracts: target, notionalUsd: notional(contracts, idx.emaBps) / 1e6, marginUsd: (notional(contracts, idx.emaBps) * perp.imBps) / 1e4 / 1e6 };

    // Walk the book for an entry estimate, as the program matches it (own asks skipped, at most MAX_FILLS makers).
    const limit = sweepLimit("buy", contracts, perp, idx.emaBps, 0.02, slot);
    const w = limit !== null && contracts > 0 ? walkBook(perp, "buy", contracts, slot, limit) : { fills: [], filled: 0, avgBps: null };
    const fillable = w.filled;
    const avgBps = w.avgBps ?? idx.emaBps;
    let feeMicro = 0;
    let fillLossMicro = 0;
    for (const f of w.fills) {
      feeMicro += Math.ceil((notional(f.qty, f.priceBps) * perp.takerFeeBps) / 1e4);
      // Buying above the index EMA costs equity at once (perp.rs checks equity ≥ IM right after the fill).
      fillLossMicro += notional(f.qty, f.priceBps - idx.emaBps);
    }
    const gapMarginUsd = (notional(contracts, idx.emaBps) * perp.imBps) / 1e4 / 1e6;
    const depositMicro = Math.ceil((gapMarginUsd * bufferX * 1e6) / 1e4) * 1e4 + feeMicro + Math.max(0, fillLossMicro);
    const free = existing ? freeCollateral(perp, existing, slot, idx.emaBps) : 0;
    const needDeposit = Math.max(0, depositMicro - Math.max(0, free));
    // Liquidation level after this trade.
    const after = {
      owner: "",
      collateral: (existing?.collateral ?? 0) + needDeposit - feeMicro,
      position: (existing?.position ?? 0) + fillable,
      quote: (existing?.quote ?? 0) - Math.round(fillable * avgBps * LOT_MICRO_PER_BP),
      fundingSnapshot: perp.cumFunding,
      openBids: 0,
      openAsks: 0,
      tpBps: 0,
      slBps: 0,
      lastActiveTs: 0,
    };
    const liq = liquidationBps(perp, after);
    return { plan, buy: contracts, held, capped, fillable, avgBps, limit, feeMicro, needDeposit: contracts ? needDeposit : 0, liq, c: concentration(rangePct) };
  }, [perp, idx, lpUsd, rangePct, strength, slot, bufferX]);

  const short = (usdc ?? 0) < (calc?.needDeposit ?? 0);
  const disabled = !calc || calc.buy === 0 || calc.limit === null || busy || !!snap?.stale;

  const submit = async () => {
    if (!calc || calc.limit === null) return;
    setBusy(true);
    try {
      await placeOrder("buy", calc.limit, calc.buy, true, calc.needDeposit, calc.held ? "Topping up your hedge" : "Opening your LP hedge");
    } catch {
      // placeOrder shows its own error toast.
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHero
        art="hedge"
        eyebrow="Hedge my LP"
        title="Protect your LP from a volatility spike."
        sub="Tell us about your SOL-USDC position. We work out how much more it would lose if SOL gets wilder, and size a FEAR30 long that pays about the same."
      />
      <div className="mx-auto max-w-[1400px] px-4 pt-10 sm:px-6">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        {/* Inputs */}
        <div className="space-y-5">
          <Card title={<span className="flex items-center gap-3"><span className="num grid size-6 place-items-center rounded-md border border-signal/40 text-xs text-signal">1</span>Your position</span>}>
            <div className="space-y-4 p-4">
              <div>
                <p className="mb-1.5 text-xs text-muted">Where is it?</p>
                <Segmented size="sm" value={venue} onChange={setVenue} options={VENUES.map((v) => ({ value: v, label: v }))} />
              </div>
              <Field label="Position value" suffix="USD" inputMode="decimal" value={lpStr} onChange={(e) => setLpStr(e.target.value.replace(/[^0-9.]/g, ""))} />
              <div className="flex gap-2">
                {[1_000, 10_000, 50_000, 250_000].map((v) => (
                  <button key={v} onClick={() => setLpStr(String(v))} className="num flex-1 rounded-lg border border-graphite py-1 text-xs text-muted hover:text-bone">
                    ${v >= 1000 ? `${v / 1000}k` : v}
                  </button>
                ))}
              </div>
              <div>
                <p className="mb-1.5 flex justify-between text-xs text-muted">
                  Price range
                  <span className="num text-faint">{calc ? `${calc.c.toFixed(1)}× full-range risk` : ""}</span>
                </p>
                <Segmented size="sm" value={range} onChange={setRange} options={RANGES.map((r) => ({ value: r.value, label: r.label }))} />
                {range === "custom" && (
                  <div className="mt-3">
                    <p className="mb-1 flex justify-between text-xs text-muted">
                      <span className="num text-bone">±{customPct}%</span>
                      <span className="num text-faint">
                        ${(((snap?.spotMicro ?? 0) / 1e6) * (1 - customPct / 100)).toFixed(2)} – ${(((snap?.spotMicro ?? 0) / 1e6) * (1 + customPct / 100)).toFixed(2)}
                      </span>
                    </p>
                    <input type="range" min={1} max={90} value={customPct} onChange={(e) => setCustomPct(+e.target.value)} className="w-full" aria-label="Custom range width" />
                  </div>
                )}
                <p className="mt-2 text-xs leading-relaxed text-faint">Tighter ranges earn more fees and lose more when SOL moves.</p>
              </div>
            </div>
          </Card>

          <Card title={<span className="flex items-center gap-3"><span className="num grid size-6 place-items-center rounded-md border border-signal/40 text-xs text-signal">2</span>How much to hedge</span>}>
            <div className="space-y-4 p-4">
              <div>
                <p className="mb-1.5 flex justify-between text-xs text-muted">
                  Hedge strength <span className="num text-bone">{strength}%</span>
                </p>
                <input type="range" min={25} max={150} step={5} value={strength} onChange={(e) => setStrength(+e.target.value)} className="w-full" aria-label="Hedge strength" />
                <p className="mt-1 text-xs text-faint">100% offsets the first vol point of extra loss. Less is cheaper; more over-hedges.</p>
              </div>
              <div>
                <p className="mb-1.5 flex justify-between text-xs text-muted">
                  Safety buffer <span className="num text-bone">{bufferX}× margin</span>
                </p>
                <input type="range" min={1.2} max={4} step={0.1} value={bufferX} onChange={(e) => setBufferX(+e.target.value)} className="w-full" aria-label="Safety buffer" />
                <p className="mt-1 text-xs text-faint">More collateral pushes your liquidation level further away if FEAR30 falls.</p>
              </div>
            </div>
          </Card>

          <Card title="Good to know">
            <ul className="space-y-2.5 p-4 text-[13px] leading-relaxed text-muted">
              <li>This is an approximate hedge. FEAR30 tracks <span className="text-bone">expected</span> volatility; your LP loses to <span className="text-bone">actual</span> volatility. They usually move together.</li>
              <li>Funding constantly pulls the perp toward the index. Longs pay it while the perp trades above FEAR30 and earn it while below.</li>
              <li>If FEAR30 falls, your hedge loses a little while your LP earns calmer fees. Keep the buffer comfortable.</li>
              <li>
                See how the number is made on <Link className="text-bone underline decoration-graphite underline-offset-2 hover:decoration-bone" href="/fear30">How FEAR30 works</Link>.
              </li>
            </ul>
          </Card>
        </div>

        {/* Result */}
        <div className="space-y-5">
          <Card className="overflow-hidden">
            {!calc ? (
              <div className="space-y-3 p-6">
                <Skeleton className="h-8 w-48" />
                <Skeleton className="h-56 w-full" />
              </div>
            ) : (
              <div className="grid gap-0 xl:grid-cols-[minmax(0,1fr)_320px]">
                <div className="p-5 sm:p-6">
                  <p className="eyebrow">Your hedge</p>
                  <p className="display mt-3 text-[44px] sm:text-[56px]">
                    Long <Num value={calc.plan.contracts} dp={0} className="text-signal" /> FEAR30
                  </p>
                  {calc.held > 0 && (
                    <div className="mt-3 max-w-sm">
                      <div className="mb-1 flex justify-between text-[11px] text-faint">
                        <span>Already hedged</span>
                        <span className="num">
                          {calc.held.toLocaleString()} / {calc.plan.contracts.toLocaleString()} · {Math.min(999, Math.round((calc.held / Math.max(1, calc.plan.contracts)) * 100))}%
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-graphite">
                        <div className="h-full rounded-full bg-signal transition-all duration-500" style={{ width: `${Math.min(100, (calc.held / Math.max(1, calc.plan.contracts)) * 100)}%` }} />
                      </div>
                    </div>
                  )}
                  <p className="mt-3 text-sm text-muted">
                    Pays about <span className="num text-bone">{fmtUsd(calc.plan.contracts * 0.01)}</span> for every point FEAR30 rises. Your LP loses about{" "}
                    <span className="num text-bone">{fmtUsd(calc.plan.lossPerPoint)}</span> per point.
                  </p>
                  <div className="mt-5">
                    <p className="mb-2 text-xs text-faint">P&amp;L over 30 days if FEAR30 ends up at…, compared with today&apos;s expected LP cost</p>
                    <ScenarioChart lpUsd={lpUsd} rangePct={rangePct} plan={calc.plan} />
                  </div>
                </div>
                <div className="border-t border-graphite bg-raise/40 p-5 xl:border-l xl:border-t-0">
                  <Row k="Expected 30-day vol cost of your LP" hint="What your LP is expected to lose to price swings over 30 days at today's FEAR30 (LVR ≈ V·σ²·τ/8, scaled by your range). Fees usually offset some or all of it." v={fmtUsd(calc.plan.expectedLoss, 0)} />
                  <Row k="Today's FEAR30" v={<Num value={(idx?.emaBps ?? 0) / 100} />} />
                  <Row k="Est. entry" hint="Average price from walking today's order book." v={<Num value={calc.avgBps / 100} />} />
                  <Row k="This order" v={calc.buy === 0 ? "—" : <span><span className="num">{calc.buy.toLocaleString()}</span> <span className="text-faint">·</span> <Usd micro={notional(calc.buy, calc.avgBps)} /></span>} />
                  <Row k="Trading fee" v={<Usd micro={calc.feeMicro} />} tone="muted" />
                  <Row k="Liquidation if FEAR30 falls to" hint="If smoothed FEAR30 drops to this level your hedge is taken over by a liquidator. Raise the safety buffer to push it lower." v={calc.liq ? <Num value={calc.liq / 100} /> : "None"} tone={calc.liq ? "alert" : "muted"} />
                  <div className="my-3 border-t border-graphite" />
                  <Row k="Deposit now" v={<Usd micro={calc.needDeposit} />} />
                  {calc.capped && <p className="mt-2 text-xs text-bone">Reduced to fit today&apos;s position and open-interest limits, which grow with ladder liquidity.</p>}
                  {calc.held > 0 && (
                    <p className="mt-2 text-xs text-signal">
                      You already hold {calc.held.toLocaleString()} long
                      {calc.buy > 0
                        ? `; this adds ${calc.buy.toLocaleString()} more.`
                        : calc.held > calc.plan.contracts * 1.1
                          ? `, ${(calc.held - calc.plan.contracts).toLocaleString()} more than this plan needs. You can reduce it on Trade.`
                          : ". You're fully hedged at this size."}
                    </p>
                  )}
                  {calc.buy > 0 && calc.fillable === 0 && <p className="mt-2 text-xs text-bone">No sellers on the book right now. Try again in a few seconds.</p>}
                  {calc.buy > 0 && calc.fillable > 0 && calc.fillable < calc.buy && (
                    <p className="mt-2 text-xs text-bone">Only {calc.fillable.toLocaleString()} contracts are offered right now; the rest won&apos;t fill.</p>
                  )}
                  {snap?.stale && <p className="mt-2 text-xs text-alert">FEAR30 hasn&apos;t updated for 30 minutes. New positions are paused until it does.</p>}

                  <div className="mt-4">
                    {!connected ? (
                      <Button className="w-full" onClick={open}>Connect wallet</Button>
                    ) : short && HAS_FAUCET ? (
                      <Button tone="bone" className="w-full" onClick={faucet}>Get test USDC first</Button>
                    ) : (
                      <Button className="w-full" disabled={disabled || short} onClick={submit}>
                        {busy ? "Opening…" : short ? "Not enough USDC" : calc.held && calc.buy === 0 ? "Hedged" : `${calc.held ? "Top up hedge" : "Open hedge"}${calc.needDeposit > 0 ? ` · deposit ${fmtUsd(calc.needDeposit / 1e6)}` : ""}`}
                      </Button>
                    )}
                    <p className="mt-2 text-center text-[11px] text-faint">{calc.held ? "One transaction: deposits if needed, then buys." : "One transaction: opens your account, deposits, and buys."}</p>
                  </div>
                </div>
              </div>
            )}
          </Card>

          <PositionCard compact />
        </div>
      </div>
      </div>
    </div>
  );
}
