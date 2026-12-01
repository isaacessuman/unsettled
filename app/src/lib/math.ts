// Client mirror of the on-chain risk engine (programs/unsettled/src/perp.rs) and
// index math (fear.rs). Everything in micro-USDC and basis points of FEAR30.
import { BPS, FUNDING_SCALE, LOT_MICRO_PER_BP, MARK_BAND_BPS } from "./config";
import type { PerpState, TraderState } from "./chain";

export const notional = (qty: number, bps: number) => qty * bps * LOT_MICRO_PER_BP;

export function markBps(p: PerpState, indexBps: number) {
  const bid = p.bids.length ? Math.max(...p.bids.map((o) => o.priceBps)) : undefined;
  const ask = p.asks.length ? Math.min(...p.asks.map((o) => o.priceBps)) : undefined;
  const raw = bid !== undefined && ask !== undefined ? Math.floor((bid + ask) / 2) : p.lastTradeBps > 0 ? p.lastTradeBps : indexBps;
  const band = Math.floor((indexBps * MARK_BAND_BPS) / BPS);
  return Math.min(Math.max(raw, indexBps - band), indexBps + band);
}

/** Funding per contract per day in micro-USDC; positive = longs pay. */
export function fundingPerDay(p: PerpState, indexBps: number) {
  return (markBps(p, indexBps) - indexBps) * LOT_MICRO_PER_BP;
}

/** Funding as % of notional per day; positive = longs pay. */
export function fundingRatePct(p: PerpState, indexBps: number) {
  return indexBps > 0 ? ((markBps(p, indexBps) - indexBps) / indexBps) * 100 : 0;
}

export function pendingFunding(p: PerpState, t: TraderState) {
  const owed = t.position * (p.cumFunding - t.fundingSnapshot);
  return owed > 0 ? Math.ceil(owed / FUNDING_SCALE) : -Math.floor(-owed / FUNDING_SCALE);
}

export function equity(p: PerpState, t: TraderState, indexBps: number) {
  return t.collateral + t.quote + notional(t.position, indexBps) - pendingFunding(p, t);
}

function openOrderLoss(p: PerpState, slot: number, indexBps: number) {
  let loss = 0;
  for (const o of p.bids) if (o.trader === slot && o.priceBps > indexBps) loss += notional(o.qty, o.priceBps - indexBps);
  for (const o of p.asks) if (o.trader === slot && o.priceBps < indexBps) loss += notional(o.qty, indexBps - o.priceBps);
  return loss;
}

export function initialMargin(p: PerpState, t: TraderState, slot: number, indexBps: number) {
  const worst = Math.max(Math.abs(t.position + t.openBids), Math.abs(t.position - t.openAsks));
  return Math.ceil((notional(worst, indexBps) * p.imBps) / BPS) + openOrderLoss(p, slot, indexBps);
}

export function maintenanceMargin(p: PerpState, t: TraderState, indexBps: number) {
  return Math.ceil((notional(Math.abs(t.position), indexBps) * p.mmBps) / BPS);
}

export function freeCollateral(p: PerpState, t: TraderState, slot: number, indexBps: number) {
  return Math.min(equity(p, t, indexBps), t.collateral) - initialMargin(p, t, slot, indexBps);
}

/** FEAR30 level (bps) at which equity == maintenance margin, or null if none in range. */
export function liquidationBps(p: PerpState, t: TraderState) {
  if (t.position === 0) return null;
  const base = t.collateral + t.quote - pendingFunding(p, t);
  const m = p.mmBps / BPS;
  // base + pos·x·LOT = |pos|·x·LOT·m
  const denom = LOT_MICRO_PER_BP * (Math.abs(t.position) * m - t.position);
  if (denom === 0) return null;
  const x = base / denom;
  return x > 0 && Number.isFinite(x) ? Math.round(x) : null;
}

export function entryBps(t: TraderState) {
  if (t.position === 0) return 0;
  return -t.quote / (t.position * LOT_MICRO_PER_BP);
}

/** Largest qty the free collateral can open on one side at `priceBps`. */
export function maxOpenQty(p: PerpState, t: TraderState | null, slot: number, indexBps: number, collateralIfNew = 0) {
  const free = t ? freeCollateral(p, t, slot, indexBps) : collateralIfNew;
  const perContract = (notional(1, indexBps) * p.imBps) / BPS;
  return Math.max(0, Math.floor(free / perContract));
}

// ------------------------------------------------------------- index -------

export const YEAR_SECS = 365 * 86_400;
const Q48 = 2 ** 48;

export function pdf(x: number) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}
export function cdf(z: number) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + Math.sign(z) * erf);
}

export function impliedVol(d: number, strike: number, spot: number, tau: number) {
  if (!(strike > 0 && spot > 0 && tau > 0 && Number.isFinite(d))) return null;
  const k = Math.log(strike / spot);
  if (k >= 0) return null;
  const v = d + Math.sqrt(d * d - 2 * k);
  const s = v / Math.sqrt(tau);
  return Number.isFinite(s) && s > 0 ? s : null;
}

export type PoolState = { endTs: number; lastAccrualTs: number; lZero: bigint; reserveYes: bigint; reserveNo: bigint; resolved: boolean; winningSide: number };

export function poolD(p: PoolState) {
  const rem = p.endTs - p.lastAccrualTs;
  if (p.lZero === 0n || rem <= 0) return null;
  const lEff = Number(p.lZero) * Math.sqrt(rem);
  return (Number(p.reserveNo) - Number(p.reserveYes)) / lEff;
}
export function poolValueMicro(p: PoolState, now: number) {
  const d = poolD(p);
  if (d === null) return 0;
  return (Number(p.lZero) / Q48) * Math.sqrt(Math.max(0, p.endTs - now)) * pdf(d);
}

// ------------------------------------------------------------- hedge -------

export const HEDGE_TAU = 30 / 365;

/** 1 / (1 − √(pa/pb)) for a range [S(1−r), S(1+r)]; 1 for full range. */
export function concentration(rangePct: number | null) {
  if (rangePct === null) return 1;
  const r = rangePct / 100;
  return 1 / (1 - Math.sqrt((1 - r) / (1 + r)));
}

export type HedgePlan = {
  contracts: number;
  sigma: number;
  /** Expected LP loss to volatility over 30 days at today's FEAR30 (USD). */
  expectedLoss: number;
  /** Extra LP loss per +1 vol point (USD). */
  lossPerPoint: number;
  notionalUsd: number;
  marginUsd: number;
};

/**
 * A constant-product LP loses ≈ V·σ²·τ/8 to volatility (LVR), scaled by the
 * range's concentration. Its sensitivity to σ is V·σ·τ/4·c per unit of σ, i.e.
 * V·σ·τ/4·c·0.01 per vol point. One contract pays $0.01 per vol point, so the
 * offsetting size is V·σ·τ/4·c contracts.
 */
export function hedgePlan(lpUsd: number, rangePct: number | null, indexBps: number, imBps: number): HedgePlan {
  const sigma = indexBps / BPS;
  const c = concentration(rangePct);
  const lossPerPoint = (lpUsd * sigma * HEDGE_TAU * c) / 4 / 100;
  const contracts = Math.max(0, Math.round(lossPerPoint / 0.01));
  const notionalUsd = notional(contracts, indexBps) / 1e6;
  return {
    contracts,
    sigma,
    expectedLoss: (lpUsd * sigma * sigma * HEDGE_TAU * c) / 8,
    lossPerPoint,
    notionalUsd,
    marginUsd: (notionalUsd * imBps) / BPS,
  };
}

/** LP and hedge P&L (USD) if 30-day vol turns out to be `sigma2` instead of today's. */
export function hedgeScenario(lpUsd: number, rangePct: number | null, plan: HedgePlan, sigma2: number) {
  const c = concentration(rangePct);
  const lpExtra = -((lpUsd * HEDGE_TAU * c) / 8) * (sigma2 * sigma2 - plan.sigma * plan.sigma);
  const hedge = plan.contracts * (sigma2 - plan.sigma) * BPS * (LOT_MICRO_PER_BP / 1e6);
  return { lp: lpExtra, hedge, net: lpExtra + hedge };
}

// ------------------------------------------------------------ format -------

export const fmtVol = (bps: number, dp = 2) => (bps / 100).toFixed(dp);
export const fmtUsd = (usd: number, dp = 2) =>
  (usd < 0 ? "−$" : "$") + Math.abs(usd).toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const fmtMicro = (micro: number, dp = 2) => fmtUsd(micro / 1e6, dp);
export const fmtSigned = (usd: number, dp = 2) => (usd > 0 ? "+" : "") + fmtUsd(usd, dp);
export const shortKey = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

/** Mirror of perp::oi_cap: open interest allowed by ladder depth, capped by the hard limit. */
export function oiCap(p: PerpState, depthMicro: number, indexBps: number) {
  if (indexBps <= 0) return 0;
  const byDepth = Math.floor((depthMicro * p.oiDepthBps) / BPS / (indexBps * LOT_MICRO_PER_BP));
  return Math.min(Math.max(byDepth, 0), p.maxOpenInterest);
}

/** New long contracts that still fit under the open-interest cap. */
export function oiRoom(p: PerpState, idx: { depthMicro: number; emaBps: number }) {
  return Math.max(0, oiCap(p, idx.depthMicro, idx.emaBps) - p.openInterest);
}
