// Read-only chain access: decode Unsettled, pm-AMM and Pyth accounts and build
// FEAR30 history + the trade tape from transaction logs.
import { BorshCoder, type Idl } from "@anchor-lang/core";
import { Connection, PublicKey, type ConfirmedSignatureInfo } from "@solana/web3.js";
import idl from "./idl/unsettled.json";
import { CONFIG_PDA, INDEX_PDA, INDEX_STALE_SECS, PERP_PDA, PROGRAM_ID, PYTH_SOL_USD, ladderPda } from "./config";
import { impliedVol, poolD, poolValueMicro, YEAR_SECS, type PoolState } from "./math";

export const coder = new BorshCoder(idl as Idl);

/* eslint-disable @typescript-eslint/no-explicit-any */
const n = (x: any) => (typeof x === "number" ? x : Number(x.toString()));

export type IndexState = {
  fear30Bps: number;
  emaBps: number;
  spotMicro: number;
  updatedTs: number;
  ladderIds: number[];
  ladderVolBps: number[];
  laddersUsed: number;
  strikesUsed: number;
  updateCount: number;
  depthMicro: number;
};

export type TraderState = {
  owner: string;
  collateral: number;
  position: number;
  quote: number;
  fundingSnapshot: number;
  openBids: number;
  openAsks: number;
  /** Take-profit / stop-loss on the smoothed FEAR30 (bps), 0 = off. */
  tpBps: number;
  slBps: number;
  /** Registration or last fill (unix s); a flat seat idle 7 days can be freed by anyone. */
  lastActiveTs: number;
};

/** A queued risk-parameter change (timelocked a day; anyone applies it after effectiveTs). */
export type PendingRisk = {
  effectiveTs: number;
  imBps: number;
  mmBps: number;
  takerFeeBps: number;
  liqFeeBps: number;
  oiDepthBps: number;
  maxPosition: number;
  maxOpenInterest: number;
};

export type OrderState = { id: number; qty: number; priceBps: number; trader: number };

export type PerpState = {
  admin: string;
  vault: string;
  cumFunding: number;
  lastFundingTs: number;
  openInterest: number;
  insurance: number;
  protocolFees: number;
  badDebt: number;
  maxPosition: number;
  maxOpenInterest: number;
  lastTradeBps: number;
  imBps: number;
  mmBps: number;
  takerFeeBps: number;
  liqFeeBps: number;
  oiDepthBps: number;
  traderCount: number;
  pendingRisk: PendingRisk | null;
  traders: TraderState[]; // all 48 slots, empty ones have owner = default
  bids: OrderState[];
  asks: OrderState[];
};

export type StrikeRow = {
  index: number;
  strikeMicro: number;
  market: string;
  pool: PoolState | null;
  probBelow: number | null;
  sigma: number | null;
  valueMicro: number;
  created: boolean;
  resolved: boolean;
};

export type LadderState = {
  id: number;
  address: string;
  expiryTs: number;
  strikes: StrikeRow[];
  settled: boolean;
  settlePriceMicro: number;
};

function decodeIndex(data: Buffer): IndexState {
  const x: any = coder.accounts.decode("FearIndex", data);
  return {
    fear30Bps: n(x.fear30_bps),
    emaBps: n(x.fear30_ema_bps),
    spotMicro: n(x.spot_micro),
    updatedTs: n(x.updated_ts),
    ladderIds: x.ladder_ids.map(n),
    ladderVolBps: x.ladder_vol_bps.map(n),
    laddersUsed: n(x.ladders_used),
    strikesUsed: n(x.strikes_used),
    updateCount: n(x.update_count),
    depthMicro: n(x.depth_micro),
  };
}

function decodePerp(data: Buffer): PerpState {
  const x: any = coder.accounts.decode("Perp", data);
  const orders = (os: any[]) =>
    os.filter((o) => n(o.id) !== 0).map((o) => ({ id: n(o.id), qty: n(o.qty), priceBps: n(o.price_bps), trader: n(o.trader) }));
  return {
    admin: x.admin.toBase58(),
    vault: x.vault.toBase58(),
    cumFunding: n(x.cum_funding),
    lastFundingTs: n(x.last_funding_ts),
    openInterest: n(x.open_interest),
    insurance: n(x.insurance),
    protocolFees: n(x.protocol_fees),
    badDebt: n(x.bad_debt),
    maxPosition: n(x.max_position),
    maxOpenInterest: n(x.max_open_interest),
    lastTradeBps: n(x.last_trade_bps),
    imBps: n(x.im_bps),
    mmBps: n(x.mm_bps),
    takerFeeBps: n(x.taker_fee_bps),
    liqFeeBps: n(x.liq_fee_bps),
    oiDepthBps: n(x.oi_depth_bps),
    traderCount: n(x.trader_count),
    pendingRisk:
      n(x.pending_risk.active) === 1
        ? {
            effectiveTs: n(x.pending_risk.effective_ts),
            imBps: n(x.pending_risk.im_bps),
            mmBps: n(x.pending_risk.mm_bps),
            takerFeeBps: n(x.pending_risk.taker_fee_bps),
            liqFeeBps: n(x.pending_risk.liq_fee_bps),
            oiDepthBps: n(x.pending_risk.oi_depth_bps),
            maxPosition: n(x.pending_risk.max_position),
            maxOpenInterest: n(x.pending_risk.max_open_interest),
          }
        : null,
    traders: x.traders.map((t: any) => ({
      owner: t.owner.toBase58(),
      collateral: n(t.collateral),
      position: n(t.position),
      quote: n(t.quote),
      fundingSnapshot: n(t.funding_snapshot),
      openBids: n(t.open_bids),
      openAsks: n(t.open_asks),
      tpBps: n(t.tp_bps),
      slBps: n(t.sl_bps),
      lastActiveTs: n(t.last_active_ts),
    })),
    bids: orders(x.bids).sort((a, b) => b.priceBps - a.priceBps || a.id - b.id),
    asks: orders(x.asks).sort((a, b) => a.priceBps - b.priceBps || a.id - b.id),
  };
}

// pm-AMM Market account offsets (see docs/DESIGN.md)
function parsePool(data: Buffer): PoolState | null {
  if (data.length < 379) return null;
  const u128 = (o: number) => data.readBigUInt64LE(o) + (data.readBigUInt64LE(o + 8) << 64n);
  return {
    endTs: Number(data.readBigInt64LE(184)),
    lZero: u128(192),
    reserveYes: u128(208),
    reserveNo: u128(224),
    lastAccrualTs: Number(data.readBigInt64LE(240)),
    resolved: data[312] !== 0,
    winningSide: data[313],
  };
}

function parsePyth(data: Buffer) {
  const expo = data.readInt32LE(89);
  return {
    priceMicro: Number(data.readBigInt64LE(73)) * 10 ** (expo + 6),
    publishTime: Number(data.readBigInt64LE(93)),
  };
}

export type Snapshot = {
  now: number;
  index: IndexState | null;
  perp: PerpState | null;
  ladders: LadderState[];
  spotMicro: number | null;
  stale: boolean;
  /** Publish time of the Pyth SOL/USD update account (unix s). */
  pythPublishTs: number;
};

export async function fetchSnapshot(conn: Connection): Promise<Snapshot> {
  // One batched read for the four core accounts (RPC budgets matter on mainnet).
  const [[cfgInfo, idxInfo, perpInfo, pyth], slot] = await Promise.all([
    conn.getMultipleAccountsInfo([CONFIG_PDA, INDEX_PDA, PERP_PDA, PYTH_SOL_USD]),
    conn.getSlot(),
  ]);
  const now = (await conn.getBlockTime(slot).catch(() => null)) ?? Math.floor(Date.now() / 1000);
  const index = idxInfo ? decodeIndex(idxInfo.data) : null;
  const perp = perpInfo ? decodePerp(perpInfo.data) : null;
  const pythParsed = pyth ? parsePyth(pyth.data) : null;
  const spotMicro = pythParsed?.priceMicro ?? index?.spotMicro ?? null;
  const pythPublishTs = pythParsed?.publishTime ?? 0;

  let ladders: LadderState[] = [];
  if (cfgInfo) {
    const cfg: any = coder.accounts.decode("Config", cfgInfo.data);
    const count = n(cfg.ladder_count);
    const addrs = Array.from({ length: count }, (_, i) => ladderPda(i));
    const infos = addrs.length ? await conn.getMultipleAccountsInfo(addrs) : [];
    const raw = infos.map((info, i) => {
      if (!info) return null;
      const l: any = coder.accounts.decode("Ladder", info.data);
      return { id: i, address: addrs[i].toBase58(), l };
    });
    const live = raw.filter(Boolean) as { id: number; address: string; l: any }[];
    const marketKeys: PublicKey[] = [];
    for (const { l } of live) for (let i = 0; i < l.strike_count; i++) marketKeys.push(l.markets[i]);
    const pools = marketKeys.length ? await conn.getMultipleAccountsInfo(marketKeys) : [];
    let k = 0;
    ladders = live.map(({ id, address, l }) => {
      const expiryTs = n(l.expiry_ts);
      const tau = (expiryTs - now) / YEAR_SECS;
      const strikes: StrikeRow[] = [];
      for (let i = 0; i < l.strike_count; i++) {
        const info = pools[k++];
        const created = (l.created_mask & (1 << i)) !== 0;
        const pool = created && info ? parsePool(info.data) : null;
        const d = pool ? poolD(pool) : null;
        const strikeMicro = n(l.strikes[i]);
        strikes.push({
          index: i,
          strikeMicro,
          market: l.markets[i].toBase58(),
          pool,
          probBelow: d === null ? null : cdfSafe(d),
          sigma: d === null || !spotMicro ? null : impliedVol(d, strikeMicro, spotMicro, tau),
          valueMicro: pool ? poolValueMicro(pool, now) : 0,
          created,
          resolved: (l.resolved_mask & (1 << i)) !== 0,
        });
      }
      return { id, address, expiryTs, strikes, settled: l.settled, settlePriceMicro: n(l.settle_price) };
    });
  }

  const stale = !index || index.updateCount === 0 || now - index.updatedTs > INDEX_STALE_SECS;
  return { now, index, perp, ladders, spotMicro, stale, pythPublishTs };
}

function cdfSafe(d: number) {
  const x = Math.abs(d) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + Math.sign(d) * erf);
}

// ----------------------------------------------------------- history -------

export type IndexPoint = { time: number; fear30: number; ema: number; spot: number };
export type Fill = { sig: string; time: number; side: "buy" | "sell"; qty: number; priceBps: number; trader: number };

const FEAR_LOG = /FEAR30 (\d+) bps \(ema (\d+)\), spot (\d+)/;
const FILL_LOG = /filled (\d+) rested (\d+) order (\d+) fee (\d+)/;

type Tx = Awaited<ReturnType<Connection["getTransaction"]>>;

export type OrderResult = { filled: number; rested: number; orderId: number; feeMicro: number; priceBps: number | null; side: "buy" | "sell" };

/** FEAR30 points and place_order results from one transaction's logs. */
export function parseTx(tx: Tx, sig: string, takerFeeBps: number, fallbackTime = 0) {
  const points: IndexPoint[] = [];
  const fills: Fill[] = [];
  const orders: OrderResult[] = [];
  if (!tx?.meta?.logMessages) return { points, fills, orders };
  const time = tx.blockTime ?? fallbackTime;
  const logs = tx.meta.logMessages;
  for (const line of logs) {
    const m = FEAR_LOG.exec(line);
    if (m) points.push({ time, fear30: +m[1], ema: +m[2], spot: +m[3] });
  }
  // Pair each place_order instruction with its "filled" log line, in order.
  const msg = tx.transaction.message;
  const keys = msg.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses });
  const placeIxs = msg.compiledInstructions
    .filter((ix) => keys.get(ix.programIdIndex)?.equals(PROGRAM_ID))
    .map((ix) => {
      try {
        return coder.instruction.decode(Buffer.from(ix.data));
      } catch {
        return null;
      }
    })
    .filter((d): d is NonNullable<typeof d> => d?.name === "place_order");
  const fillLines = logs.map((l) => FILL_LOG.exec(l)).filter(Boolean) as RegExpExecArray[];
  fillLines.forEach((f, i) => {
    const filled = +f[1];
    const fee = +f[4];
    const ix: any = placeIxs[i]?.data;
    if (!ix) return;
    const side = "bid" in ix.side || "Bid" in ix.side ? "buy" : "sell";
    // fee = ceil(notional · fee_bps / 10_000); notional = qty · price · 100
    const priceBps = filled && takerFeeBps ? Math.round((fee * 10_000) / takerFeeBps / (filled * 100)) : null;
    orders.push({ filled, rested: +f[2], orderId: +f[3], feeMicro: fee, priceBps, side });
    if (filled && priceBps) fills.push({ sig, time, side, qty: filled, priceBps, trader: n(ix.slot) });
  });
  return { points, fills, orders };
}

/**
 * Every update_index and every trade touches the index account, so one
 * signature scan gives both the FEAR30 series and the tape. Transactions are
 * fetched in JSON-RPC batches; RPCs that refuse batches fall back to one by one.
 */
export async function fetchHistory(conn: Connection, takerFeeBps: number, until?: string, limit = 200, before?: string) {
  const sigs: ConfirmedSignatureInfo[] = await conn.getSignaturesForAddress(INDEX_PDA, { limit, until, before });
  const ok = sigs.filter((s) => !s.err);
  const points: IndexPoint[] = [];
  const fills: Fill[] = [];
  const opts = { maxSupportedTransactionVersion: 0, commitment: "confirmed" as const };
  for (let i = 0; i < ok.length; i += 50) {
    const chunk = ok.slice(i, i + 50);
    let txs: Tx[];
    try {
      txs = await conn.getTransactions(chunk.map((c) => c.signature), opts);
    } catch {
      txs = await Promise.all(chunk.map((c) => conn.getTransaction(c.signature, opts).catch(() => null)));
    }
    txs.forEach((tx, j) => {
      const r = parseTx(tx, chunk[j].signature, takerFeeBps, chunk[j].blockTime ?? 0);
      points.push(...r.points);
      fills.push(...r.fills);
    });
  }
  points.sort((a, b) => a.time - b.time);
  fills.sort((a, b) => b.time - a.time);
  return { points, fills, newest: ok[0]?.signature ?? until, oldest: sigs.at(-1)?.signature, full: sigs.length === limit };
}
