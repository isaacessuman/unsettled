use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    pm_amm::{self, Side},
    pyth,
    state::{Config, Ladder},
};

/// Permissionless: anyone can settle a ladder strike with a Pyth price.
///
/// The first successful call fixes the ladder's settlement price from a fully
/// verified SOL/USD update: a Hermes update posted to the Pyth receiver must be
/// from [expiry, expiry + POSTED_WINDOW_SECS] (Hermes serves any past second, so this
/// works at any time, and the settler never gets to choose a price); the push feed
/// account, which only holds the latest price, may be up to RESOLVE_WINDOW_SECS late.
/// After FALLBACK_AFTER_SECS the push feed's current price (at most RESOLVE_WINDOW_SECS
/// old) is accepted so the ladder cannot get stuck. Every later strike reuses the price.
#[derive(Accounts)]
pub struct ResolveLadderMarket<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [LADDER_SEED, &ladder.id.to_le_bytes()], bump = ladder.bump)]
    pub ladder: Account<'info, Ladder>,
    /// CHECK: data-less signer PDA (the markets' authority).
    #[account(seeds = [WALLET_SEED], bump = config.wallet_bump)]
    pub wallet: UncheckedAccount<'info>,
    /// CHECK: must be the stored market for this strike.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,
    /// CHECK: owner, discriminator, verification and feed id checked in `pyth`.
    pub price_update: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = PM_AMM_ID)]
    pub pm_amm_program: UncheckedAccount<'info>,
}

pub fn handle_resolve_ladder_market(ctx: Context<ResolveLadderMarket>, strike_index: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let ladder = &mut ctx.accounts.ladder;
    let i = strike_index as usize;
    require!(i < ladder.strike_count as usize, ErrorCode::InvalidStrikeIndex);
    require!(ladder.created_mask & (1 << i) != 0, ErrorCode::MarketNotCreated);
    require!(ladder.resolved_mask & (1 << i) == 0, ErrorCode::AlreadyResolved);
    require_keys_eq!(ctx.accounts.market.key(), ladder.markets[i], ErrorCode::AccountMismatch);
    require!(now >= ladder.expiry_ts, ErrorCode::NotExpired);

    if !ladder.settled {
        let p = pyth::read_price_update(&ctx.accounts.price_update.to_account_info())?;
        require!(p.feed_id == ctx.accounts.config.price_feed_id, ErrorCode::WrongPriceFeed);
        let feed = ctx.accounts.config.price_feed_id;
        let push = Pubkey::find_program_address(&[&0u16.to_le_bytes(), &feed], &PYTH_PUSH_ORACLE_ID).0;
        let in_window = if ctx.accounts.price_update.key() != push {
            // Posted updates: only the expiry second (+2 s). A late settler can't pick an old price.
            p.publish_time <= ladder.expiry_ts + POSTED_WINDOW_SECS
        } else if now >= ladder.expiry_ts + FALLBACK_AFTER_SECS {
            // Push feed is monotonic; after a day take its fresh price, not a chosen one.
            p.publish_time >= now - RESOLVE_WINDOW_SECS
        } else {
            p.publish_time <= ladder.expiry_ts + RESOLVE_WINDOW_SECS
        };
        require!(p.publish_time >= ladder.expiry_ts && in_window, ErrorCode::PriceOutsideWindow);
        require!(p.price > 0, ErrorCode::InvalidPrice);
        require!(
            p.conf.saturating_mul(MAX_CONF_DIVISOR) <= p.price as u64,
            ErrorCode::PriceTooUncertain
        );
        ladder.settle_price = p.price_micro()?;
        ladder.settle_publish_time = p.publish_time;
        ladder.settled = true;
    }

    // Question is "SOL below $K at T": YES wins iff settlement price < strike.
    let side = if ladder.settle_price < ladder.strikes[i] { Side::Yes } else { Side::No };
    ladder.resolved_mask |= 1 << i;

    let wallet_bump = [ctx.accounts.config.wallet_bump];
    let seeds: &[&[u8]] = &[WALLET_SEED, &wallet_bump];
    pm_amm::resolve_market(
        &ctx.accounts.wallet.to_account_info(),
        &ctx.accounts.market.to_account_info(),
        &ctx.accounts.pm_amm_program.to_account_info(),
        side,
        &[seeds],
    )?;
    msg!("strike {} resolved {:?} at price {}", i, side, ctx.accounts.ladder.settle_price);
    Ok(())
}
