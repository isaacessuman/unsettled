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
}
