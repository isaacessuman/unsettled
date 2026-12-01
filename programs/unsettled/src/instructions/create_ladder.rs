use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{Config, Ladder},
};

#[derive(Accounts)]
pub struct CreateLadder<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = admin,
        space = 8 + Ladder::INIT_SPACE,
        seeds = [LADDER_SEED, &config.ladder_count.to_le_bytes()],
        bump
    )]
    pub ladder: Account<'info, Ladder>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_ladder(ctx: Context<CreateLadder>, expiry_ts: i64, strikes: Vec<u64>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(
        expiry_ts >= now + MIN_MARKET_SECS && expiry_ts <= now + MAX_EXPIRY_SECS,
        ErrorCode::InvalidExpiry
    );
    require!(!strikes.is_empty() && strikes.len() <= MAX_STRIKES, ErrorCode::InvalidStrikes);
    require!(
        strikes.iter().all(|&k| k > 0 && k <= MAX_STRIKE_MICRO) && strikes.windows(2).all(|w| w[0] < w[1]),
        ErrorCode::InvalidStrikes
    );

    let config = &mut ctx.accounts.config;
    let l = &mut ctx.accounts.ladder;
    l.id = config.ladder_count;
    l.expiry_ts = expiry_ts;
    l.strike_count = strikes.len() as u8;
    l.strikes = [0; MAX_STRIKES];
    l.strikes[..strikes.len()].copy_from_slice(&strikes);
    l.markets = [Pubkey::default(); MAX_STRIKES];
    l.created_mask = 0;
    l.resolved_mask = 0;
    l.settled = false;
    l.settle_price = 0;
    l.settle_publish_time = 0;
    l.bump = ctx.bumps.ladder;
    config.ladder_count = config.ladder_count.checked_add(1).unwrap();
    Ok(())
}
