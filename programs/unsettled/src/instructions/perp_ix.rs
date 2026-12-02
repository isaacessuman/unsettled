//! Thin instruction wrappers around the `perp` engine.
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use bytemuck::Zeroable;

use crate::{
    constants::*,
    error::ErrorCode,
    perp::{OrderSide, RiskCtx},
    state::{Config, FearIndex, PendingRisk, Perp, Trader},
};

fn risk_ctx(index: &FearIndex) -> Result<RiskCtx> {
    let now = Clock::get()?.unix_timestamp;
    let stale = index.update_count == 0 || now - index.updated_ts > INDEX_STALE_SECS;
    Ok(RiskCtx { index_bps: index.fear30_ema_bps as i128, stale, depth_micro: index.depth_micro, now })
}

fn owned_slot(perp: &Perp, slot: u16, owner: &Pubkey) -> Result<()> {
    require_keys_eq!(perp.trader(slot)?.owner, *owner, ErrorCode::Unauthorized);
    Ok(())
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct RiskParams {
    pub im_bps: u32,
    pub mm_bps: u32,
    pub taker_fee_bps: u32,
    pub liq_fee_bps: u32,
    pub oi_depth_bps: u32,
    pub max_position: u64,
    pub max_open_interest: u64,
}

impl RiskParams {
    fn validate(&self) -> Result<()> {
        require!(
            self.mm_bps > 0
                && self.mm_bps < self.im_bps
                && self.im_bps <= 10_000
                && self.taker_fee_bps <= 100
                && self.liq_fee_bps <= 500
                && self.liq_fee_bps < self.mm_bps
                && self.oi_depth_bps <= 50_000,
            ErrorCode::InvalidRiskParams
        );
        Ok(())
    }

    fn apply(&self, p: &mut Perp) {
        p.im_bps = self.im_bps;
        p.mm_bps = self.mm_bps;
        p.taker_fee_bps = self.taker_fee_bps;
        p.liq_fee_bps = self.liq_fee_bps;
        p.oi_depth_bps = self.oi_depth_bps;
        p.max_position = self.max_position;
        p.max_open_interest = self.max_open_interest;
    }

    fn queue(&self, effective_ts: i64) -> PendingRisk {
        PendingRisk {
            max_position: self.max_position,
            max_open_interest: self.max_open_interest,
            effective_ts,
            im_bps: self.im_bps,
            mm_bps: self.mm_bps,
            taker_fee_bps: self.taker_fee_bps,
            liq_fee_bps: self.liq_fee_bps,
            oi_depth_bps: self.oi_depth_bps,
            active: 1,
        }
    }

    fn from_pending(q: &PendingRisk) -> Self {
        RiskParams {
            im_bps: q.im_bps,
            mm_bps: q.mm_bps,
            taker_fee_bps: q.taker_fee_bps,
            liq_fee_bps: q.liq_fee_bps,
            oi_depth_bps: q.oi_depth_bps,
            max_position: q.max_position,
            max_open_interest: q.max_open_interest,
        }
    }

    /// True when the only change is lowering (or keeping) the position / OI caps.
    fn only_lowers_caps(&self, p: &Perp) -> bool {
        self.im_bps == p.im_bps
            && self.mm_bps == p.mm_bps
            && self.taker_fee_bps == p.taker_fee_bps
            && self.liq_fee_bps == p.liq_fee_bps
            && self.oi_depth_bps == p.oi_depth_bps
            && self.max_position <= p.max_position
            && self.max_open_interest <= p.max_open_interest
    }
}

// ------------------------------------------------------------ init_perp ----

#[derive(Accounts)]
pub struct InitPerp<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + core::mem::size_of::<Perp>(), seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
    #[account(address = config.collateral_mint @ ErrorCode::AccountMismatch)]
    pub collateral_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = admin,
        seeds = [PERP_VAULT_SEED],
        bump,
        token::mint = collateral_mint,
        token::authority = perp,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_init_perp(ctx: Context<InitPerp>, params: RiskParams) -> Result<()> {
    params.validate()?;
    let mut p = ctx.accounts.perp.load_init()?;
    p.admin = ctx.accounts.admin.key();
    p.collateral_mint = ctx.accounts.collateral_mint.key();
    p.vault = ctx.accounts.vault.key();
    p.bump = ctx.bumps.perp;
    p.vault_bump = ctx.bumps.vault;
    p.last_funding_ts = Clock::get()?.unix_timestamp;
    params.apply(&mut p);
    Ok(())
}

#[derive(Accounts)]
pub struct SetRiskParams<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
}

/// Admin queues new risk params; anyone applies them after `RISK_TIMELOCK_SECS`
/// (`apply_risk_params`), so traders see a margin or fee change a day before it bites.
/// Lowering only the position / OI caps applies at once (it can't hurt open positions:
/// orders that shrink an over-cap position stay allowed). Every call replaces the queue;
/// sending the current values cancels it.
pub fn handle_set_risk_params(ctx: Context<SetRiskParams>, params: RiskParams) -> Result<()> {
    params.validate()?;
    let now = Clock::get()?.unix_timestamp;
    let mut p = ctx.accounts.perp.load_mut()?;
    require_keys_eq!(p.admin, ctx.accounts.admin.key(), ErrorCode::Unauthorized);
    if params.only_lowers_caps(&p) {
        params.apply(&mut p);
        p.pending_risk = PendingRisk::zeroed();
        msg!("risk caps set now; queue cleared");
    } else {
        p.pending_risk = params.queue(now + RISK_TIMELOCK_SECS);
        msg!("risk params queued until {}", now + RISK_TIMELOCK_SECS);
    }
    Ok(())
}

#[derive(Accounts)]
pub struct ApplyRiskParams<'info> {
    #[account(mut, seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
}

/// Permissionless: applies the queued risk params once the timelock has passed.
pub fn handle_apply_risk_params(ctx: Context<ApplyRiskParams>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let mut p = ctx.accounts.perp.load_mut()?;
    let q = p.pending_risk;
    require!(q.active == 1 && now >= q.effective_ts, ErrorCode::RiskChangeNotReady);
    let params = RiskParams::from_pending(&q);
    params.validate()?;
    params.apply(&mut p);
    p.pending_risk = PendingRisk::zeroed();
    msg!("risk params applied");
    Ok(())
}

// ---------------------------------------------- withdraw_protocol_fees ----

/// Protocol revenue from the perp: the protocol half of taker fees, tracked in
/// `Perp.protocol_fees` and held in the shared vault. Admin-only, capped at that
/// counter (so it can never reach trader collateral or the insurance fund), and
/// refused while the vault holds less than everything it owes.
#[derive(Accounts)]
pub struct WithdrawProtocolFees<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
    #[account(mut, seeds = [PERP_VAULT_SEED], bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = vault.mint)]
    pub destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_withdraw_protocol_fees(ctx: Context<WithdrawProtocolFees>, amount: u64) -> Result<()> {
    let (amount, bump) = {
        let mut p = ctx.accounts.perp.load_mut()?;
        require_keys_eq!(p.admin, ctx.accounts.admin.key(), ErrorCode::Unauthorized);
        let available = p.protocol_fees.max(0) as u64;
        let amount = if amount == 0 { available } else { amount };
        require!(amount > 0 && amount <= available, ErrorCode::WithdrawTooLarge);
        require!(ctx.accounts.vault.amount as i128 >= p.claims(), ErrorCode::VaultShort);
        p.protocol_fees -= amount as i64;
        (amount, p.bump)
    };
    let a = &ctx.accounts;
    let seeds: &[&[u8]] = &[PERP_SEED, &[bump]];
    token::transfer(
        CpiContext::new_with_signer(
            a.token_program.key(),
            Transfer { from: a.vault.to_account_info(), to: a.destination.to_account_info(), authority: a.perp.to_account_info() },
            &[seeds],
        ),
        amount,
    )?;
    msg!("withdrew {} perp protocol fees", amount);
    Ok(())
}

// ------------------------------------------------------- register_trader ----

#[derive(Accounts)]
pub struct RegisterTrader<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
}

pub fn handle_register_trader(ctx: Context<RegisterTrader>) -> Result<u16> {
    let mut p = ctx.accounts.perp.load_mut()?;
    let owner = ctx.accounts.owner.key();
    require!(!p.traders.iter().any(|t| t.owner == owner), ErrorCode::AccountMismatch);
    let slot = p.traders.iter().position(|t| t.owner == Pubkey::default()).ok_or(ErrorCode::BookFullOfTraders)?;
    let cum = p.cum_funding;
    p.traders[slot] = Trader { owner, funding_snapshot: cum, last_active_ts: Clock::get()?.unix_timestamp, ..Trader::zeroed() };
    p.trader_count += 1;
    msg!("trader slot {}", slot);
    Ok(slot as u16)
}

// ---------------------------------------------------------- close_trader ----

/// Frees a trader slot. The owner can always close their own flat slot; anyone
/// can close a flat slot with no orders that holds at most `SEAT_DUST_MICRO` or
/// hasn't had a fill in `SEAT_IDLE_SECS`, so the 48 seats can't be squatted.
/// Any balance goes back to the owner.
#[derive(Accounts)]
pub struct CloseTrader<'info> {
    pub caller: Signer<'info>,
    #[account(mut, seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
    #[account(mut, seeds = [PERP_VAULT_SEED], bump)]
    pub vault: Account<'info, TokenAccount>,
    /// The slot owner's token account for the collateral mint (checked in the handler).
    #[account(mut, token::mint = vault.mint)]
    pub owner_collateral: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_close_trader(ctx: Context<CloseTrader>, slot: u16) -> Result<()> {
    let (refund, bump) = {
        let mut p = ctx.accounts.perp.load_mut()?;
        let t = *p.trader(slot)?;
        require_keys_eq!(ctx.accounts.owner_collateral.owner, t.owner, ErrorCode::AccountMismatch);
        require!(t.position == 0 && t.open_bids == 0 && t.open_asks == 0 && t.quote == 0, ErrorCode::SeatInUse);
        require!(t.collateral >= 0, ErrorCode::SeatInUse);
        if ctx.accounts.caller.key() != t.owner {
            let idle = Clock::get()?.unix_timestamp - t.last_active_ts >= SEAT_IDLE_SECS;
            require!(t.collateral <= SEAT_DUST_MICRO || idle, ErrorCode::SeatInUse);
        }
        p.traders[slot as usize] = Trader::zeroed();
        p.trader_count -= 1;
        (t.collateral as u64, p.bump)
    };
    msg!("closed trader slot {}, refunded {}", slot, refund);
    if refund > 0 {
        let a = &ctx.accounts;
        let seeds: &[&[u8]] = &[PERP_SEED, &[bump]];
        token::transfer(
            CpiContext::new_with_signer(
                a.token_program.key(),
                Transfer { from: a.vault.to_account_info(), to: a.owner_collateral.to_account_info(), authority: a.perp.to_account_info() },
                &[seeds],
            ),
            refund,
        )?;
    }
    Ok(())
}

// ------------------------------------------------------ deposit/withdraw ----

#[derive(Accounts)]
pub struct MoveCollateral<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
    #[account(seeds = [INDEX_SEED], bump = index.bump)]
    pub index: Account<'info, FearIndex>,
    #[account(mut, seeds = [PERP_VAULT_SEED], bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = vault.mint, token::authority = owner)]
    pub user_collateral: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_deposit(ctx: Context<MoveCollateral>, slot: u16, amount: u64) -> Result<()> {
    require!(amount > 0, ErrorCode::InvalidOrder);
    {
        let mut p = ctx.accounts.perp.load_mut()?;
        owned_slot(&p, slot, &ctx.accounts.owner.key())?;
        let t = &mut p.traders[slot as usize];
        t.collateral = t.collateral.checked_add(amount as i64).ok_or(ErrorCode::MathOverflow)?;
    }
    let a = &ctx.accounts;
    token::transfer(
        CpiContext::new(
            a.token_program.key(),
            Transfer { from: a.user_collateral.to_account_info(), to: a.vault.to_account_info(), authority: a.owner.to_account_info() },
        ),
        amount,
    )
}

pub fn handle_withdraw(ctx: Context<MoveCollateral>, slot: u16, amount: u64) -> Result<()> {
    require!(amount > 0, ErrorCode::InvalidOrder);
    let risk = risk_ctx(&ctx.accounts.index)?;
    let bump = {
        let mut p = ctx.accounts.perp.load_mut()?;
        owned_slot(&p, slot, &ctx.accounts.owner.key())?;
        let s = slot as usize;
        p.accrue_funding(&risk);
        p.settle_funding(s);
        let t = p.traders[s];
        if risk.stale {
            // Without a fresh index we can only release funds of flat accounts.
            require!(t.position == 0 && t.open_bids == 0 && t.open_asks == 0, ErrorCode::IndexStale);
            require!(amount as i128 <= t.collateral as i128, ErrorCode::WithdrawTooLarge);
        } else {
            require!(amount as i128 <= p.free_collateral(s, risk.index_bps), ErrorCode::WithdrawTooLarge);
        }
        p.traders[s].collateral -= amount as i64;
        p.bump
    };
    let a = &ctx.accounts;
    let seeds: &[&[u8]] = &[PERP_SEED, &[bump]];
    token::transfer(
        CpiContext::new_with_signer(
            a.token_program.key(),
            Transfer { from: a.vault.to_account_info(), to: a.user_collateral.to_account_info(), authority: a.perp.to_account_info() },
            &[seeds],
        ),
        amount,
    )
}

// ------------------------------------------------------------- trading ----

#[derive(Accounts)]
pub struct Trade<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
    #[account(seeds = [INDEX_SEED], bump = index.bump)]
    pub index: Account<'info, FearIndex>,
}

pub fn handle_place_order(ctx: Context<Trade>, slot: u16, side: OrderSide, price_bps: u32, qty: u64, ioc: bool) -> Result<()> {
    let risk = risk_ctx(&ctx.accounts.index)?;
    let mut p = ctx.accounts.perp.load_mut()?;
    owned_slot(&p, slot, &ctx.accounts.owner.key())?;
    let r = p.place_order(slot, side, price_bps, qty, ioc, &risk)?;
    msg!("filled {} rested {} order {} fee {}", r.filled, r.rested, r.order_id, r.fee);
    Ok(())
}

pub fn handle_cancel_order(ctx: Context<Trade>, slot: u16, order_id: u64) -> Result<()> {
    let mut p = ctx.accounts.perp.load_mut()?;
    owned_slot(&p, slot, &ctx.accounts.owner.key())?;
    if order_id == 0 {
        p.cancel_all(slot);
        Ok(())
    } else {
        p.cancel_order(slot, order_id)
    }
}

/// Liquidator (`owner` of `liquidator_slot`) takes over an unhealthy position.
pub fn handle_liquidate(ctx: Context<Trade>, target_slot: u16, liquidator_slot: u16) -> Result<()> {
    let risk = risk_ctx(&ctx.accounts.index)?;
    let mut p = ctx.accounts.perp.load_mut()?;
    owned_slot(&p, liquidator_slot, &ctx.accounts.owner.key())?;
    let r = p.liquidate(target_slot, liquidator_slot, &risk)?;
    msg!("liquidated {} contracts, fee {}, insurance used {}, bad debt {}", r.contracts, r.fee, r.insurance_used, r.bad_debt);
    Ok(())
}

#[derive(Accounts)]
pub struct CrankFunding<'info> {
    #[account(mut, seeds = [PERP_SEED], bump)]
    pub perp: AccountLoader<'info, Perp>,
    #[account(seeds = [INDEX_SEED], bump = index.bump)]
    pub index: Account<'info, FearIndex>,
}

/// Permissionless: accrues funding so the rate tracks the book between trades.
pub fn handle_crank_funding(ctx: Context<CrankFunding>) -> Result<()> {
    let risk = risk_ctx(&ctx.accounts.index)?;
    let mut p = ctx.accounts.perp.load_mut()?;
    p.accrue_funding(&risk);
    Ok(())
}

// ------------------------------------------------------------- triggers ----

/// Owner sets take-profit / stop-loss levels on the FEAR30 EMA (0 = off).
pub fn handle_set_triggers(ctx: Context<Trade>, slot: u16, tp_bps: u32, sl_bps: u32) -> Result<()> {
    let risk = risk_ctx(&ctx.accounts.index)?;
    let mut p = ctx.accounts.perp.load_mut()?;
    owned_slot(&p, slot, &ctx.accounts.owner.key())?;
    p.set_triggers(slot, tp_bps, sl_bps, &risk)?;
    msg!("triggers slot {} tp {} sl {}", slot, tp_bps, sl_bps);
    Ok(())
}

/// Permissionless: closes a position whose TP or SL the EMA has reached.
pub fn handle_execute_trigger(ctx: Context<CrankFunding>, slot: u16) -> Result<()> {
    let risk = risk_ctx(&ctx.accounts.index)?;
    let mut p = ctx.accounts.perp.load_mut()?;
    let side = if p.trader(slot)?.position > 0 { "sell" } else { "buy" };
    let r = p.execute_trigger(slot, &risk)?;
    msg!("trigger slot {} {} filled {} fee {}", slot, side, r.filled, r.fee);
    Ok(())
}
