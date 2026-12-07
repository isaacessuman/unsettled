"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { fetchHistory, fetchSnapshot, type Fill, type IndexPoint, type Snapshot } from "./chain";
import { USDC_MINT } from "./config";

type MarketCtx = {
  snap: Snapshot | null;
  history: IndexPoint[];
  fills: Fill[];
  error: string | null;
  /** Fetches a fresh snapshot; resolves to the newest applied one (null on error). */
  refresh: () => Promise<Snapshot | null>;
  /** Connected wallet's trader slot, or -1. */
  slot: number;
  usdc: number | null; // micro
  sol: number | null; // lamports
};

const Ctx = createContext<MarketCtx | null>(null);

export function MarketProvider({ children }: { children: ReactNode }) {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [history, setHistory] = useState<IndexPoint[]>([]);
  const [fills, setFills] = useState<Fill[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [usdc, setUsdc] = useState<number | null>(null);
  const [sol, setSol] = useState<number | null>(null);
  const [balanceNonce, setBalanceNonce] = useState(0);
  const newest = useRef<string | undefined>(undefined);
  const histBusy = useRef(false);
  const oldest = useRef<string | undefined>(undefined);
  const pointCount = useRef(0);
  useEffect(() => {
    pointCount.current = history.length;
  }, [history]);
  const feeBps = useRef(0);
  // Fetch sequence numbers: a slow poll that started before the latest applied
  // snapshot (e.g. a post-trade refresh) must not overwrite it.
  const started = useRef(0);
  const applied = useRef(0);
  const latest = useRef<Snapshot | null>(null);

  const refreshSnap = useCallback(async (): Promise<Snapshot | null> => {
    const seq = ++started.current;
    try {
      const s = await fetchSnapshot(connection);
      if (seq < applied.current) return latest.current;
      applied.current = seq;
      latest.current = s;
      setSnap(s);
      setError(null);
      if (s.perp) feeBps.current = s.perp.takerFeeBps;
      return s;
    } catch (e) {
      if (seq >= applied.current) setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [connection]);

  const loadHistory = useCallback(async () => {
    if (histBusy.current || !feeBps.current) return;
    histBusy.current = true;
    try {
      const first = newest.current === undefined;
      // Everything since the last poll, page by page, so a long pause (a hidden tab, a slow RPC)
      // leaves no hole in the chart. The first load takes one page; backfill fetches the rest.
      const stop = newest.current;
      let before: string | undefined;
      for (let page = 0; page < 20; page++) {
        const h = await fetchHistory(connection, feeBps.current, stop, 500, before);
        if (page === 0) newest.current = h.newest;
        if (h.points.length) setHistory((prev) => mergePoints(prev, h.points));
        if (h.fills.length) setFills((prev) => mergeFills(prev, h.fills));
        if (first) {
          oldest.current = h.full ? h.oldest : undefined;
          break;
        }
        if (!h.full || !h.oldest) break;
        before = h.oldest;
      }
      // Then walk back through older pages until the start of the index (or the cap), so every
      // candle interval has its full history.
      for (let page = 0; !first && oldest.current && page < 3 && pointCount.current < MAX_POINTS; page++) {
        const o = await fetchHistory(connection, feeBps.current, undefined, 500, oldest.current);
        oldest.current = o.full ? o.oldest : undefined;
        if (o.points.length) setHistory((prev) => mergePoints(prev, o.points));
        if (o.fills.length) setFills((prev) => mergeFills(prev, o.fills));
      }
    } catch {
      // History is decoration; the snapshot is what matters.
    } finally {
      histBusy.current = false;
    }
  }, [connection]);

  /** After the user acts: new snapshot and wallet balances right away. */
  const refresh = useCallback(async () => {
    setBalanceNonce((n) => n + 1);
    return refreshSnap();
  }, [refreshSnap]);

  useEffect(() => {
    let alive = true;
    let n = 0;
    const tick = async () => {
      // Background tabs don't poll; they catch up when shown again.
      if (!alive || document.hidden) return;
      await refreshSnap();
      if (n++ % 2 === 0) await loadHistory();
    };
    tick();
    const id = setInterval(tick, 3000);
    const onShow = () => !document.hidden && tick();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [refreshSnap, loadHistory]);

  // Wallet balances.
  useEffect(() => {
    if (!publicKey) return;
    let alive = true;
    const ata = getAssociatedTokenAddressSync(USDC_MINT, publicKey);
    const load = async () => {
      const [bal, tok] = await Promise.all([
        connection.getBalance(publicKey).catch(() => null),
        connection.getTokenAccountBalance(ata).catch(() => null),
      ]);
      if (!alive) return;
      setSol(bal);
      setUsdc(tok ? Number(tok.value.amount) : 0);
    };
    load();
    const id = setInterval(() => !document.hidden && load(), 6000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [connection, publicKey, balanceNonce]);

  const slot = useMemo(() => {
    if (!publicKey || !snap?.perp) return -1;
    const me = publicKey.toBase58();
    return snap.perp.traders.findIndex((t) => t.owner === me);
  }, [publicKey, snap]);

  const value = useMemo(
    () => ({ snap, history, fills, error, refresh, slot, usdc: publicKey ? usdc : null, sol: publicKey ? sol : null }),
    [snap, history, fills, error, refresh, slot, usdc, sol, publicKey],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** About 3 days of keeper updates at one every 12 s. */
const MAX_POINTS = 20_000;

function mergePoints(prev: IndexPoint[], next: IndexPoint[]) {
  const byTime = new Map<number, IndexPoint>();
  for (const p of prev) byTime.set(p.time, p);
  for (const p of next) byTime.set(p.time, p);
  return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-MAX_POINTS);
}

function mergeFills(prev: Fill[], next: Fill[]) {
  const seen = new Set(prev.map((f) => `${f.sig}-${f.trader}-${f.qty}-${f.priceBps}`));
  const add = next.filter((f) => !seen.has(`${f.sig}-${f.trader}-${f.qty}-${f.priceBps}`));
  return [...prev, ...add].sort((a, b) => b.time - a.time).slice(0, 3000);
}

export function useMarket() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useMarket outside MarketProvider");
  return c;
}
