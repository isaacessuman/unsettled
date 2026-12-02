use anchor_lang::prelude::*;

use crate::constants::MAX_STRIKES;

/// Global settings. One per deployment.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// Collateral for ladder markets (USDC on mainnet).
    pub collateral_mint: Pubkey,
    /// Pyth feed id the ladders settle on (SOL/USD).
    pub price_feed_id: [u8; 32],
    pub ladder_count: u32,
    pub bump: u8,
    /// Bump of the data-less, system-owned wallet PDA that is the `authority`
    /// of every ladder market. Only this program can sign for it, so only
    /// `resolve_ladder_market` can ever resolve those markets.
    pub wallet_bump: u8,
}

/// A set of "SOL below $K at time T" pm-AMM markets sharing one expiry.
/// Together their prices trace the market's implied distribution of SOL at T,
/// which is what the FEAR30 volatility index is read from.
#[account]
#[derive(InitSpace)]
pub struct Ladder {
    pub id: u32,
    pub expiry_ts: i64,
    pub strike_count: u8,
    /// Strikes in micro-USD (1 USD = 1_000_000), ascending.
    pub strikes: [u64; MAX_STRIKES],
    /// pm-AMM market per strike; default pubkey until created.
    pub markets: [Pubkey; MAX_STRIKES],
    pub created_mask: u8,
    pub resolved_mask: u8,
    /// Set once by the first successful resolve; every strike settles on the
    /// same price so the ladder can never be internally inconsistent.
    pub settled: bool,
    pub settle_price: u64,
    pub settle_publish_time: i64,
    pub bump: u8,
}

/// The FEAR30 index: SOL 30-day implied volatility, in basis points of
/// annualised vol (8_000 = 80%). Updated by anyone via `update_index`.
#[account]
#[derive(InitSpace)]
pub struct FearIndex {
    /// Latest reading.
    pub fear30_bps: u32,
    /// Time-weighted EMA (15 min half-life): what funding and liquidation use.
    pub fear30_ema_bps: u32,
    pub spot_micro: u64,
    pub updated_ts: i64,
    pub ladder_ids: [u32; 2],
    pub ladder_vol_bps: [u32; 2],
    pub ladders_used: u8,
    pub strikes_used: u8,
    pub update_count: u64,
    /// Total value of the pools that fed the reading (micro-USDC). Caps perp open interest.
    pub depth_micro: u64,
    pub bump: u8,
}

// ------------------------------------------------------------------ perp ----

use crate::constants::{MAX_ORDERS, MAX_TRADERS};

/// One trader's isolated-margin account inside the book.
#[zero_copy]
#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub struct Trader {
    pub owner: Pubkey,
    /// Deposited USDC plus realised PnL, fees and funding (micro-USDC). Can go
    /// negative only transiently inside a liquidation.
    pub collateral: i64,
    /// Contracts; positive = long FEAR30.
    pub position: i64,
    /// −Σ(signed qty × price × LOT) of open trades (micro-USDC). Folded into
    /// collateral whenever the position returns to zero.
    pub quote: i64,
    /// `Perp::cum_funding` when this trader last settled funding.
    pub funding_snapshot: i64,
    pub open_bids: u64,
    pub open_asks: u64,
    /// Take-profit level on the FEAR30 EMA (bps); 0 = off. Cleared when the position closes or flips.
    pub tp_bps: u32,
    /// Stop-loss level on the FEAR30 EMA (bps); 0 = off.
    pub sl_bps: u32,
    /// Registration or last fill (unix seconds). Flat seats idle for `SEAT_IDLE_SECS` can be freed.
    pub last_active_ts: i64,
}

/// A queued `set_risk_params` change, applicable by anyone once `effective_ts` passes.
#[zero_copy]
#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub struct PendingRisk {
    pub max_position: u64,
    pub max_open_interest: u64,
    pub effective_ts: i64,
    pub im_bps: u32,
    pub mm_bps: u32,
    pub taker_fee_bps: u32,
    pub liq_fee_bps: u32,
    pub oi_depth_bps: u32,
    /// 1 when a change is queued.
    pub active: u32,
}

#[zero_copy]
#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub struct Order {
    /// Monotonic; lower id = earlier = higher time priority. 0 = empty slot.
    pub id: u64,
    pub qty: u64,
    pub price_bps: u32,
    pub trader: u16,
    pub _pad: [u8; 2],
}

/// The FEAR30 perpetual: risk params, all trader slots and the order book in
/// one account, so every fill settles both sides atomically with no extra
/// accounts.
#[account(zero_copy)]
#[repr(C)]
pub struct Perp {
    pub admin: Pubkey,
    pub collateral_mint: Pubkey,
    pub vault: Pubkey,
    pub next_order_id: u64,
    /// Cumulative funding per long contract, pico-USDC. Rises when longs pay.
    pub cum_funding: i64,
    pub last_funding_ts: i64,
    /// Σ long contracts.
    pub open_interest: u64,
    /// Insurance fund balance (micro-USDC, held in the vault).
    pub insurance: i64,
    /// Protocol revenue (micro-USDC, held in the vault).
    pub protocol_fees: i64,
    /// Losses that exceeded the insurance fund. Reported, never hidden.
    pub bad_debt: i64,
    /// Per-trader cap, contracts.
    pub max_position: u64,
    /// Hard cap on open interest, contracts (the depth-based cap can be lower).
    pub max_open_interest: u64,
    pub last_trade_bps: u32,
    /// Initial margin (3333 = 3x max leverage).
    pub im_bps: u32,
    /// Maintenance margin.
    pub mm_bps: u32,
    pub taker_fee_bps: u32,
    pub liq_fee_bps: u32,
    /// Long OI notional may be at most this share of FEAR30 ladder pool depth.
    pub oi_depth_bps: u32,
    pub trader_count: u16,
    pub bump: u8,
    pub vault_bump: u8,
    pub _pad: [u8; 4],
    pub pending_risk: PendingRisk,
    pub traders: [Trader; MAX_TRADERS],
    pub bids: [Order; MAX_ORDERS],
    pub asks: [Order; MAX_ORDERS],
}
