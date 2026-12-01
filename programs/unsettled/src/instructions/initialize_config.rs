use anchor_lang::prelude::*;

use crate::{constants::*, state::{Config, FearIndex}};

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + FearIndex::INIT_SPACE, seeds = [INDEX_SEED], bump)]
    pub index: Account<'info, FearIndex>,
    /// CHECK: data-less system account; only its address (PDA) matters.
    #[account(seeds = [WALLET_SEED], bump)]
    pub wallet: UncheckedAccount<'info>,
    /// CHECK: any SPL mint; pm-AMM validates it on market creation.
    pub collateral_mint: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_config(ctx: Context<InitializeConfig>, price_feed_id: [u8; 32]) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.admin = ctx.accounts.admin.key();
    c.collateral_mint = ctx.accounts.collateral_mint.key();
    c.price_feed_id = price_feed_id;
    c.ladder_count = 0;
    c.bump = ctx.bumps.config;
    c.wallet_bump = ctx.bumps.wallet;
    ctx.accounts.index.bump = ctx.bumps.index;
    Ok(())
}
