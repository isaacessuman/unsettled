pub mod constants;
pub mod error;
pub mod fear;
pub mod instructions;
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
}
