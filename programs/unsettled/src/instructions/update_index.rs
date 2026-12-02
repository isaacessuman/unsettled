use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    fear::{self, PoolState, StrikeQuote},
    pyth,
    state::{Config, FearIndex, Ladder},
};

/// Permissionless crank that recomputes FEAR30.
///
/// remaining_accounts: for each of 1–2 ladders, the ladder account followed
/// by its created pm-AMM markets in strike order.
#[derive(Accounts)]
pub struct UpdateIndex<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [INDEX_SEED], bump = index.bump)]
    pub index: Account<'info, FearIndex>,
    /// CHECK: owner, discriminator, verification and feed id checked in `pyth`.
    pub price_update: UncheckedAccount<'info>,
}

pub fn handle_update_index<'info>(ctx: Context<'info, UpdateIndex<'info>>, ladder_count: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let n = ladder_count as usize;
    require!((1..=MAX_INDEX_LADDERS).contains(&n), ErrorCode::BadIndexAccounts);

    let spot = pyth::read_price_update(&ctx.accounts.price_update.to_account_info())?;
    require!(spot.feed_id == ctx.accounts.config.price_feed_id, ErrorCode::WrongPriceFeed);
    require!(spot.publish_time <= now && now - spot.publish_time <= MAX_SPOT_AGE_SECS, ErrorCode::StaleSpot);
    require!(spot.price > 0 && spot.conf.saturating_mul(MAX_CONF_DIVISOR) <= spot.price as u64, ErrorCode::PriceTooUncertain);
    let spot_micro = spot.price_micro()?;

    let mut rest = ctx.remaining_accounts.iter();
    let mut vols = Vec::with_capacity(n);
    let mut ids = [0u32; 2];
    let mut ladder_vol_bps = [0u32; 2];
    let mut strikes_used = 0u8;
    let mut depth = 0f64;
    for slot in 0..n {
        let ladder_info = rest.next().ok_or(ErrorCode::BadIndexAccounts)?;
        require_keys_eq!(*ladder_info.owner, crate::ID, ErrorCode::BadIndexAccounts);
        let ladder = Ladder::try_deserialize(&mut &ladder_info.try_borrow_data()?[..])?;
        require!(!ids[..slot].contains(&ladder.id) || slot == 0, ErrorCode::BadIndexAccounts);
        ids[slot] = ladder.id;

        let mut quotes = Vec::with_capacity(ladder.strike_count as usize);
        for i in 0..ladder.strike_count as usize {
            if ladder.created_mask & (1 << i) == 0 {
                continue;
            }
            let m = rest.next().ok_or(ErrorCode::BadIndexAccounts)?;
            require_keys_eq!(m.key(), ladder.markets[i], ErrorCode::AccountMismatch);
            require_keys_eq!(*m.owner, PM_AMM_ID, ErrorCode::AccountMismatch);
            let pool = PoolState::parse(&m.try_borrow_data()?).ok_or(ErrorCode::AccountMismatch)?;
            quotes.push(StrikeQuote { strike_micro: ladder.strikes[i], pool });
        }
        if let Some(lv) = fear::ladder_vol(&quotes, spot_micro, ladder.expiry_ts, now) {
            ladder_vol_bps[slot] = to_bps(lv.variance.sqrt());
            strikes_used += lv.strikes_used;
            depth += lv.depth_micro;
            vols.push(lv);
        }
    }
    require!(rest.next().is_none(), ErrorCode::BadIndexAccounts);

    let sigma = fear::thirty_day_vol(vols.clone()).ok_or(ErrorCode::NoUsableQuotes)?;
    let bps = to_bps(sigma);
    let idx = &mut ctx.accounts.index;
    let first = idx.update_count == 0;
    idx.fear30_ema_bps = if first {
        bps
    } else {
        // Clamp the sample near the current EMA and cap the time step, so one
        // manipulated pool in one transaction can only nudge the EMA (~5% at most).
        fear::smoothed_bps(idx.fear30_ema_bps, bps, now - idx.updated_ts)
    };
    // Depth caps open interest. It may move at most MAX_DEPTH_GROWTH_BPS per
    // MAX_EMA_STEP_SECS, scaled by time since the last update, in either direction:
    // repeated calls in one transaction can't inflate it, and passing one thin ladder
    // can't collapse it for everyone.
    let depth = if first || idx.depth_micro == 0 {
        depth as u64
    } else {
        fear::bounded_depth(idx.depth_micro, depth as u64, now - idx.updated_ts)
    };
    idx.fear30_bps = bps;
    idx.spot_micro = spot_micro;
    idx.updated_ts = now;
    idx.ladder_ids = ids;
    idx.ladder_vol_bps = ladder_vol_bps;
    idx.ladders_used = vols.len() as u8;
    idx.strikes_used = strikes_used;
    idx.depth_micro = depth;
    idx.update_count += 1;
    msg!("FEAR30 {} bps (ema {}), spot {}, {} strikes", bps, idx.fear30_ema_bps, spot_micro, strikes_used);
    Ok(())
}

/// σ → basis points, clamped to [1%, 1000%].
fn to_bps(sigma: f64) -> u32 {
    (sigma * 10_000.0).round().clamp(100.0, 100_000.0) as u32
}
