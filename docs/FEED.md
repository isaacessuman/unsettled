# FEAR30 feed

FEAR30 is SOL's 30-day implied volatility, read from PREDICT pm-AMM ladder markets and priced against Pyth SOL/USD. Unsettled keeps it on-chain in one account. Anyone can read it for free, with no key, no CPI and no fee.

Example uses:
- **Lending:** lower loan-to-value when implied volatility spikes, before the price moves.
- **AMMs and vaults:** widen fees or ranges when the market expects big moves.
- **Dashboards and bots:** a single, verifiable "how scared is the market" number.

| | |
|---|---|
| Program | `9oLrCa8tzE6pM56MH28ap98u3EMN19niPGGULgHYnwxf` |
| Index account | PDA of seed `"index"` under the program (`E3Ei4bXk9UtPsgNNhY5Pootw8TRF77ct1pDctmMxapoa`) |
| Units | basis points of annualised volatility: `8_000` = 80% |
| Update | permissionless `update_index`; the Unsettled keeper calls it every few minutes |
| Stale after | 30 minutes (`1_800` s). The perp itself goes reduce-only past this |

## Which number to use

- `fear30_ema_bps`: a 15-minute half-life average. It's steadier and harder to push around with one trade. Use it for anything that moves money.
- `fear30_bps`: the latest raw reading.
- `depth_micro`: how many USDC sit in the pools behind the reading. A thin reading deserves less trust; the perp caps its own open interest from this.

## From a Solana program (Rust)

Add the crate with the `cpi` feature, so it has no entrypoint of its own:

```toml
unsettled = { git = "https://github.com/isaacessuman/unsettled", features = ["cpi"] }
```

Pass the index account in and read it:

```rust
use anchor_lang::prelude::*;

#[derive(Accounts)]
pub struct Borrow<'info> {
    /// CHECK: verified by unsettled::feed::read_fear30 (owner, address, discriminator)
    pub fear_index: UncheckedAccount<'info>,
    // ...
}

pub fn borrow(ctx: Context<Borrow>, amount: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let fear = unsettled::feed::read_fear30(&ctx.accounts.fear_index, now, 1_800)?;
    let max_ltv_bps: u64 = if fear.ema_bps > 12_000 { 5_000 } else { 7_000 };
    // ...
    Ok(())
}
```

`read_fear30` refuses an account with the wrong owner, address or type, an index that has never been updated, and a reading older than `max_age_secs`. Source and tests: [`programs/unsettled/src/feed.rs`](../programs/unsettled/src/feed.rs).

## From TypeScript

```ts
import { Connection, PublicKey } from "@solana/web3.js";

const INDEX = new PublicKey("E3Ei4bXk9UtPsgNNhY5Pootw8TRF77ct1pDctmMxapoa");
const info = await new Connection("https://api.mainnet-beta.solana.com").getAccountInfo(INDEX);
const d = info!.data; // Borsh, after the 8-byte Anchor discriminator
const fear30 = d.readUInt32LE(8) / 100; // %
const ema = d.readUInt32LE(12) / 100; // %
const updatedAt = Number(d.readBigInt64LE(24));
```

| Offset | Field | Type |
|---|---|---|
| 0 | discriminator | `[u8; 8]` |
| 8 | `fear30_bps` | `u32` |
| 12 | `fear30_ema_bps` | `u32` |
| 16 | `spot_micro` (Pyth SOL/USD, micro-USD) | `u64` |
| 24 | `updated_ts` | `i64` |
| 32 | `ladder_ids` | `[u32; 2]` |
| 40 | `ladder_vol_bps` | `[u32; 2]` |
| 48 | `ladders_used` | `u8` |
| 49 | `strikes_used` | `u8` |
| 50 | `update_count` | `u64` |
| 58 | `depth_micro` | `u64` |
| 66 | `bump` | `u8` |

## Over HTTP

`GET /api/fear30` on the Unsettled app returns the same reading as JSON, refreshed every 10 seconds, with CORS open:

```json
{ "fear30": 82.48, "fear30Ema": 84.19, "solUsd": 73.55, "updatedAt": 1796175257, "ageSecs": 2, "stale": false, "depthUsd": 4074.3, "account": "E3Ei4b…", "program": "9oLrCa…" }
```

More endpoints (history, crash odds by strike, the perp's book) are listed on the app's `/developers` page. All are free, keyless and limited to 60 requests a minute per IP.

The HTTP endpoint is a convenience. For anything that moves money, read the account itself.
