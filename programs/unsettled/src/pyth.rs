//! Minimal reader for Pyth `PriceUpdateV2` accounts (pyth-solana-receiver).
//! Parsed by hand to avoid pinning the receiver SDK's Solana/Anchor versions.
//!
//! Layout (Borsh):
//!   [0..8)   discriminator
//!   [8..40)  write_authority
//!   [40]     verification level: 0 = Partial{num_signatures: u8}, 1 = Full
//!   then     PriceFeedMessage { feed_id [32], price i64, conf u64, exponent i32,
//!                              publish_time i64, prev_publish_time i64,
//!                              ema_price i64, ema_conf u64 }
//!   then     posted_slot u64
use anchor_lang::prelude::*;

use crate::{constants::PYTH_RECEIVER_ID, error::ErrorCode};

pub const PRICE_UPDATE_V2_DISCRIMINATOR: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PythPrice {
    pub feed_id: [u8; 32],
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
}

impl PythPrice {
    /// Price converted to micro-USD (6 decimals).
    pub fn price_micro(&self) -> Result<u64> {
        require!(self.price > 0, ErrorCode::InvalidPrice);
        let shift = self.exponent + 6;
        let p = self.price as u128;
        let v = if shift >= 0 {
            require!(shift <= 12, ErrorCode::InvalidPrice);
            p.checked_mul(10u128.pow(shift as u32)).ok_or(ErrorCode::InvalidPrice)?
        } else {
            require!(shift >= -18, ErrorCode::InvalidPrice);
            p / 10u128.pow((-shift) as u32)
        };
        u64::try_from(v).map_err(|_| error!(ErrorCode::InvalidPrice))
    }
}

pub fn read_price_update(account: &AccountInfo) -> Result<PythPrice> {
    require_keys_eq!(*account.owner, PYTH_RECEIVER_ID, ErrorCode::InvalidPriceAccount);
    let data = account.try_borrow_data()?;
    parse_price_update(&data)
}

pub fn parse_price_update(data: &[u8]) -> Result<PythPrice> {
    require!(data.len() >= 42, ErrorCode::InvalidPriceAccount);
    require!(data[..8] == PRICE_UPDATE_V2_DISCRIMINATOR, ErrorCode::InvalidPriceAccount);
    // Only fully verified updates (all Wormhole guardian signatures checked).
    require!(data[40] == 1, ErrorCode::PriceNotFullyVerified);
    let o = 41;
    require!(data.len() >= o + 32 + 8 + 8 + 4 + 8, ErrorCode::InvalidPriceAccount);
    let mut feed_id = [0u8; 32];
    feed_id.copy_from_slice(&data[o..o + 32]);
    let rd8 = |at: usize| -> [u8; 8] { data[at..at + 8].try_into().unwrap() };
    let price = i64::from_le_bytes(rd8(o + 32));
    let conf = u64::from_le_bytes(rd8(o + 40));
    let exponent = i32::from_le_bytes(data[o + 48..o + 52].try_into().unwrap());
    let publish_time = i64::from_le_bytes(rd8(o + 52));
    Ok(PythPrice { feed_id, price, conf, exponent, publish_time })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_exponents() {
        let mut p = PythPrice { feed_id: [0; 32], price: 7_339_387_012, conf: 1, exponent: -8, publish_time: 0 };
        assert_eq!(p.price_micro().unwrap(), 73_393_870);
        p.exponent = -6;
        assert_eq!(p.price_micro().unwrap(), 7_339_387_012);
        p.price = 73;
        p.exponent = 0;
        assert_eq!(p.price_micro().unwrap(), 73_000_000);
    }
}
