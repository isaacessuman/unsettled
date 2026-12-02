//! FEAR30 as a public on-chain feed.
//!
//! Any Solana program can read SOL 30-day implied volatility from the Unsettled
//! index account, with no CPI and no fee. Add this crate with the `cpi` feature
//! (so it has no entrypoint of its own), pass the index account in, and call
//! [`read_fear30`]:
//!
//! ```ignore
//! // Cargo.toml: unsettled = { git = "https://github.com/isaacessuman/unsettled", features = ["cpi"] }
//! let now = Clock::get()?.unix_timestamp;
//! let fear = unsettled::feed::read_fear30(&ctx.accounts.fear_index, now, 1_800)?;
//! // e.g. tighten loan-to-value when implied vol is high
//! let max_ltv_bps = if fear.ema_bps > 12_000 { 5_000 } else { 7_000 };
//! ```
//!
//! The reader checks the account's owner, its address (the `index` PDA) and its
//! Anchor discriminator, so a look-alike account can't be passed in its place,
//! and refuses readings older than `max_age_secs`.

use anchor_lang::prelude::*;
use anchor_lang::Discriminator;

use crate::constants::INDEX_SEED;
use crate::state::FearIndex;

/// One FEAR30 reading, in basis points of annualised volatility (8_000 = 80%).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fear30 {
    /// Latest value from the PREDICT pm-AMM ladders.
    pub fear30_bps: u32,
    /// 15-minute half-life EMA: steadier, harder to push around. Prefer this for risk decisions.
    pub ema_bps: u32,
    /// Pyth SOL/USD at the time of the reading (micro-USD).
    pub spot_micro: u64,
    /// Unix time of the reading.
    pub updated_ts: i64,
    /// Total value of the pools behind the reading (micro-USDC): how much money stands behind it.
    pub depth_micro: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum FeedError {
    WrongOwner,
    WrongAddress,
    NotAnIndex,
    NeverUpdated,
    Stale,
}

impl From<FeedError> for Error {
    fn from(e: FeedError) -> Self {
        let msg = match e {
            FeedError::WrongOwner => "FEAR30: account is not owned by the Unsettled program",
            FeedError::WrongAddress => "FEAR30: account is not the index PDA",
            FeedError::NotAnIndex => "FEAR30: account is not a FearIndex",
            FeedError::NeverUpdated => "FEAR30: index has never been updated",
            FeedError::Stale => "FEAR30: reading is older than max_age_secs",
        };
        msg!("{}", msg);
        ProgramError::InvalidAccountData.into()
    }
}

/// The index account's address.
pub fn index_address() -> Pubkey {
    Pubkey::find_program_address(&[INDEX_SEED], &crate::ID).0
}

/// Decode and check raw index account bytes. Exposed separately so it can be tested off-chain.
pub fn parse_fear30(owner: &Pubkey, key: &Pubkey, data: &[u8], now: i64, max_age_secs: i64) -> std::result::Result<Fear30, FeedError> {
    if owner != &crate::ID {
        return Err(FeedError::WrongOwner);
    }
    if key != &index_address() {
        return Err(FeedError::WrongAddress);
    }
    if data.len() < 8 || &data[..8] != FearIndex::DISCRIMINATOR {
        return Err(FeedError::NotAnIndex);
    }
    let x = FearIndex::try_deserialize(&mut &data[..]).map_err(|_| FeedError::NotAnIndex)?;
    if x.update_count == 0 {
        return Err(FeedError::NeverUpdated);
    }
    if now.saturating_sub(x.updated_ts) > max_age_secs {
        return Err(FeedError::Stale);
    }
    Ok(Fear30 {
        fear30_bps: x.fear30_bps,
        ema_bps: x.fear30_ema_bps,
        spot_micro: x.spot_micro,
        updated_ts: x.updated_ts,
        depth_micro: x.depth_micro,
    })
}

/// Read FEAR30 from the index account inside any program. `max_age_secs` of
/// 1_800 matches what the Unsettled perp itself accepts.
pub fn read_fear30(account: &AccountInfo, now: i64, max_age_secs: i64) -> Result<Fear30> {
    let data = account.try_borrow_data()?;
    Ok(parse_fear30(account.owner, account.key, &data, now, max_age_secs)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index(updated_ts: i64, update_count: u64) -> Vec<u8> {
        let x = FearIndex {
            fear30_bps: 7_250,
            fear30_ema_bps: 7_100,
            spot_micro: 142_500_000,
            updated_ts,
            ladder_ids: [3, 4],
            ladder_vol_bps: [7_000, 7_400],
            ladders_used: 2,
            strikes_used: 9,
            update_count,
            depth_micro: 2_000_000_000,
            bump: 255,
        };
        let mut data = Vec::new();
        x.try_serialize(&mut data).unwrap();
        data
    }

    #[test]
    fn reads_a_fresh_index() {
        let r = parse_fear30(&crate::ID, &index_address(), &index(1_000, 5), 1_600, 1_800).unwrap();
        assert_eq!(r, Fear30 { fear30_bps: 7_250, ema_bps: 7_100, spot_micro: 142_500_000, updated_ts: 1_000, depth_micro: 2_000_000_000 });
    }

    #[test]
    fn refuses_look_alikes_stale_and_empty() {
        let data = index(1_000, 5);
        let other = Pubkey::new_unique();
        assert_eq!(parse_fear30(&other, &index_address(), &data, 1_000, 1_800), Err(FeedError::WrongOwner));
        assert_eq!(parse_fear30(&crate::ID, &other, &data, 1_000, 1_800), Err(FeedError::WrongAddress));
        let mut wrong = data.clone();
        wrong[0] ^= 1;
        assert_eq!(parse_fear30(&crate::ID, &index_address(), &wrong, 1_000, 1_800), Err(FeedError::NotAnIndex));
        assert_eq!(parse_fear30(&crate::ID, &index_address(), &data, 2_801, 1_800), Err(FeedError::Stale));
        assert_eq!(parse_fear30(&crate::ID, &index_address(), &index(1_000, 0), 1_000, 1_800), Err(FeedError::NeverUpdated));
    }
}
