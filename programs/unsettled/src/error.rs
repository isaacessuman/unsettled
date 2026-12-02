use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("Only the admin can do this")]
    Unauthorized,
    #[msg("Strikes must be 1-8 positive values in ascending order")]
    InvalidStrikes,
    #[msg("Expiry must be at least 5 minutes in the future")]
    InvalidExpiry,
    #[msg("Strike index out of range")]
    InvalidStrikeIndex,
    #[msg("A market already exists for this strike")]
    MarketAlreadyCreated,
    #[msg("No market has been created for this strike")]
    MarketNotCreated,
    #[msg("Account does not match the expected address")]
    AccountMismatch,
    #[msg("Ladder has not expired yet")]
    NotExpired,
    #[msg("This strike is already resolved")]
    AlreadyResolved,
    #[msg("Price account is not a valid Pyth PriceUpdateV2")]
    InvalidPriceAccount,
    #[msg("Pyth update is not fully verified")]
    PriceNotFullyVerified,
    #[msg("Pyth update is for a different price feed")]
    WrongPriceFeed,
    #[msg("Pyth price was not published inside the settlement window")]
    PriceOutsideWindow,
    #[msg("Pyth confidence interval is too wide")]
    PriceTooUncertain,
    #[msg("Pyth price is not positive or has an unsupported exponent")]
    InvalidPrice,
    #[msg("Market name is too long")]
    NameTooLong,
    #[msg("Pyth spot price is too old")]
    StaleSpot,
    #[msg("Pass 1 or 2 ladders, each followed by its created markets in strike order")]
    BadIndexAccounts,
    #[msg("No ladder strike produced a usable implied volatility")]
    NoUsableQuotes,
    #[msg("Trader slot is empty or out of range")]
    InvalidTraderSlot,
    #[msg("All trader slots are taken")]
    BookFullOfTraders,
    #[msg("Order must have positive size and price")]
    InvalidOrder,
    #[msg("Order price is too far from FEAR30")]
    PriceOutsideBand,
    #[msg("FEAR30 is stale: only reduce-only IOC orders are allowed")]
    ReduceOnly,
    #[msg("FEAR30 is stale")]
    IndexStale,
    #[msg("Not enough margin")]
    InsufficientMargin,
    #[msg("Position would exceed the per-trader cap")]
    PositionTooLarge,
    #[msg("Open interest would exceed what the FEAR30 ladders can safely back")]
    OpenInterestCap,
    #[msg("No free order slot on this side of the book")]
    BookFull,
    #[msg("Order not found")]
    OrderNotFound,
    #[msg("Account is above maintenance margin")]
    NotLiquidatable,
    #[msg("Amount exceeds free collateral")]
    WithdrawTooLarge,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Invalid risk parameters")]
    InvalidRiskParams,
    #[msg("No open position")]
    NoPosition,
    #[msg("Take-profit must be past the index in your favour, stop-loss against it")]
    InvalidTrigger,
    #[msg("Neither take-profit nor stop-loss has been reached")]
    NotTriggered,
    #[msg("Nothing on the book within the trigger slippage")]
    NoLiquidity,
    #[msg("The vault holds less than it owes; fees stay put until it is whole")]
    VaultShort,
    #[msg("This seat is in use (position, orders, or over $10 with a fill in the last 7 days); only its owner can close it")]
    SeatInUse,
    #[msg("Limit orders that don't fill right away need at least 100 contracts")]
    OrderTooSmall,
    #[msg("No queued risk change is ready to apply yet")]
    RiskChangeNotReady,
    #[msg("Only the program's upgrade authority can initialize the config")]
    NotUpgradeAuthority,
}
