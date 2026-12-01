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
  refresh: () => Promise<void>;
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
  const newest = useRef<string | undefined>(undefined);
  const histBusy = useRef(false);
  const feeBps = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const s = await fetchSnapshot(connection);
      setSnap(s);
      setError(null);
      if (s.perp) feeBps.current = s.perp.takerFeeBps;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [connection]);

  const loadHistory = useCallback(async () => {
    if (histBusy.current || !feeBps.current) return;
    histBusy.current = true;
    try {
      const first = newest.current === undefined;
      const h = await fetchHistory(connection, feeBps.current, newest.current, first ? 300 : 100);
      newest.current = h.newest;
      if (h.points.length) setHistory((prev) => mergePoints(prev, h.points));
      if (h.fills.length) setFills((prev) => [...h.fills, ...prev].slice(0, 80));
    } catch {
      // History is decoration; the snapshot is what matters.
    } finally {
      histBusy.current = false;
    }
  }, [connection]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (!alive) return;
      await refresh();
      await loadHistory();
    };
    tick();
    const id = setInterval(tick, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [refresh, loadHistory]);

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
    const id = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [connection, publicKey, snap?.now]);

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

function mergePoints(prev: IndexPoint[], next: IndexPoint[]) {
  const byTime = new Map<number, IndexPoint>();
  for (const p of prev) byTime.set(p.time, p);
  for (const p of next) byTime.set(p.time, p);
  return [...byTime.values()].sort((a, b) => a.time - b.time).slice(-2000);
}

export function useMarket() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useMarket outside MarketProvider");
  return c;
}
