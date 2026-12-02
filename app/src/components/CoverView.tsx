"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useMarket } from "@/lib/store";
import { feeLabel, friendlyError, sponsorKey, useActions, useSponsored } from "@/lib/actions";
import { DIR, fetchHoldings, parseMarketKeys, quote, type MarketKeys, type Outcome } from "@/lib/cover";
import { IS_LOCAL } from "@/lib/config";
import { fmtUsd } from "@/lib/math";
import type { LadderState, StrikeRow } from "@/lib/chain";
import { useWalletModal } from "./WalletModal";
import { Button, Card, Field, Row, Segmented, Skeleton } from "./ui";
import { CoverBundle, type BundleKind } from "./CoverBundle";

const SLIPPAGE = 0.02;
const MIN_LEFT_SECS = 90; // markets this close to expiry aren't offered (The Roll is 6 min)
const PRESETS = [5, 25, 100];

const usdK = (micro: number) => `$${Math.round(micro / 1e6).toLocaleString()}`;
const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
function left(secs: number) {
  if (secs <= 0) return "expired";
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

type Pick = { ladder: LadderState; strike: StrikeRow };

/** Outcome tokens use 6 decimals, like USDC: 1 token pays $1 if it wins. */
const tokens = (raw: bigint) => Number(raw) / 1e6;

function useMarketKeys(markets: string[]) {
  const { connection } = useConnection();
  const [keys, setKeys] = useState<Record<string, MarketKeys>>({});
  const missing = markets.filter((m) => !keys[m]).join(",");
  useEffect(() => {
    if (!missing) return;
    const list = missing.split(",").map((m) => new PublicKey(m));
    connection
      .getMultipleAccountsInfo(list)
      .then((infos) => {
        const next: Record<string, MarketKeys> = {};
        infos.forEach((info, i) => info && (next[list[i].toBase58()] = parseMarketKeys(list[i], info.data)));
        setKeys((k) => ({ ...k, ...next }));
      })
      .catch(() => {});
  }, [connection, missing]);
  return keys;
}

export function CoverView() {
  const { snap } = useMarket();
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const { buyCover, sellCover, claimCover, faucet, report, connected } = useActions();
  const sponsored = useSponsored();
  const { usdc } = useMarket();
  const { open } = useWalletModal();
  const now = snap?.now ?? 0;

  const live = useMemo(
    () => (snap?.ladders ?? []).filter((l) => !l.settled && l.expiryTs - now > MIN_LEFT_SECS && l.strikes.some((s) => s.created && !s.resolved)).sort((a, b) => a.expiryTs - b.expiryTs),
    [snap, now],
  );
  const allStrikes = useMemo(() => (snap?.ladders ?? []).flatMap((l) => l.strikes.filter((s) => s.created).map((s) => ({ ladder: l, strike: s }))), [snap]);
  const keys = useMarketKeys(useMemo(() => allStrikes.map((p) => p.strike.market), [allStrikes]));

  const [mode, setMode] = useState<"single" | BundleKind>("single");
  const [side, setSide] = useState<Outcome>("yes");
  const [ladderId, setLadderId] = useState<number | null>(null);
  const [marketAddr, setMarketAddr] = useState<string | null>(null);
  const [amountStr, setAmountStr] = useState("25");
  const [busy, setBusy] = useState(false);

  const [origin, setOrigin] = useState("");
  useEffect(() => {
    const t = setTimeout(() => {
      setOrigin(window.location.origin);
      const q = new URLSearchParams(window.location.search);
      const mk = q.get("market");
      if (q.get("side") === "no" || q.get("side") === "yes") setSide(q.get("side") as Outcome);
      if (mk) setMarketAddr(mk);
    }, 0);
    return () => clearTimeout(t);
  }, []);
  const linked = live.find((l) => l.strikes.some((s) => s.market === marketAddr));
  const ladder = live.find((l) => l.id === ladderId) ?? linked ?? live.at(-1) ?? null;
  const strikes = (ladder?.strikes ?? []).filter((s) => s.created && !s.resolved && s.probBelow !== null);
  // Default: the deepest crash strike (cheapest cover).
  const strike = strikes.find((s) => s.market === marketAddr) ?? strikes[0] ?? null;
  const m = strike ? keys[strike.market] : undefined;
  const pick: Pick | null = ladder && strike ? { ladder, strike } : null;

  // ---- live quote by simulation
  const amountMicro = BigInt(Math.max(0, Math.round((Number(amountStr) || 0) * 1e6)));
  const [q, setQ] = useState<{ key: string; out: bigint | null; err?: string } | null>(null);
  // Bumped after each buy/sell and every 15 s, so minOut never comes from a stale quote.
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setNonce((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  const qKey = `${strike?.market}|${side}|${amountMicro}|${publicKey?.toBase58()}|${nonce}`;
  useEffect(() => {
    if (!m || amountMicro <= 0n) return;
    let stop = false;
    const t = setTimeout(async () => {
      const sponsor = await sponsorKey();
      // Anyone can be quoted: without a wallet we simulate as the sponsor (or skip).
      const owner = publicKey ?? sponsor;
      const payer = sponsor ?? publicKey;
      if (!owner || !payer) return;
      try {
        const out = await quote(connection, owner, payer, m, side === "yes" ? DIR.UsdcToYes : DIR.UsdcToNo, amountMicro);
        if (!stop) setQ({ key: qKey, out });
      } catch (e) {
        if (!stop) setQ({ key: qKey, out: null, err: friendlyError(e) });
      }
    }, 350);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [qKey, m, amountMicro, side, publicKey, connection]);
  const fresh = q?.key === qKey ? q : null;
  const payout = fresh?.out ? tokens(fresh.out) : null;
  const spend = Number(amountMicro) / 1e6;

  // ---- holdings
  const [holdings, setHoldings] = useState<{ market: string; yes: bigint; no: bigint }[]>([]);
  const loadHoldings = useCallback(async () => {
    const ms = Object.values(keys);
    if (!publicKey || !ms.length) return;
    const h = await fetchHoldings(connection, publicKey, ms).catch(() => []);
    setHoldings(h);
  }, [publicKey, keys, connection]);
  useEffect(() => {
    const first = setTimeout(loadHoldings, 0);
    const t = setInterval(loadHoldings, 15_000);
    return () => (clearTimeout(first), clearInterval(t));
  }, [loadHoldings]);

  const label = (p: Pick, s: Outcome) => `SOL ${s === "yes" ? "below" : "above"} ${usdK(p.strike.strikeMicro)} · ${fmtDate(p.ladder.expiryTs)}`;

  async function buy() {
    if (!m || !pick || !fresh?.out) return;
    setBusy(true);
    try {
      const minOut = (fresh.out * BigInt(Math.round((1 - SLIPPAGE) * 1e4))) / 10_000n;
      await buyCover(m, side, amountMicro, minOut, label(pick, side));
      await loadHoldings();
    } catch {
      /* toast shows it */
    } finally {
      setNonce((n) => n + 1);
      setBusy(false);
    }
  }

  async function sell(p: Pick, mk: MarketKeys, s: Outcome, raw: bigint) {
    if (!publicKey) return;
    setBusy(true);
    try {
      // The fresh quote can fail before anything is sent; report() gives that a toast too.
      const out = await report("Couldn't get a price to sell", async () => {
        const payer = (await sponsorKey()) ?? publicKey;
        return quote(connection, publicKey, payer, mk, s === "yes" ? DIR.YesToUsdc : DIR.NoToUsdc, raw);
      });
      await sellCover(mk, s, raw, (out * 98n) / 100n, label(p, s));
      await loadHoldings();
    } catch {
      /* toast shows it */
    } finally {
      setNonce((n) => n + 1);
      setBusy(false);
    }
  }

  async function claim(p: Pick, mk: MarketKeys, raw: bigint, s: Outcome) {
    setBusy(true);
    try {
      await claimCover(mk, raw, label(p, s));
      await loadHoldings();
    } catch {
      /* toast shows it */
    } finally {
      setBusy(false);
    }
  }

  const positions = (publicKey ? holdings : [])
    .flatMap((h) => {
      const p = allStrikes.find((x) => x.strike.market === h.market);
      const mk = keys[h.market];
      if (!p || !mk) return [];
      return (["yes", "no"] as const).filter((s) => h[s] > 0n).map((s) => ({ p, mk, s, raw: h[s] }));
    })
    .sort((a, b) => a.p.ladder.expiryTs - b.p.ladder.expiryTs);

  const [copied, setCopied] = useState(false);
  async function share() {
    if (!strike) return;
    const url = `${window.location.origin}/cover?market=${strike.market}&side=${side}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", url);
    }
  }
  // dial.to renders any Solana Action; X and other clients unfurl the /cover link itself once the domain is registered.
  const blinkUrl = strike && origin ? `https://dial.to/?action=solana-action:${encodeURIComponent(`${origin}/api/actions/cover?market=${strike.market}&side=${side}`)}` : null;

  const price = strike?.probBelow === null || strike?.probBelow === undefined ? null : side === "yes" ? strike.probBelow : 1 - strike.probBelow;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <p className="text-[11px] uppercase tracking-[0.12em] text-signal">Crash cover</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Get paid if SOL crashes.</h1>
      <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-muted">
        Each contract pays <span className="text-bone">$1</span> if SOL settles below the price you pick on the date, and nothing otherwise. Prices are live
        odds from PREDICT pm-AMM markets, settled by Pyth. The same markets set FEAR30, so every trade here sharpens the index.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <div className="w-full sm:w-auto sm:min-w-[380px]">
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: "single", label: "One price" },
              { value: "move", label: "Big move" },
              { value: "range", label: "Range" },
            ]}
          />
        </div>
        {live.length > 1 && (
          <div className="flex gap-1">
            {live.map((l) => (
              <button
                key={l.id}
                onClick={() => (setLadderId(l.id), setMarketAddr(null))}
                className={`rounded-md px-2 py-1 text-[11px] ${l.id === ladder?.id ? "bg-raise text-bone" : "text-faint hover:text-bone"}`}
              >
                {fmtDate(l.expiryTs)}
              </button>
            ))}
          </div>
        )}
      </div>

      {mode !== "single" ? (
        ladder ? (
          <CoverBundle key={`${mode}-${ladder.id}`} kind={mode} ladder={ladder} keys={keys} now={now} spotMicro={snap?.spotMicro ?? null} onBought={loadHoldings} />
        ) : (
          <p className="mt-6 text-sm text-muted">{snap ? "No ladder is open right now. The keeper opens new ones; check back shortly." : "Loading…"}</p>
        )
      ) : (
      <div className="mt-4 grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <Card title="Pick your cover">
          <div className="p-4 sm:p-5">
            <Segmented
              value={side}
              onChange={setSide}
              options={[
                { value: "yes", label: "SOL falls below", tone: "alert" },
                { value: "no", label: "SOL stays above", tone: "signal" },
              ]}
            />
            {!snap ? (
              <Skeleton className="mt-4 h-48" />
            ) : !ladder ? (
              <p className="mt-6 text-sm text-muted">No ladder is open right now. The keeper opens new ones; check back shortly.</p>
            ) : (
              <>
                <div className="mt-4 flex items-baseline justify-between text-xs text-faint">
                  <span>Settles {fmtDate(ladder.expiryTs)} · {left(ladder.expiryTs - now)} left</span>
                  <span className="num">SOL now {snap.spotMicro ? fmtUsd(snap.spotMicro / 1e6) : "—"}</span>
                </div>
                <ul className="mt-2 divide-y divide-graphite overflow-hidden rounded-xl border border-graphite">
                  {strikes.map((s) => {
                    const chance = side === "yes" ? s.probBelow! : 1 - s.probBelow!;
                    const drop = snap.spotMicro ? (s.strikeMicro / snap.spotMicro - 1) * 100 : null;
                    const active = s.market === strike?.market;
                    return (
                      <li key={s.market}>
                        <button
                          onClick={() => setMarketAddr(s.market)}
                          aria-pressed={active}
                          className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${active ? "bg-raise" : "hover:bg-raise/50"}`}
                        >
                          <span className={`size-2 shrink-0 rounded-full ${active ? (side === "yes" ? "bg-alert" : "bg-signal") : "bg-graphite"}`} />
                          <span className="flex-1">
                            <span className="block text-sm font-medium">
                              SOL {side === "yes" ? "below" : "above"} {usdK(s.strikeMicro)}
                            </span>
                            <span className="num block text-xs text-faint">{drop === null ? "" : `${drop > 0 ? "+" : ""}${drop.toFixed(1)}% from now`}</span>
                          </span>
                          <span className="text-right">
                            <span className="num block text-sm text-bone">{(chance * 100).toFixed(1)}%</span>
                            <span className="num block text-xs text-faint">{chance > 0 ? `${(1 / chance).toFixed(1)}× payout` : "—"}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-3 text-xs leading-relaxed text-faint">
                  Chance = the market&apos;s price per $1 of payout. pm-AMM&apos;s fee (paid to PREDICT&apos;s DAO and to Unsettled as the market creator) is included in your quote.
                </p>
              </>
            )}
          </div>
        </Card>

        <Card title="Buy">
          <div className="space-y-4 p-4 sm:p-5">
            <div className="rounded-xl border border-graphite bg-ink p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="text-xs text-muted">You&apos;re covered if</div>
                {strike && (
                  <span className="flex shrink-0 gap-3 text-[11px]">
                    <button onClick={share} className="text-faint hover:text-bone">{copied ? "Link copied" : "Share"}</button>
                    {blinkUrl && !IS_LOCAL && (
                      <a href={blinkUrl} target="_blank" rel="noreferrer" className="text-faint hover:text-bone">Blink ↗</a>
                    )}
                  </span>
                )}
              </div>
              <div className="mt-1 text-lg font-medium">{pick ? label(pick, side) : "—"}</div>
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
              <Row k="Pays out if right" v={payout === null ? (fresh?.err ? "—" : "…") : fmtUsd(payout)} tone={payout ? "signal" : undefined} />
              <Row k="Profit if right" v={payout === null ? "—" : fmtUsd(payout - spend)} />
              <Row k="Average price" v={payout ? `${((spend / payout) * 100).toFixed(1)}¢ per $1` : "—"} hint="Includes the pm-AMM fee and price impact. Market price before your trade shown under Chance." />
              <Row k="Market chance" v={price === null ? "—" : `${(price * 100).toFixed(1)}%`} tone="muted" />
              <Row k="Network fee" v={feeLabel(sponsored)} tone="muted" />
            </div>
            {fresh?.err && <p className="text-xs text-alert">{fresh.err}</p>}
            {!connected ? (
              <Button className="w-full" onClick={open}>Connect to buy</Button>
            ) : usdc !== null && Number(amountMicro) > usdc ? (
              IS_LOCAL ? (
                <Button tone="ghost" className="w-full" onClick={() => faucet()}>Get test USDC</Button>
              ) : (
                <Button className="w-full" disabled>Not enough USDC</Button>
              )
            ) : (
              <Button tone={side === "yes" ? "alert" : "signal"} className="w-full" disabled={busy || !fresh?.out || amountMicro <= 0n} onClick={buy}>
                {busy ? "Working…" : payout ? `Pay ${fmtUsd(spend)} · get ${fmtUsd(payout)} if right` : "Getting a quote…"}
              </Button>
            )}
            <p className="text-xs leading-relaxed text-faint">
              Sell back any time before the date at the market price. After it settles from Pyth, winners claim $1 per contract here.{" "}
              <Link href="/fear30" className="underline decoration-graphite underline-offset-2 hover:text-bone">How the ladder works</Link>
            </p>
          </div>
        </Card>
      </div>
      )}

      <Card className="mt-4" title="Your cover" right={<span className="text-[11px] text-faint">{connected ? `${positions.length} open` : ""}</span>}>
        {!connected ? (
          <p className="p-5 text-sm text-muted">Connect a wallet to see your cover.</p>
        ) : positions.length === 0 ? (
          <p className="p-5 text-sm text-muted">No cover yet. Pick a price above.</p>
        ) : (
          <ul className="divide-y divide-graphite">
            {positions.map(({ p, mk, s, raw }) => {
              const resolved = p.strike.resolved || !!p.strike.pool?.resolved;
              const won = resolved && p.strike.pool?.winningSide === (s === "yes" ? 1 : 2);
              const chance = p.strike.probBelow === null ? null : s === "yes" ? p.strike.probBelow : 1 - p.strike.probBelow;
              const expired = p.ladder.expiryTs <= now;
              return (
                <li key={`${p.strike.market}-${s}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{label(p, s)}</span>
                    <span className="num block text-xs text-faint">
                      {tokens(raw).toLocaleString(undefined, { maximumFractionDigits: 2 })} contracts · pays {fmtUsd(tokens(raw))} if right
                    </span>
                  </span>
                  {resolved ? (
                    won ? (
                      <Button className="px-3 py-2" disabled={busy} onClick={() => claim(p, mk, raw, s)}>Claim {fmtUsd(tokens(raw))}</Button>
                    ) : (
                      <span className="text-sm text-faint">Settled · didn&apos;t pay</span>
                    )
                  ) : expired ? (
                    <span className="text-sm text-faint">Waiting for Pyth settlement</span>
                  ) : (
                    <>
                      <span className="num text-sm text-muted">worth ≈ {chance === null ? "—" : fmtUsd(tokens(raw) * chance)}</span>
                      <Button tone="ghost" className="px-3 py-2" disabled={busy} onClick={() => sell(p, mk, s, raw)}>Sell</Button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
