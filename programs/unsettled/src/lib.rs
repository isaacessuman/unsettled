pub mod constants;
pub mod error;
pub mod fear;
pub mod feed;
pub mod instructions;
pub mod perp;
pub mod pm_amm;
pub mod pyth;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("9oLrCa8tzE6pM56MH28ap98u3EMN19niPGGULgHYnwxf");

#[program]
pub mod unsettled {
    use super::*;

    pub fn initialize_config(ctx: Context<InitializeConfig>, price_feed_id: [u8; 32]) -> Result<()> {
        instructions::initialize_config::handle_initialize_config(ctx, price_feed_id)
    }

    pub fn create_ladder(ctx: Context<CreateLadder>, expiry_ts: i64, strikes: Vec<u64>) -> Result<()> {
        instructions::create_ladder::handle_create_ladder(ctx, expiry_ts, strikes)
    }

    pub fn create_ladder_market(
        ctx: Context<CreateLadderMarket>,
        strike_index: u8,
        market_id: u64,
        initial_price_bps: u16,
    ) -> Result<()> {
        instructions::create_ladder_market::handle_create_ladder_market(ctx, strike_index, market_id, initial_price_bps)
    }

    pub fn resolve_ladder_market(ctx: Context<ResolveLadderMarket>, strike_index: u8) -> Result<()> {
        instructions::resolve_ladder_market::handle_resolve_ladder_market(ctx, strike_index)
    }

    pub fn update_index<'info>(ctx: Context<'info, UpdateIndex<'info>>, ladder_count: u8) -> Result<()> {
        instructions::update_index::handle_update_index(ctx, ladder_count)
    }

    // ---------------------------------------------------------- FEAR30 perp

    pub fn init_perp(ctx: Context<InitPerp>, params: RiskParams) -> Result<()> {
        instructions::perp_ix::handle_init_perp(ctx, params)
    }

    pub fn set_risk_params(ctx: Context<SetRiskParams>, params: RiskParams) -> Result<()> {
        instructions::perp_ix::handle_set_risk_params(ctx, params)
    }

    pub fn apply_risk_params(ctx: Context<ApplyRiskParams>) -> Result<()> {
        instructions::perp_ix::handle_apply_risk_params(ctx)
    }

    pub fn register_trader(ctx: Context<RegisterTrader>) -> Result<u16> {
        instructions::perp_ix::handle_register_trader(ctx)
    }

    /// Free a flat trader slot (owner any time; anyone if it holds ≤ $10). Balance goes to the owner.
    pub fn close_trader(ctx: Context<CloseTrader>, slot: u16) -> Result<()> {
        instructions::perp_ix::handle_close_trader(ctx, slot)
    }

    pub fn deposit(ctx: Context<MoveCollateral>, slot: u16, amount: u64) -> Result<()> {
        instructions::perp_ix::handle_deposit(ctx, slot, amount)
    }

    pub fn withdraw(ctx: Context<MoveCollateral>, slot: u16, amount: u64) -> Result<()> {
        instructions::perp_ix::handle_withdraw(ctx, slot, amount)
    }

    pub fn place_order(ctx: Context<Trade>, slot: u16, side: perp::OrderSide, price_bps: u32, qty: u64, ioc: bool) -> Result<()> {
        instructions::perp_ix::handle_place_order(ctx, slot, side, price_bps, qty, ioc)
    }

    /// `order_id = 0` cancels all of the trader's orders.
    pub fn cancel_order(ctx: Context<Trade>, slot: u16, order_id: u64) -> Result<()> {
        instructions::perp_ix::handle_cancel_order(ctx, slot, order_id)
    }

    pub fn liquidate(ctx: Context<Trade>, target_slot: u16, liquidator_slot: u16) -> Result<()> {
        instructions::perp_ix::handle_liquidate(ctx, target_slot, liquidator_slot)
    }

    pub fn crank_funding(ctx: Context<CrankFunding>) -> Result<()> {
        instructions::perp_ix::handle_crank_funding(ctx)
    }

    /// Take-profit / stop-loss on the FEAR30 EMA for the caller's position (0 = off).
    pub fn set_triggers(ctx: Context<Trade>, slot: u16, tp_bps: u32, sl_bps: u32) -> Result<()> {
        instructions::perp_ix::handle_set_triggers(ctx, slot, tp_bps, sl_bps)
    }

    /// Permissionless: closes a position whose take-profit or stop-loss has been reached.
    pub fn execute_trigger(ctx: Context<CrankFunding>, slot: u16) -> Result<()> {
        instructions::perp_ix::handle_execute_trigger(ctx, slot)
    }

    /// Admin: withdraw the perp's protocol share of taker fees (never collateral or insurance). `0` = all.
    pub fn withdraw_protocol_fees(ctx: Context<WithdrawProtocolFees>, amount: u64) -> Result<()> {
        instructions::perp_ix::handle_withdraw_protocol_fees(ctx, amount)
    }

    /// Admin: move ladder creator fees (protocol revenue) out of the wallet PDA's USDC account.
    pub fn sweep_fees(ctx: Context<SweepFees>, amount: u64) -> Result<()> {
        instructions::sweep_fees::handle_sweep_fees(ctx, amount)
    }
}
