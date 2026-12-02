//! FEAR30: SOL 30-day implied volatility read from pm-AMM ladder markets.
//!
//! A ladder market asks "SOL below $K at T?". Under a lognormal model with
//! zero drift, its fair YES price is
//!
//! ```text
//! P = Φ(d),   d = (ln(K/S) + v²/2) / v,   v = σ·√τ
//! ```
//!
//! pm-AMM prices YES as P = Φ((y − x) / L_eff), with x/y the YES/NO reserves
//! and L_eff = L₀·√(T − t). So the pool state *is* d, exactly:
//!
//! ```text
//! d = (reserve_no − reserve_yes) / (L₀ · √(end_ts − last_accrual_ts))
//! ```
//!
//! Solving the quadratic v²/2 − d·v + ln(K/S) = 0 for v and dividing by √τ
//! gives σ. For K < S (ln(K/S) < 0) there is exactly one positive root,
//! v = d + √(d² − 2 ln(K/S)), which is why ladders use strikes below spot.
//!
//! Strikes in one ladder are averaged in variance; two ladders are combined
//! by linear interpolation in total variance w = σ²τ to τ = 30 days.
//!
//! Floating point here is Solana's deterministic soft-float: every validator
//! computes the same bits.
use crate::constants::{MAX_LADDER_STRIKE_RATIO, MIN_LADDER_STRIKE_RATIO, MIN_POOL_VALUE_MICRO, MIN_SECS_TO_EXPIRY};

pub const YEAR_SECS: f64 = 365.0 * 86_400.0;
pub const TAU_30D: f64 = 30.0 * 86_400.0 / YEAR_SECS;
/// pm-AMM stores reserves and L₀ as I80F48 fixed point.
const Q48: f64 = 281_474_976_710_656.0;

/// Raw pm-AMM market fields needed for the index.
#[derive(Clone, Copy, Debug)]
pub struct PoolState {
    pub end_ts: i64,
    pub last_accrual_ts: i64,
    pub l_zero: u128,
    pub reserve_yes: u128,
    pub reserve_no: u128,
    pub resolved: bool,
}

/// Byte offsets in pm-AMM's `Market` account (Borsh, from the IDL).
pub mod market_layout {
    pub const DISCRIMINATOR: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
    pub const END_TS: usize = 184;
    pub const L_ZERO: usize = 192;
    pub const RESERVE_YES: usize = 208;
    pub const RESERVE_NO: usize = 224;
    pub const LAST_ACCRUAL_TS: usize = 240;
    pub const RESOLVED: usize = 312;
    pub const MIN_LEN: usize = 314;
}

impl PoolState {
    pub fn parse(data: &[u8]) -> Option<Self> {
        use market_layout::*;
        if data.len() < MIN_LEN || data[..8] != DISCRIMINATOR {
            return None;
        }
        let i64_at = |o: usize| i64::from_le_bytes(data[o..o + 8].try_into().unwrap());
        let u128_at = |o: usize| u128::from_le_bytes(data[o..o + 16].try_into().unwrap());
        Some(Self {
            end_ts: i64_at(END_TS),
            last_accrual_ts: i64_at(LAST_ACCRUAL_TS),
            l_zero: u128_at(L_ZERO),
            reserve_yes: u128_at(RESERVE_YES),
            reserve_no: u128_at(RESERVE_NO),
            resolved: data[RESOLVED] != 0,
        })
    }

    /// d = (y − x) / L_eff at the last accrual. None if the pool is empty or expired.
    pub fn d(&self) -> Option<f64> {
        let rem = self.end_ts - self.last_accrual_ts;
        if self.l_zero == 0 || rem <= 0 {
            return None;
        }
        let l_eff = self.l_zero as f64 * (rem as f64).sqrt();
        Some((self.reserve_no as f64 - self.reserve_yes as f64) / l_eff)
    }

    /// Pool value in micro-USDC: V = L_eff·φ(d), with L_eff taken now.
    pub fn value_micro(&self, now: i64) -> f64 {
        let rem = (self.end_ts - now).max(0) as f64;
        match self.d() {
            Some(d) => self.l_zero as f64 / Q48 * rem.sqrt() * pdf(d),
            None => 0.0,
        }
    }
}

pub fn pdf(z: f64) -> f64 {
    (-0.5 * z * z).exp() * 0.398_942_280_401_432_7
}

/// Standard normal CDF (Abramowitz–Stegun 7.1.26, |error| < 1.5e-7).
pub fn cdf(z: f64) -> f64 {
    if z < -8.0 {
        return 0.0;
    }
    if z > 8.0 {
        return 1.0;
    }
    let x = z.abs() / core::f64::consts::SQRT_2;
    let t = 1.0 / (1.0 + 0.327_591_1 * x);
    let poly = ((((1.061_405_429 * t - 1.453_152_027) * t + 1.421_413_741) * t - 0.284_496_736) * t + 0.254_829_592) * t;
    let erf = 1.0 - poly * (-x * x).exp();
    0.5 * (1.0 + z.signum() * erf)
}

/// Annualised implied vol from one ladder market, or None if unusable.
/// `strike` and `spot` share units; `tau` is years to expiry.
pub fn implied_vol(d: f64, strike: f64, spot: f64, tau: f64) -> Option<f64> {
    if !(strike > 0.0 && spot > 0.0 && tau > 0.0 && d.is_finite()) {
        return None;
    }
    let k = (strike / spot).ln();
    if k >= 0.0 {
        return None; // only strikes below spot have a unique root
    }
    let v = d + (d * d - 2.0 * k).sqrt();
    let sigma = v / tau.sqrt();
    (sigma.is_finite() && sigma > 0.0).then_some(sigma)
}

/// Inverse of `implied_vol`: the d a fairly priced market would have. Used by tests and clients.
pub fn fair_d(sigma: f64, strike: f64, spot: f64, tau: f64) -> f64 {
    let v = sigma * tau.sqrt();
    ((strike / spot).ln() + 0.5 * v * v) / v
}

/// One ladder's contribution: years to expiry and mean implied variance.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LadderVol {
    pub tau: f64,
    pub variance: f64,
    pub strikes_used: u8,
    /// Sum of usable pool values (micro-USDC): what it costs to lean on this ladder.
    pub depth_micro: f64,
}

pub struct StrikeQuote {
    pub strike_micro: u64,
    pub pool: PoolState,
}

/// Averages implied variance over the usable strikes of one ladder.
/// A strike is usable when its pool is live, holds enough value to be worth
/// manipulating-resistant, and the strike sits 50–98% of spot.
pub fn ladder_vol(quotes: &[StrikeQuote], spot_micro: u64, expiry_ts: i64, now: i64) -> Option<LadderVol> {
    let secs = expiry_ts - now;
    if secs < MIN_SECS_TO_EXPIRY {
        return None;
    }
    let tau = secs as f64 / YEAR_SECS;
    let spot = spot_micro as f64;
    let (mut sum, mut n, mut depth) = (0.0, 0u8, 0.0);
    for q in quotes {
        if q.pool.resolved || q.pool.end_ts != expiry_ts {
            continue;
        }
        let ratio = q.strike_micro as f64 / spot;
        if !(MIN_LADDER_STRIKE_RATIO..=MAX_LADDER_STRIKE_RATIO).contains(&ratio) {
            continue;
        }
        let value = q.pool.value_micro(now);
        if value < MIN_POOL_VALUE_MICRO as f64 {
            continue;
        }
        let Some(d) = q.pool.d() else { continue };
        if let Some(sigma) = implied_vol(d, q.strike_micro as f64, spot, tau) {
            sum += sigma * sigma;
            n += 1;
            depth += value;
        }
    }
    (n > 0).then(|| LadderVol { tau, variance: sum / n as f64, strikes_used: n, depth_micro: depth })
}

/// Combines ladder vols into a 30-day vol by linear interpolation in total
/// variance. Outside the bracket, the nearest ladder's vol is used flat.
pub fn thirty_day_vol(mut ladders: Vec<LadderVol>) -> Option<f64> {
    ladders.sort_by(|a, b| a.tau.partial_cmp(&b.tau).unwrap());
    let first = *ladders.first()?;
    let last = *ladders.last()?;
    if TAU_30D <= first.tau {
        return Some(first.variance.sqrt());
    }
    if TAU_30D >= last.tau {
        return Some(last.variance.sqrt());
    }
    for w in ladders.windows(2) {
        let (a, b) = (w[0], w[1]);
        if a.tau <= TAU_30D && TAU_30D <= b.tau {
            let (wa, wb) = (a.variance * a.tau, b.variance * b.tau);
            let w30 = wa + (wb - wa) * (TAU_30D - a.tau) / (b.tau - a.tau);
            return (w30 > 0.0).then(|| (w30 / TAU_30D).sqrt());
        }
    }
    None
}

/// Time-weighted EMA: weight on the new sample is 1 − 2^(−dt/half_life).
pub fn ema(prev: f64, sample: f64, dt_secs: i64, half_life_secs: i64) -> f64 {
    if dt_secs <= 0 {
        return prev;
    }
    let alpha = 1.0 - (-(dt_secs as f64) / half_life_secs as f64).exp2();
    prev + alpha * (sample - prev)
}

/// One manipulation-resistant EMA step in bps: the sample is clamped to the previous
/// EMA ± `EMA_SAMPLE_BAND_BPS` and the step to `MAX_EMA_STEP_SECS`, so one update moves
/// the EMA by at most ~5% and a second update in the same second by nothing.
/// Moves `prev` toward `sample` by at most MAX_DEPTH_GROWTH_BPS of `prev` per
/// MAX_EMA_STEP_SECS of elapsed time (nothing when no time has passed).
pub fn bounded_depth(prev: u64, sample: u64, dt_secs: i64) -> u64 {
    let dt = dt_secs.clamp(0, crate::constants::MAX_EMA_STEP_SECS) as u128;
    let step = (prev as u128 * crate::constants::MAX_DEPTH_GROWTH_BPS as u128 * dt
        / (10_000 * crate::constants::MAX_EMA_STEP_SECS as u128)) as u64;
    sample.clamp(prev.saturating_sub(step), prev.saturating_add(step))
}

pub fn smoothed_bps(prev_bps: u32, sample_bps: u32, dt_secs: i64) -> u32 {
    use crate::constants::{EMA_SAMPLE_BAND_BPS, FEAR_EMA_HALF_LIFE_SECS, MAX_EMA_STEP_SECS};
    let band = (prev_bps as u64 * EMA_SAMPLE_BAND_BPS as u64 / 10_000) as u32;
    let sample = sample_bps.clamp(prev_bps.saturating_sub(band).max(100), prev_bps.saturating_add(band));
    let v = ema(prev_bps as f64, sample as f64, dt_secs.min(MAX_EMA_STEP_SECS), FEAR_EMA_HALF_LIFE_SECS);
    v.round().clamp(100.0, 100_000.0) as u32
}

#[cfg(test)]
mod tests {
    #[test]
    fn depth_moves_slowly_and_not_within_one_transaction() {
        // Same timestamp: repeated updates can't move it at all.
        assert_eq!(bounded_depth(1_000_000_000, 50_000_000_000, 0), 1_000_000_000);
        assert_eq!(bounded_depth(1_000_000_000, 1, 0), 1_000_000_000);
        // A full step allows ±10%; half a step ±5%.
        assert_eq!(bounded_depth(1_000_000_000, 50_000_000_000, 300), 1_100_000_000);
        assert_eq!(bounded_depth(1_000_000_000, 1, 150), 950_000_000);
        // Long gaps are capped at one step; small honest moves pass through.
        assert_eq!(bounded_depth(1_000_000_000, 5_000_000_000, 86_400), 1_100_000_000);
        assert_eq!(bounded_depth(1_000_000_000, 1_020_000_000, 60), 1_020_000_000);
    }

    #[test]
    fn one_extreme_sample_only_nudges_the_ema() {
        use super::smoothed_bps;
        // A pool pushed to 1000% vol, after a 30-minute quiet spell: at most ~5% move.
        let up = smoothed_bps(8_000, 100_000, 1_800);
        assert!(up > 8_000 && up <= 8_000 * 1055 / 1000, "moved to {up}");
        let down = smoothed_bps(8_000, 100, 1_800);
        assert!(down < 8_000 && down >= 8_000 * 945 / 1000, "moved to {down}");
        // Cranking again in the same second changes nothing.
        assert_eq!(smoothed_bps(up, 100_000, 0), up);
        // Honest moves still pass through over time.
        let mut e = 8_000;
        for _ in 0..12 { e = smoothed_bps(e, 9_000, 300); }
        assert!(e > 8_800, "tracks a real move, got {e}");
    }

    use super::*;

    fn pool_for(sigma: f64, strike: f64, spot: f64, secs: i64, l0: f64) -> PoolState {
        // Build reserves so that (y − x)/L_eff equals the fair d.
        let tau = secs as f64 / YEAR_SECS;
        let d = fair_d(sigma, strike, spot, tau);
        let l_eff = l0 * Q48 * (secs as f64).sqrt();
        let x = 10.0 * l_eff; // keep both reserves positive
        let y = x + d * l_eff;
        PoolState { end_ts: secs, last_accrual_ts: 0, l_zero: (l0 * Q48) as u128, reserve_yes: x as u128, reserve_no: y as u128, resolved: false }
    }

    #[test]
    fn matches_measured_pm_amm_state() {
        // Measured from mainnet pm-AMM bytecode: initial_price_bps = 2000, 30 days left.
        let p = PoolState {
            end_ts: 1_798_732_800,
            last_accrual_ts: 1_796_140_800,
            l_zero: 18_340_512_462_134_354_628,
            reserve_yes: 28_147_497_671_065_600_044_136,
            reserve_no: 3_296_401_023_621_363_724_348,
            resolved: false,
        };
        let d = p.d().unwrap();
        assert!((cdf(d) - 0.20).abs() < 1e-4, "P = {}", cdf(d));
    }

    #[test]
    fn round_trips_sigma() {
        for &sigma in &[0.3, 0.6, 0.9, 1.5] {
            for &k in &[0.6, 0.75, 0.85, 0.95] {
                for &days in &[7.0, 30.0, 90.0] {
                    let tau = days / 365.0;
                    let got = implied_vol(fair_d(sigma, k * 100.0, 100.0, tau), k * 100.0, 100.0, tau).unwrap();
                    assert!((got - sigma).abs() < 1e-9, "σ {sigma} k {k} days {days} → {got}");
                }
            }
        }
        assert_eq!(implied_vol(0.0, 101.0, 100.0, 0.1), None);
    }

    #[test]
    fn ladder_vol_reads_pools() {
        let secs = 30 * 86_400;
        let spot = 100_000_000u64; // $100
        let quotes: Vec<StrikeQuote> = [70u64, 80, 90]
            .iter()
            .map(|&k| StrikeQuote { strike_micro: k * 1_000_000, pool: pool_for(0.8, k as f64, 100.0, secs, 50_000.0) })
            .collect();
        let lv = ladder_vol(&quotes, spot, secs, 0).unwrap();
        assert_eq!(lv.strikes_used, 3);
        assert!((lv.variance.sqrt() - 0.8).abs() < 1e-6, "{}", lv.variance.sqrt());
    }

    #[test]
    fn ladder_vol_skips_thin_or_out_of_band_pools() {
        let secs = 30 * 86_400;
        let thin = StrikeQuote { strike_micro: 80_000_000, pool: pool_for(0.8, 80.0, 100.0, secs, 0.001) };
        let above_spot = StrikeQuote { strike_micro: 105_000_000, pool: pool_for(0.8, 105.0, 100.0, secs, 50_000.0) };
        let far = StrikeQuote { strike_micro: 30_000_000, pool: pool_for(0.8, 30.0, 100.0, secs, 50_000.0) };
        assert_eq!(ladder_vol(&[thin, above_spot, far], 100_000_000, secs, 0), None);
    }

    #[test]
    fn interpolates_total_variance_to_30_days() {
        let a = LadderVol { tau: 14.0 / 365.0, variance: 0.6 * 0.6, strikes_used: 3, depth_micro: 0.0 };
        let b = LadderVol { tau: 45.0 / 365.0, variance: 0.9 * 0.9, strikes_used: 3, depth_micro: 0.0 };
        let s = thirty_day_vol(vec![b, a]).unwrap();
        let w: f64 = 0.36 * 14.0 + (0.81 * 45.0 - 0.36 * 14.0) * (16.0 / 31.0);
        assert!((s - (w / 30.0).sqrt()).abs() < 1e-12);
        assert!(s > 0.6 && s < 0.9);
        assert_eq!(thirty_day_vol(vec![a]), Some(0.6));
        assert_eq!(thirty_day_vol(vec![]), None);
    }

    #[test]
    fn ema_moves_halfway_in_one_half_life() {
        assert!((ema(0.5, 1.0, 900, 900) - 0.75).abs() < 1e-12);
        assert_eq!(ema(0.5, 1.0, 0, 900), 0.5);
    }
}
