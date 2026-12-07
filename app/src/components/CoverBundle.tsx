"use client";
import { useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useMarket } from "@/lib/store";
import { feeLabel, friendlyError, sponsorKey, useActions, useSponsored } from "@/lib/actions";
import { DIR, quote, type MarketKeys, type Outcome } from "@/lib/cover";
import { HAS_FAUCET } from "@/lib/config";
import { fmtUsd } from "@/lib/math";
import type { LadderState, StrikeRow } from "@/lib/chain";
import { useWalletModal } from "./WalletModal";
import { Button, Card, Field, Row } from "./ui";

export type BundleKind = "move" | "range";

const SLIPPAGE = 0.02;
const PRESETS = [10, 50, 200];
const usdK = (micro: number) => `$${Math.round(micro / 1e6).toLocaleString()}`;
const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

type Leg = { strike: StrikeRow; side: Outcome; price: number };

/**
 * Two ladder strikes bought together.
 * Big move: YES below the lower strike + NO above the upper one. They can't both win,
 * so exactly one pays if SOL ends outside the range, nothing if it ends inside.
 * Range: NO at the lower strike + YES at the upper one. Inside the range both pay;
 * outside, one does, so part of the money always comes back.
 */
function legsFor(kind: BundleKind, lo: StrikeRow, hi: StrikeRow): Leg[] {
  const yes = (s: StrikeRow) => s.probBelow ?? 0;
  return kind === "move"
    ? [
        { strike: lo, side: "yes", price: yes(lo) },
        { strike: hi, side: "no", price: 1 - yes(hi) },
      ]
    : [
        { strike: lo, side: "no", price: 1 - yes(lo) },
        { strike: hi, side: "yes", price: yes(hi) },
      ];
}

/** Split the budget so both legs end up with about the same number of contracts. */
function split(budget: bigint, legs: Leg[]) {
  const total = legs.reduce((a, l) => a + l.price, 0) || 1;
  const first = (budget * BigInt(Math.round((legs[0].price / total) * 1e6))) / 1_000_000n;
  return [first, budget - first];
}

export function CoverBundle({ kind, ladder, keys, now, spotMicro, onBought }: { kind: BundleKind; ladder: LadderState; keys: Record<string, MarketKeys>; now: number; spotMicro: number | null; onBought?: () => void }) {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const { usdc } = useMarket();
  const { buyBundle, faucet, connected } = useActions();
  const sponsored = useSponsored();
  const { open } = useWalletModal();

  const strikes = useMemo(
    () => ladder.strikes.filter((s) => s.created && !s.resolved && s.probBelow !== null).sort((a, b) => a.strikeMicro - b.strikeMicro),
    [ladder],
  );
  // Defaults: Big move spans the whole ladder; Range brackets the current price.
  const defaults = useMemo(() => {
    if (strikes.length < 2) return [null, null] as const;
    if (kind === "move" || !spotMicro) return [strikes[0].market, strikes.at(-1)!.market] as const;
    const above = strikes.findIndex((s) => s.strikeMicro > spotMicro);
    const hi = above <= 0 ? (above === 0 ? 1 : strikes.length - 1) : above;
    return [strikes[hi - 1].market, strikes[hi].market] as const;
  }, [strikes, kind, spotMicro]);
  const [loSel, setLo] = useState<string | null>(null);
  const [hiSel, setHi] = useState<string | null>(null);
  const lo = strikes.find((s) => s.market === (loSel ?? defaults[0])) ?? null;
  const hiPick = strikes.find((s) => s.market === (hiSel ?? defaults[1])) ?? null;
  const hi = lo && hiPick && hiPick.strikeMicro > lo.strikeMicro ? hiPick : (strikes.find((s) => lo && s.strikeMicro > lo.strikeMicro) ?? null);

  const [amountStr, setAmountStr] = useState("50");
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0); // bumped after a buy to re-quote at the new prices
  const budget = BigInt(Math.max(0, Math.round((Number(amountStr) || 0) * 1e6)));
  const legs = lo && hi ? legsFor(kind, lo, hi) : null;
  const ready = !!legs && legs.every((l) => keys[l.strike.market]);

  // ---- quote both legs by simulation
  const [q, setQ] = useState<{ key: string; outs: bigint[] | null; ins: bigint[]; err?: string } | null>(null);
  const qKey = `${kind}|${lo?.market}|${hi?.market}|${budget}|${publicKey?.toBase58()}|${nonce}`;
  useEffect(() => {
    if (!ready || !legs || budget <= 0n) return;
    let stop = false;
    const t = setTimeout(async () => {
      const sponsor = await sponsorKey();
      const owner = publicKey ?? sponsor;
      const payer = sponsor ?? publicKey;
      if (!owner || !payer) return;
      const ins = split(budget, legs);
      try {
        const outs = await Promise.all(
          legs.map((l, i) => quote(connection, owner, payer, keys[l.strike.market], l.side === "yes" ? DIR.UsdcToYes : DIR.UsdcToNo, ins[i])),
        );
        if (!stop) setQ({ key: qKey, outs, ins });
      } catch (e) {
        if (!stop) setQ({ key: qKey, outs: null, ins, err: friendlyError(e) });
      }
    }, 350);
    return () => {
      stop = true;
      clearTimeout(t);
    };
    // legs is derived from lo/hi/kind, all in qKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKey, ready, connection, keys]);
  const fresh = q?.key === qKey ? q : null;
  const outs = fresh?.outs?.map((o) => Number(o) / 1e6) ?? null;
  const spend = Number(budget) / 1e6;

  const label =
    lo && hi
      ? kind === "move"
        ? `Big move: SOL below ${usdK(lo.strikeMicro)} or above ${usdK(hi.strikeMicro)} · ${fmtDate(ladder.expiryTs)}`
        : `Range: SOL ${usdK(lo.strikeMicro)}–${usdK(hi.strikeMicro)} · ${fmtDate(ladder.expiryTs)}`
      : "—";

  // Payout in each of the three places SOL can end up.
  const scenarios =
    lo && hi
      ? [
          { k: `SOL below ${usdK(lo.strikeMicro)}`, v: outs ? (kind === "move" ? outs[0] : outs[1]) : null },
          { k: `Between ${usdK(lo.strikeMicro)} and ${usdK(hi.strikeMicro)}`, v: outs ? (kind === "move" ? 0 : outs[0] + outs[1]) : null },
          { k: `SOL at or above ${usdK(hi.strikeMicro)}`, v: outs ? (kind === "move" ? outs[1] : outs[0]) : null },
        ]
      : [];
  const chance = lo && hi ? (kind === "move" ? lo.probBelow! + (1 - hi.probBelow!) : hi.probBelow! - lo.probBelow!) : null;

  async function buy() {
    if (!legs || !fresh?.outs) return;
    setBusy(true);
    try {
      await buyBundle(
        legs.map((l, i) => ({
          m: keys[l.strike.market],
          side: l.side,
          usdcMicro: fresh.ins[i],
          minOut: (fresh.outs![i] * BigInt(Math.round((1 - SLIPPAGE) * 1e4))) / 10_000n,
        })),
        label,
      );
      onBought?.();
    } catch {
      /* toast shows it */
    } finally {
      setBusy(false);
      setNonce((n) => n + 1);
    }
  }

  const chip = (s: StrikeRow, active: boolean, disabled: boolean, onClick: () => void) => (
    <button
      key={s.market}
      disabled={disabled}
      onClick={onClick}
      aria-pressed={active}
      className={`num rounded-lg border px-2.5 py-1.5 text-xs transition ${active ? "border-signal/60 bg-raise text-bone" : "border-graphite text-muted hover:text-bone"} disabled:opacity-30`}
    >
      {usdK(s.strikeMicro)}
      {spotMicro ? <span className="ml-1 text-faint">{((s.strikeMicro / spotMicro - 1) * 100).toFixed(0)}%</span> : null}
    </button>
  );

  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-[1.25fr_1fr]">
      <Card title={kind === "move" ? "Pick the range SOL breaks out of" : "Pick the range SOL stays in"}>
        <div className="space-y-5 p-4 sm:p-5">
          <p className="text-sm leading-relaxed text-muted">
            {kind === "move"
              ? "Pays if SOL ends below the lower price or above the upper one, whichever way it breaks. For when you expect a big move but not its direction."
              : "Pays the most if SOL ends between the two prices. Outside the range one leg still pays, so part of your money comes back."}
          </p>
          {strikes.length < 2 ? (
            <p className="text-sm text-faint">This ladder needs at least two open strikes.</p>
          ) : (
            <>
              <div>
                <div className="mb-2 text-xs text-faint">Lower price</div>
                <div className="flex flex-wrap gap-2">
                  {strikes.slice(0, -1).map((s) => chip(s, s.market === lo?.market, false, () => setLo(s.market)))}
                </div>
              </div>
              <div>
                <div className="mb-2 text-xs text-faint">Upper price</div>
                <div className="flex flex-wrap gap-2">
                  {strikes.slice(1).map((s) => chip(s, s.market === hi?.market, !!lo && s.strikeMicro <= lo.strikeMicro, () => setHi(s.market)))}
                </div>
              </div>
              <div className="flex items-baseline justify-between text-xs text-faint">
                <span>Settles {fmtDate(ladder.expiryTs)} · {Math.max(0, Math.round((ladder.expiryTs - now) / 3600))}h left</span>
                <span className="num">SOL now {spotMicro ? fmtUsd(spotMicro / 1e6) : "—"}</span>
              </div>
            </>
          )}
          {legs && (
            <div className="rounded-xl border border-graphite p-3 text-xs text-faint">
              <div className="mb-1 text-muted">You&apos;re buying two ladder contracts</div>
              {legs.map((l, i) => (
                <div key={l.strike.market} className="num flex justify-between py-0.5">
                  <span>
                    SOL {l.side === "yes" ? "below" : "above"} {usdK(l.strike.strikeMicro)}
                  </span>
                  <span>
                    {(l.price * 100).toFixed(1)}% · {fresh ? fmtUsd(Number(fresh.ins[i]) / 1e6) : "…"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card title="Buy">
        <div className="space-y-4 p-4 sm:p-5">
          <div className="rounded-xl border border-graphite bg-ink p-4">
            <div className="text-xs text-muted">{kind === "move" ? "You're paid if" : "You're paid most if"}</div>
            <div className="mt-1 text-lg font-medium">{label}</div>
          </div>
          <Field
            label="You pay"
            suffix="USDC"
            inputMode="decimal"
            value={amountStr}
            onChange={(e) => setAmountStr(e.target.value.replace(/[^0-9.]/g, ""))}
            right={<span className="num">{usdc !== null ? `Wallet ${fmtUsd(usdc / 1e6)}` : ""}</span>}
          />
          <div className="flex gap-2">
            {PRESETS.map((p) => (
              <button key={p} onClick={() => setAmountStr(String(p))} className="num flex-1 rounded-lg border border-graphite py-1.5 text-xs text-muted hover:text-bone">
                ${p}
              </button>
            ))}
          </div>
          <div className="rounded-xl border border-graphite p-3">
            <div className="mb-1 text-xs text-faint">If SOL settles…</div>
            {scenarios.map((s) => (
              <Row
                key={s.k}
                k={s.k}
                v={s.v === null ? (fresh?.err ? "—" : "…") : `${fmtUsd(s.v)} (${s.v - spend >= 0 ? "+" : ""}${fmtUsd(s.v - spend)})`}
                tone={s.v === null ? undefined : s.v > spend ? "signal" : s.v === 0 ? "alert" : "muted"}
              />
            ))}
            <div className="my-2 border-t border-graphite" />
            <Row
              k={kind === "move" ? "Market chance of a big move" : "Market chance SOL ends in range"}
              v={chance === null ? "—" : `${(chance * 100).toFixed(1)}%`}
              tone="muted"
            />
            <Row k="Network fee" v={feeLabel(sponsored)} tone="muted" />
          </div>
          {fresh?.err && <p className="text-xs text-alert">{fresh.err}</p>}
          {!connected ? (
            <Button className="w-full" onClick={open}>Connect to buy</Button>
          ) : usdc !== null && Number(budget) > usdc ? (
            HAS_FAUCET ? (
              <Button tone="ghost" className="w-full" onClick={() => faucet()}>Get test USDC</Button>
            ) : (
              <Button className="w-full" disabled>Not enough USDC</Button>
            )
          ) : (
            <Button className="w-full" disabled={busy || !fresh?.outs || budget <= 0n} onClick={buy}>
              {busy ? "Working…" : fresh?.outs ? `Pay ${fmtUsd(spend)} · one approval, two trades` : "Getting a quote…"}
            </Button>
          )}
          <p className="text-xs leading-relaxed text-faint">
            Each leg is its own pm-AMM trade (two swaps don&apos;t fit in one Solana transaction), signed together in one approval. Both appear under Your cover,
            where you can sell either leg back any time before the date.
          </p>
        </div>
      </Card>
    </div>
  );
}
