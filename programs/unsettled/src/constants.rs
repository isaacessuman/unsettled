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

/// Settling with the push feed account: its price must be from the first 60 s after
/// expiry (the push feed doesn't update often enough for a tighter window).
pub const RESOLVE_WINDOW_SECS: i64 = 60;
/// A price posted from Hermes (any receiver account other than the push feed) must be
/// from the first 2 s after expiry. Hermes serves signed prices for any past second, so
/// this can always be met, even long after expiry, and leaves the settler no real choice.
pub const POSTED_WINDOW_SECS: i64 = 2;
/// Pyth push oracle: owns the always-current sponsored feed account (shard 0).
pub const PYTH_PUSH_ORACLE_ID: Pubkey = pubkey!("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT");
/// Last resort (e.g. a Wormhole guardian-set change made old updates unpostable): after
/// this long any price published after expiry is accepted, so a ladder can never get stuck.
pub const FALLBACK_AFTER_SECS: i64 = 86_400;
/// Reject prices whose confidence interval is wider than 1/50 = 2% of price.
pub const MAX_CONF_DIVISOR: u64 = 50;
/// Largest accepted strike: $1,000,000 (keeps market names under 64 bytes).
pub const MAX_STRIKE_MICRO: u64 = 1_000_000 * 1_000_000;
/// Ladders expire at most a year out.
pub const MAX_EXPIRY_SECS: i64 = 366 * 86_400;

#[constant]
pub const INDEX_SEED: &[u8] = b"index";
/// Strikes between 50% and 98% of spot feed the index (unique implied-vol root, liquid wing).
pub const MIN_LADDER_STRIKE_RATIO: f64 = 0.50;
pub const MAX_LADDER_STRIKE_RATIO: f64 = 0.98;
/// Pools worth less than $5 are ignored: too cheap to push around.
pub const MIN_POOL_VALUE_MICRO: u64 = 5 * 1_000_000;
/// Ladders with under a day left are ignored: σ = v/√τ blows up near expiry, so a
/// near-dated pool is cheap leverage on the index.
pub const MIN_SECS_TO_EXPIRY: i64 = 86_400;
/// Spot used by the index must be at most this old.
pub const MAX_SPOT_AGE_SECS: i64 = 60;
/// Half-life of the smoothed FEAR30 that funding and liquidations will use.
pub const FEAR_EMA_HALF_LIFE_SECS: i64 = 900;
/// Longest gap credited to one EMA step, so one sample after a quiet spell can't dominate.
pub const MAX_EMA_STEP_SECS: i64 = 300;
/// Each sample is clamped to the previous EMA ± 25% before smoothing. With the step cap,
/// one update can move the EMA by at most ~5%, and a second update in the same slot by 0.
pub const EMA_SAMPLE_BAND_BPS: u32 = 2_500;
/// Ladder depth (which caps open interest) may grow at most 10% per index update, so
/// liquidity added and removed around a crank can't inflate the cap.
pub const MAX_DEPTH_GROWTH_BPS: u64 = 1_000;
/// At most two ladders bracket the 30-day point.
pub const MAX_INDEX_LADDERS: usize = 2;

// ------------------------------------------------------------------ perp ----

#[constant]
pub const PERP_SEED: &[u8] = b"perp";
#[constant]
pub const PERP_VAULT_SEED: &[u8] = b"perp_vault";
/// Trader slots in the single book account (Roster-style fixed slots).
pub const MAX_TRADERS: usize = 48;
/// Resting orders per side.
pub const MAX_ORDERS: usize = 32;
/// Fills per order instruction (compute bound).
pub const MAX_FILLS: usize = 8;
/// Contract size: each contract gains/loses this many micro-USDC per basis point
/// of FEAR30. At FEAR30 = 80.00% (8_000 bps) one contract is $0.80 notional.
pub const LOT_MICRO_PER_BP: i128 = 100;
/// Funding scaled to pico-USDC per contract for precision.
pub const FUNDING_SCALE: i128 = 1_000_000;
/// Funding closes the mark/index gap over one day.
pub const FUNDING_PERIOD_SECS: i128 = 86_400;
/// Longest funding step credited in one go (protects against long idle gaps).
pub const MAX_FUNDING_STEP_SECS: i64 = 3_600;
/// A triggered TP/SL closes with an IOC that accepts up to this much from the index.
pub const TRIGGER_SLIPPAGE_BPS: i128 = 500;
/// Mark used for funding is clamped to the index EMA ± 5% (at most 5% of notional a day).
pub const MARK_BAND_BPS: i128 = 500;
/// Smallest order that may rest on the book (≈ $80 notional at FEAR30 80): filling all
/// 32 slots of a side then ties up real margin instead of pennies.
pub const MIN_RESTING_QTY: u64 = 100;
/// A flat trader slot with no orders and at most this much collateral can be closed by
/// anyone (the balance goes back to its owner), so idle seats can't be squatted.
pub const SEAT_DUST_MICRO: i64 = 10 * 1_000_000;
/// A flat slot with no orders and no fill for this long can be closed by anyone, whatever
/// it holds (refunded to the owner), so parking $10.01 in each seat doesn't hold them.
pub const SEAT_IDLE_SECS: i64 = 7 * 86_400;
/// Liquidation closes just enough to bring the account back to initial margin, unless
/// what would remain is worth less than this; then it closes everything.
pub const LIQ_MIN_REMAINING_MICRO: i128 = 50 * 1_000_000;
/// Risk parameter changes wait this long before anyone can apply them (lowering the
/// position / open-interest caps is immediate).
pub const RISK_TIMELOCK_SECS: i64 = 86_400;
/// Orders must be within ± 50% of the index EMA (fat-finger guard).
pub const ORDER_BAND_BPS: i128 = 5_000;
/// The index is stale (perp goes reduce-only) when not updated for this long.
pub const INDEX_STALE_SECS: i64 = 1_800;
pub const BPS: i128 = 10_000;
