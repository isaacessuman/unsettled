# Unsettled

Insurance for when Solana goes wild.

Unsettled is a fully on-chain perpetual on SOL 30-day implied volatility (**FEAR30**).
The index is read from a ladder of PREDICT pm-AMM "SOL below $K on date T" markets and
settled by Pyth. Solana LPs are short volatility; one tap on **Hedge my LP** offsets that.

Built for the Solana Foundation Perps & Prediction Markets hackathon (Dec 2026).
Full design and build log: [docs/DESIGN.md](docs/DESIGN.md).

**Live demo (Solana devnet, test funds only): https://unsettled-fear30.netlify.app**
Connect a wallet (or sign in with email) and press **Get test USDC + SOL** in the wallet menu.

| Devnet | Address |
|---|---|
| Unsettled program | `9oLrCa8tzE6pM56MH28ap98u3EMN19niPGGULgHYnwxf` |
| PREDICT pm-AMM (same ID on devnet and mainnet) | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| Pyth SOL/USD push feed (live on devnet) | `7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE` |
| Test USDC (our mint; the faucet mints it) | `EZTq66PppnvqWzAggFMFzf4fWUQfjLubVWEeYDSJ1s2y` |

On devnet SOL's price is real (Pyth), but nobody else trades our ladder pools, so the keeper
keeps them priced at Volmex SVIV as SOL moves. That means FEAR30 on devnet tracks SVIV by
construction; on mainnet it would come from real traders. Everything else (index math,
settlement from Pyth, the perp, margin, liquidations, TP/SL, Crash cover) runs exactly as it would on mainnet.

## The problem

1. **Solana LPs are short volatility and can't hedge it.** An AMM LP position behaves like a
   short straddle (Milionis, Moallemi, Roughgarden, *LVR*). On Solana you can sell volatility,
   but nothing lets you simply buy it. Volmex's SVIV measures it; no venue trades it.
2. **Solana's open prediction-market engine has no oracle settlement.** PREDICT's pm-AMM
   resolves markets by their creator, which its own docs list as a known limitation.

## How it works

```
 Pyth SOL/USD ──────────────────────────────┐
                                            ▼
 pm-AMM ladder ("SOL below $K on T") ──► update_index ──► FEAR30 (EMA)
        ▲                                                   │
        │ CPI create / resolve (PDA authority)              ▼
 resolve_ladder_market (permissionless, Pyth)   order-book perp: limit / IOC, funding,
                                                isolated margin, liquidations, TP/SL
```

- **Index.** Each ladder market prices Pr(SOL_T < K). Inverting the lognormal model
  (`P = Φ(d)`) gives the implied vol per market; total variance is interpolated to a
  constant 30 days. The math runs on-chain (fixed-point Φ / Φ⁻¹, about 92k CU for 8 markets).
- **Resolution.** Anyone can resolve an expired ladder market with a Pyth `PriceUpdateV2`
  (feed id, publish-time window and confidence checked). The ladder authority is a program
  PDA, so nobody, including us, decides outcomes.
- **Perp.** One zero-copy account: 48 trader slots, a 32+32 order book with price-time
  priority, self-trade prevention, continuous funding toward the index, and take-profit /
  stop-loss stored on-chain and executed permissionlessly.
- **Crash cover.** Buy "SOL below $K on date T" (or "stays above") straight on the ladder
  markets: pay a few dollars, get $1 per contract if you're right, sell back any time, claim
  after Pyth settles. Every trade is a real pm-AMM swap that pays pm-AMM's fee (half to the
  PREDICT DAO, half to Unsettled as market creator) and deepens the pools FEAR30 reads.
  Two-strike bundles are built from the same ladder: **Big move** (pays if SOL breaks out
  either way) and **Range** (pays most if SOL stays between two prices).
- **Blinks.** Any Crash cover strike is a Solana Action: share the `/cover` link and anyone can
  buy it from a Blink client (wallets, X, dial.to) without visiting the site.
- **FEAR30 as a public feed.** Other Solana programs can read the index for free with
  `unsettled::feed::read_fear30`, which checks owner, address and freshness; also served as
  JSON at `/api/fear30`. See [docs/FEED.md](docs/FEED.md).
- **Free public API.** No key, CORS open, 60 requests a minute per IP: `/api/fear30`,
  `/api/fear30/history`, `/api/ladders` (SOL crash odds by strike and date) and `/api/perp`
  (book, funding, open interest). Documented on the app's `/developers` page.
- **Hedge my LP.** Enter your LP value and range; the app sizes a long FEAR30 position
  that offsets the position's sensitivity to volatility, and opens it in one tap.

## Safety

- Isolated margin; 3x max leverage; per-trader position cap.
- Margin and liquidation use the FEAR30 **EMA**, never a single reading.
- **Open interest capped by ladder depth**: a thin ladder means a small perp, automatically.
- **Oracle-free exit**: if FEAR30 goes stale for 30 min the perp turns reduce-only, and
  positions can still be closed with no oracle.
- Liquidation deficits are paid by insurance, then recorded as `bad_debt`, never hidden.
- FEAR30 resists manipulation: each new reading can move the average at most 25% of the gap per
  5 minutes, ladders inside a day of expiry are ignored, and reported depth moves at most 10% per 5 minutes.
- Funding uses the book mid only when both sides exist (else the index), clamped to index ±5%.
  Limit orders under 100 contracts are refused and partly filled orders under 100 leave the book, so it can't be filled with dust.
- Seats can't be squatted: anyone can free a flat seat holding ≤ $10, or one with no fill for 7 days (the balance goes back to its owner).
- Settlement uses the exact expiry price: the keeper posts the Hermes update for the expiry second (accepted only from the first 2 s); the push feed account gets 60 s; after 24 h a fresh push price settles any stuck ladder, so nobody can pick a convenient price.
- Liquidation is partial: just enough is taken to restore initial margin (all of it when under $50 would remain), and liquidators are always paid, from insurance if needed.
- Orders that only shrink a position need non-negative equity, not initial margin, so you can always cut risk.
- Risk-parameter changes are timelocked 24 h and shown in the app and `/api/perp`; only lowering caps is immediate. `initialize_config` requires the program's upgrade authority, so the deploy can't be front-run.
- A randomized invariant test (20 seeds × 1,500 ops) checks after every step that positions
  net to zero and the vault covers every claim. `/proof` runs the same solvency check live.
- Inherited risks, stated plainly: pm-AMM is unaudited and has a single-key upgrade authority.

## Why Solana

Pyth prices land every slot; cranks, funding and liquidations cost fractions of a cent; and
pm-AMM is a Solana-native prediction-market engine whose Gaussian pricing maps directly onto
an implied-vol inversion. Unsettled adds the oracle settlement pm-AMM was missing.

## Why pm-AMM

FEAR30 is only as good as the prices it reads. We need a continuous, always-quoted
probability for "SOL below $K on date T" at several strikes and dates, from day one,
with no market makers of our own. pm-AMM is the only design that gives us that.

| Alternative | Why it doesn't work for a volatility index |
|---|---|
| **Order book** | Far-from-the-money strikes sit empty or with a wide spread most of the time. An empty book has no price, so no implied vol. |
| **LMSR** | Needs a subsidy pool sized up front, and its liquidity doesn't change as expiry approaches, so prices near expiry are either too jumpy or too expensive to correct. |
| **Constant-product AMM** | Liquidity is spread over prices that never matter, and LPs lose more and more to informed traders as expiry nears (LVR grows), so they leave right when the price matters most. |
| **Parimutuel** | No tradable price until settlement. Nothing to read an index from. |

What pm-AMM makes possible:

- **Its price is a Gaussian probability.** `P = Φ((y − x) / L_eff)`. A lognormal model of SOL
  gives `P = Φ(d)`, so implied vol comes out of the pool reserves with one Φ⁻¹ and a
  quadratic, computed on-chain in the same transaction. No off-chain quotes.
- **Liquidity tightens with time** (`L_eff = L₀·√(T − t)`), keeping LP losses even over the
  market's life. Ladder pools stay quoted until expiry, so the index never goes dark.
- **A pool from t = 0.** Every strike has a price the moment we create it. That's what lets
  one program spin up a full ladder (and The Roll's 6-minute ladder) on its own.
- **The integration goes both ways.** Unsettled creates and resolves pm-AMM markets via
  CPI with a program-owned authority, sells their outcome tokens to users as Crash cover,
  reads their reserves for the index, sizes the perp's
  open-interest cap from their depth, and earns their creator fee. In return pm-AMM gets
  what its docs list as missing: permissionless resolution from Pyth instead of a
  creator's word.

## Built during the hackathon

Everything in this repo was written from Dec 1, 2026: the Anchor program, the web app,
the keeper and the tests. Only the design notes in `docs/DESIGN.md` predate it (prep,
allowed by the rules). Open-source components used unmodified: PREDICT pm-AMM (via CPI),
Pyth receiver accounts, Anchor, Turnkey's wallet kit, wallet-adapter.

## What's real

| | Status |
|---|---|
| Anchor program: ladder, index, resolver, perp, TP/SL, fee withdrawal | Real, tested (46 tests: unit, LiteSVM against mainnet pm-AMM bytecode, invariants) |
| Web app: trade, Hedge my LP, FEAR30 chart vs Volmex SVIV, The Roll, `/proof`, Learn tutorial, arcade | Real; live on devnet (Netlify), keeper on Railway; also runs on a local Surfpool mainnet fork |
| Crash cover: buy, sell and claim on our pm-AMM ladder markets, plus Big move and Range bundles | Real |
| Crash cover as Blinks (`/actions.json`, `/api/actions/cover`) | Real; tested end to end on the fork. Unfurling on X needs the live domain registered with Dialect |
| FEAR30 public feed (`unsettled::feed`, `/api/fear30`, [docs/FEED.md](docs/FEED.md)) | Real, tested |
| Public API (`/api/fear30/history`, `/api/ladders`, `/api/perp`, `/developers`) | Real |
| Gasless trading (`/api/sponsor` pays fees for Unsettled transactions and trades on our pm-AMM markets) | Real |
| Email and passkey login (Turnkey embedded wallets), with add funds (address + QR), send USDC, key export | Real |
| Card and bank on/off-ramp for email users ([docs/FUNDING.md](docs/FUNDING.md)) | Built; needs Coinbase/MoonPay enabled in Turnkey |
| Protocol revenue: half of perp taker fees + pm-AMM creator fees, withdrawable by the admin (`withdraw_protocol_fees`, `sweep_fees`) and never from trader collateral or insurance | Real |
| Devnet deployment | Live; `scripts/journey-devnet.cjs` passes 8/8 (seat, deposit, long, close, withdraw, cover buy/sell) |
| Mainnet deployment | Not deployed (the program reads its collateral mint and Pyth feed from config, so mainnet is a config change) |

## Run it locally

```bash
./scripts/surfnet.sh     # mainnet fork on localhost:8899 (pm-AMM + Pyth available)
anchor build
cargo test --release     # LiteSVM tests against the real mainnet pm-AMM + Metaplex bytecode

solana program deploy -u localhost --program-id target/deploy/unsettled-keypair.json target/deploy/unsettled.so
KEYPAIR=/path/to/localnet-only.json node scripts/demo-surfnet.cjs   # seed ladders, FEAR30, perp + market maker, keep cranking
cd app && pnpm install && pnpm dev                                   # http://localhost:3000
```

**Devnet:** `NEXT_PUBLIC_CLUSTER=devnet NEXT_PUBLIC_USDC_MINT=<test mint>` (plus `NEXT_PUBLIC_RPC_URL`,
and `FAUCET_SECRET` / `FAUCET_MINT_AUTHORITY` server-side for `/api/faucet`). The same keeper runs there with
`RPC=<devnet rpc> USDC_MINT=<test mint> MINT_AUTHORITY=<multisig> KEYPAIR_JSON=... node scripts/demo-surfnet.cjs --keep-only`
(see `scripts/Dockerfile.keeper`), and `node scripts/journey-devnet.cjs` checks a full user journey.

On the fork the app offers a local demo wallet and a test-USDC faucet (Surfpool cheatcodes). On mainnet
(`NEXT_PUBLIC_CLUSTER=mainnet`, `NEXT_PUBLIC_RPC_URL=...`) it uses Phantom, Solflare or Backpack via Wallet Standard.
After changing the program, run `pnpm sync-idl` in `app/`.

The keeper (`demo-surfnet.cjs`) refreshes Pyth on the fork, cranks FEAR30 and funding, quotes
the book, fires take-profit / stop-loss and liquidations (both permissionless), and resolves
expired ladders. `node scripts/demo-surfnet.cjs --roll 6` opens a 6-minute ladder so you can
press **Resolve with Pyth** on `/fear30` on camera. Other scripts: `pnpm e2e:surfnet`
(ladder → time travel → Pyth settlement) and `pnpm fear30:surfnet` in `scripts/`.

**Gasless trading:** put `FEE_PAYER_SECRET=[...]` (a JSON keypair with a little SOL, server-only)
in `app/.env.local`. The `/api/sponsor` route then pays the network fee for Unsettled
transactions the trader signs, Crash cover trades on our own pm-AMM markets and USDC sends out of
the trader's wallet. Permissionless cranks and priority fees are never paid; a new seat needs a deposit
in the same transaction; limits per trader, per IP and overall (`SPONSOR_MAX_*`) (token-account rent is capped
via `SPONSOR_MAX_ACCOUNTS_PER_TRADER` / `SPONSOR_MAX_ACCOUNTS_PER_HOUR`). Leave it unset to have wallets pay their own fees.

**Email / passkey login:** set `NEXT_PUBLIC_TURNKEY_ORG_ID` and `NEXT_PUBLIC_TURNKEY_AUTH_PROXY_CONFIG_ID`
in `app/.env.local` (Turnkey dashboard → Authentication → Auth Proxy, with your origin allowed).

**Traction:** `/proof` counts users, trades, volume and fees on the perp and on the pm-AMM markets we created, straight from transaction history (`/api/traction`). Put our own keeper and market-maker wallets in `TRACTION_EXCLUDE=pubkey1,pubkey2` so they never count as users (the admin is always excluded). `TRACTION_RPC_URL` can point the scan at a faster RPC.

Test fixtures in `tests/fixtures/` are dumped from mainnet:
`solana program dump -u m GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y tests/fixtures/pm_amm.so` (and Metaplex `metaqbx…`).

## Credits

- [PREDICT pm-AMM](https://predict-pm-amm.dev) — the prediction-market engine behind the ladder (CPI, unmodified).
- [Pyth Network](https://pyth.network) — SOL/USD prices for resolution and the index.
- [Anchor](https://www.anchor-lang.com), [LiteSVM](https://github.com/LiteSVM/litesvm), [Surfpool](https://solana.com/docs/tools/surfpool).
- [Turnkey](https://www.turnkey.com) — embedded wallets for email / passkey login.
- [Volmex](https://volmex.finance) — SVIV, charted as a reference.
- Design of the fixed-slot order book and safety section inspired by Roster.

## License

[MIT](LICENSE)
