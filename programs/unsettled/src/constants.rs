use anchor_lang::prelude::*;

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";
#[constant]
pub const WALLET_SEED: &[u8] = b"wallet";
#[constant]
pub const LADDER_SEED: &[u8] = b"ladder";

/// PREDICT pm-AMM (same id on devnet and mainnet).
pub const PM_AMM_ID: Pubkey = pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/// Metaplex Token Metadata, used by pm-AMM for YES/NO token metadata.
pub const MPL_TOKEN_METADATA_ID: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
/// Pyth Solana Receiver: owner of every PriceUpdateV2 account.
pub const PYTH_RECEIVER_ID: Pubkey = pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");

/// Max strikes per ladder.
pub const MAX_STRIKES: usize = 8;
/// pm-AMM requires markets to last at least 5 minutes.
pub const MIN_MARKET_SECS: i64 = 300;

/// A settlement price must be published within this many seconds after expiry.
pub const RESOLVE_WINDOW_SECS: i64 = 120;
/// If nobody resolved inside the window, after this long any price published
/// after expiry (and before `now`) is accepted, so a ladder can never get stuck.
pub const FALLBACK_AFTER_SECS: i64 = 3_600;
/// Reject prices whose confidence interval is wider than 1/50 = 2% of price.
pub const MAX_CONF_DIVISOR: u64 = 50;
/// Largest accepted strike: $1,000,000 (keeps market names under 64 bytes).
pub const MAX_STRIKE_MICRO: u64 = 1_000_000 * 1_000_000;
/// Ladders expire at most a year out.
pub const MAX_EXPIRY_SECS: i64 = 366 * 86_400;
