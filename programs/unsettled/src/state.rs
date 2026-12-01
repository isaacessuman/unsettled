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
