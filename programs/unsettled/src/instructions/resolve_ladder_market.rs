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
/// verified SOL/USD update published in [expiry, expiry + RESOLVE_WINDOW_SECS]. If nobody
/// settles within an hour, any update published after expiry is accepted so
/// the ladder cannot get stuck. Every later strike reuses the stored price.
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
        let latest_ok = if now >= ladder.expiry_ts + FALLBACK_AFTER_SECS {
            now
        } else {
            ladder.expiry_ts + RESOLVE_WINDOW_SECS
        };
        require!(
            p.publish_time >= ladder.expiry_ts && p.publish_time <= latest_ok,
            ErrorCode::PriceOutsideWindow
        );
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
