use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    pm_amm,
    state::{Config, Ladder},
};

/// Creates the pm-AMM market "SOL below $K at T" for one strike of a ladder.
/// The market's `authority` is our wallet PDA, which also pays rent for the
/// market accounts, so fund the wallet with ~0.03 SOL per market first.
#[derive(Accounts)]
pub struct CreateLadderMarket<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [LADDER_SEED, &ladder.id.to_le_bytes()], bump = ladder.bump)]
    pub ladder: Account<'info, Ladder>,
    #[account(mut, seeds = [WALLET_SEED], bump = config.wallet_bump)]
    pub wallet: SystemAccount<'info>,

    /// CHECK: checked against the pm-AMM PDA for `market_id` below.
    #[account(mut)]
    pub market: UncheckedAccount<'info>,
    /// CHECK: must be the configured collateral mint.
    #[account(address = config.collateral_mint @ ErrorCode::AccountMismatch)]
    pub collateral_mint: UncheckedAccount<'info>,
    /// CHECK: PDA validated by pm-AMM.
    #[account(mut)]
    pub yes_mint: UncheckedAccount<'info>,
    /// CHECK: PDA validated by pm-AMM.
    #[account(mut)]
    pub no_mint: UncheckedAccount<'info>,
    /// CHECK: PDA validated by pm-AMM.
    #[account(mut)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: Metaplex PDA validated by Metaplex.
    #[account(mut)]
    pub yes_metadata: UncheckedAccount<'info>,
    /// CHECK: Metaplex PDA validated by Metaplex.
    #[account(mut)]
    pub no_metadata: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = MPL_TOKEN_METADATA_ID)]
    pub token_metadata_program: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = pubkey!("SysvarRent111111111111111111111111111111111"))]
    pub rent: UncheckedAccount<'info>,
    /// CHECK: SPL Token program; fixed address.
    #[account(address = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"))]
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: fixed address.
    #[account(address = PM_AMM_ID)]
    pub pm_amm_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_create_ladder_market(
    ctx: Context<CreateLadderMarket>,
    strike_index: u8,
    market_id: u64,
    initial_price_bps: u16,
) -> Result<()> {
    let ladder = &ctx.accounts.ladder;
    let i = strike_index as usize;
    require!(i < ladder.strike_count as usize, ErrorCode::InvalidStrikeIndex);
    require!(ladder.created_mask & (1 << i) == 0, ErrorCode::MarketAlreadyCreated);
    require_keys_eq!(ctx.accounts.market.key(), pm_amm::market_pda(market_id), ErrorCode::AccountMismatch);

    let name = pm_amm::market_name(ladder.strikes[i], ladder.expiry_ts);
    require!(name.len() <= 64, ErrorCode::NameTooLong);
    let expiry = ladder.expiry_ts;

    let wallet_bump = [ctx.accounts.config.wallet_bump];
    let seeds: &[&[u8]] = &[WALLET_SEED, &wallet_bump];
    let a = &ctx.accounts;
    pm_amm::initialize_market(
        pm_amm::InitializeMarketAccounts {
            authority: &a.wallet.to_account_info(),
            market: &a.market.to_account_info(),
            collateral_mint: &a.collateral_mint.to_account_info(),
            yes_mint: &a.yes_mint.to_account_info(),
            no_mint: &a.no_mint.to_account_info(),
            vault: &a.vault.to_account_info(),
            yes_metadata: &a.yes_metadata.to_account_info(),
            no_metadata: &a.no_metadata.to_account_info(),
            token_metadata_program: &a.token_metadata_program.to_account_info(),
            system_program: &a.system_program.to_account_info(),
            token_program: &a.token_program.to_account_info(),
            rent: &a.rent.to_account_info(),
            pm_amm_program: &a.pm_amm_program.to_account_info(),
        },
        market_id,
        expiry,
        name,
        initial_price_bps,
        &[seeds],
    )?;

    let ladder = &mut ctx.accounts.ladder;
    ladder.markets[i] = ctx.accounts.market.key();
    ladder.created_mask |= 1 << i;
    Ok(())
}
