//! Hand-built CPIs into PREDICT pm-AMM. Discriminators and account order come
//! from `idls/pm_amm.json` (@pm-amm/sdk 0.2.0).
use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};

use crate::constants::PM_AMM_ID;

const IX_INITIALIZE_MARKET: [u8; 8] = [35, 35, 189, 193, 155, 48, 170, 203];
const IX_RESOLVE_MARKET: [u8; 8] = [155, 23, 80, 173, 46, 74, 23, 239];

pub const MARKET_SEED: &[u8] = b"market";

pub fn market_pda(market_id: u64) -> Pubkey {
    Pubkey::find_program_address(&[MARKET_SEED, &market_id.to_le_bytes()], &PM_AMM_ID).0
}

#[derive(AnchorSerialize)]
struct InitializeMarketArgs {
    market_id: u64,
    end_ts: i64,
    name: String,
    initial_price_bps: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, AnchorSerialize, AnchorDeserialize)]
pub enum Side {
    Yes,
    No,
}

/// Accounts for `initialize_market`, in IDL order.
pub struct InitializeMarketAccounts<'a, 'info> {
    pub authority: &'a AccountInfo<'info>,
    pub market: &'a AccountInfo<'info>,
    pub collateral_mint: &'a AccountInfo<'info>,
    pub yes_mint: &'a AccountInfo<'info>,
    pub no_mint: &'a AccountInfo<'info>,
    pub vault: &'a AccountInfo<'info>,
    pub yes_metadata: &'a AccountInfo<'info>,
    pub no_metadata: &'a AccountInfo<'info>,
    pub token_metadata_program: &'a AccountInfo<'info>,
    pub system_program: &'a AccountInfo<'info>,
    pub token_program: &'a AccountInfo<'info>,
    pub rent: &'a AccountInfo<'info>,
    pub pm_amm_program: &'a AccountInfo<'info>,
}

pub fn initialize_market(
    a: InitializeMarketAccounts,
    market_id: u64,
    end_ts: i64,
    name: String,
    initial_price_bps: u16,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut data = IX_INITIALIZE_MARKET.to_vec();
    InitializeMarketArgs { market_id, end_ts, name, initial_price_bps }.serialize(&mut data)?;
    let ix = Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![
            AccountMeta::new(a.authority.key(), true),
            AccountMeta::new(a.market.key(), false),
            AccountMeta::new_readonly(a.collateral_mint.key(), false),
            AccountMeta::new(a.yes_mint.key(), false),
            AccountMeta::new(a.no_mint.key(), false),
            AccountMeta::new(a.vault.key(), false),
            AccountMeta::new(a.yes_metadata.key(), false),
            AccountMeta::new(a.no_metadata.key(), false),
            AccountMeta::new_readonly(a.token_metadata_program.key(), false),
            AccountMeta::new_readonly(a.system_program.key(), false),
            AccountMeta::new_readonly(a.token_program.key(), false),
            AccountMeta::new_readonly(a.rent.key(), false),
        ],
        data,
    };
    invoke_signed(
        &ix,
        &[
            a.authority.clone(),
            a.market.clone(),
            a.collateral_mint.clone(),
            a.yes_mint.clone(),
            a.no_mint.clone(),
            a.vault.clone(),
            a.yes_metadata.clone(),
            a.no_metadata.clone(),
            a.token_metadata_program.clone(),
            a.system_program.clone(),
            a.token_program.clone(),
            a.rent.clone(),
            a.pm_amm_program.clone(),
        ],
        signer_seeds,
    )?;
    Ok(())
}

pub fn resolve_market<'info>(
    authority: &AccountInfo<'info>,
    market: &AccountInfo<'info>,
    pm_amm_program: &AccountInfo<'info>,
    side: Side,
    signer_seeds: &[&[&[u8]]],
) -> Result<()> {
    let mut data = IX_RESOLVE_MARKET.to_vec();
    side.serialize(&mut data)?;
    let ix = Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![
            AccountMeta::new_readonly(authority.key(), true),
            AccountMeta::new(market.key(), false),
        ],
        data,
    };
    invoke_signed(&ix, &[authority.clone(), market.clone(), pm_amm_program.clone()], signer_seeds)?;
    Ok(())
}

/// "SOL below $72.50 on 2026-12-31 00:00 UTC". Always well under pm-AMM's 64-byte limit.
pub fn market_name(strike_micro: u64, expiry_ts: i64) -> String {
    let dollars = strike_micro / 1_000_000;
    let cents = (strike_micro % 1_000_000) / 10_000;
    let (y, m, d) = civil_from_days(expiry_ts.div_euclid(86_400));
    let secs = expiry_ts.rem_euclid(86_400);
    format!(
        "SOL below ${}.{:02} on {:04}-{:02}-{:02} {:02}:{:02} UTC",
        dollars, cents, y, m, d, secs / 3600, (secs % 3600) / 60
    )
}

/// Days since 1970-01-01 to (year, month, day). Howard Hinnant's algorithm.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    (y, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_name() {
        // 2026-12-31 00:00:00 UTC
        assert_eq!(market_name(72_500_000, 1_798_675_200), "SOL below $72.50 on 2026-12-31 00:00 UTC");
        assert_eq!(market_name(1_000_000_000, 951_782_400), "SOL below $1000.00 on 2000-02-29 00:00 UTC");
        assert!(market_name(crate::constants::MAX_STRIKE_MICRO, 253_402_300_799).len() <= 64);
    }
}
