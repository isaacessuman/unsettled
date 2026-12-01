use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::{constants::*, error::ErrorCode, state::Config};

/// Protocol revenue: the wallet PDA is the creator of every ladder market, so
/// pm-AMM pays half of each ladder swap fee into the wallet's USDC account.
/// Only this program can sign for the wallet, so this admin-only instruction
/// is the one way that USDC can leave. `amount = 0` sweeps everything.
#[derive(Accounts)]
pub struct SweepFees<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(seeds = [WALLET_SEED], bump = config.wallet_bump)]
    pub wallet: SystemAccount<'info>,
    #[account(mut, token::mint = config.collateral_mint, token::authority = wallet)]
    pub fee_account: Account<'info, TokenAccount>,
    #[account(mut, token::mint = config.collateral_mint)]
    pub destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_sweep_fees(ctx: Context<SweepFees>, amount: u64) -> Result<()> {
    let balance = ctx.accounts.fee_account.amount;
    let amount = if amount == 0 { balance } else { amount };
    require!(amount > 0 && amount <= balance, ErrorCode::InvalidOrder);
    let bump = [ctx.accounts.config.wallet_bump];
    let seeds: &[&[u8]] = &[WALLET_SEED, &bump];
    let a = &ctx.accounts;
    token::transfer(
        CpiContext::new_with_signer(
            a.token_program.key(),
            Transfer { from: a.fee_account.to_account_info(), to: a.destination.to_account_info(), authority: a.wallet.to_account_info() },
            &[seeds],
        ),
        amount,
    )?;
    msg!("swept {} protocol fees", amount);
    Ok(())
}
