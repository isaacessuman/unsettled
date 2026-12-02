use anchor_lang::prelude::*;

use crate::{constants::*, error::ErrorCode, program::Unsettled, state::{Config, FearIndex}};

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
    /// This program, so the config can only be created by its upgrade authority
    /// (nobody can front-run the deploy and become admin).
    pub program: Program<'info, Unsettled>,
    /// The program's ProgramData account (required when the program is upgradeable).
    pub program_data: Option<Account<'info, ProgramData>>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_config(ctx: Context<InitializeConfig>, price_feed_id: [u8; 32]) -> Result<()> {
    if let Some(expected) = ctx.accounts.program.programdata_address()? {
        let pd = ctx.accounts.program_data.as_ref().ok_or(ErrorCode::NotUpgradeAuthority)?;
        require_keys_eq!(pd.key(), expected, ErrorCode::NotUpgradeAuthority);
        require!(pd.upgrade_authority_address == Some(ctx.accounts.admin.key()), ErrorCode::NotUpgradeAuthority);
    }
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
