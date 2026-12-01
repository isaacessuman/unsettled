# Unsettled

Insurance for when Solana goes wild.

Unsettled is a fully on-chain perpetual on SOL 30-day implied volatility (**FEAR30**).
The index is read from a ladder of PREDICT pm-AMM "SOL below $K on date T" markets and
settled by Pyth. Solana LPs are short volatility; one tap on **Hedge my LP** offsets that.

Status: work in progress for the Solana Foundation Perps & Prediction Markets hackathon (Dec 2026).
See [docs/DESIGN.md](docs/DESIGN.md).

## Local development

```bash
./scripts/surfnet.sh     # mainnet fork on localhost:8899 (pm-AMM + Pyth available)
anchor build
cargo test               # LiteSVM tests against the real mainnet pm-AMM + Metaplex bytecode

# full flow on the fork: deploy, build a ladder around live SOL, time-travel, settle from Pyth
solana program deploy -u localhost --program-id target/deploy/unsettled-keypair.json target/deploy/unsettled.so
cd scripts && pnpm install && KEYPAIR=/path/to/localnet-only.json pnpm e2e:surfnet
KEYPAIR=/path/to/localnet-only.json pnpm fear30:surfnet   # FEAR30 with real USDC liquidity + a trade (fresh fork)
```

### Web app

```bash
KEYPAIR=/path/to/localnet-only.json node scripts/demo-surfnet.cjs   # seed ladders, FEAR30, perp + market maker, then keep cranking
cd app && pnpm install && pnpm dev                                   # http://localhost:3000
```

On the fork the app offers a local demo wallet and a test-USDC faucet (Surfpool cheatcodes). On mainnet
(`NEXT_PUBLIC_CLUSTER=mainnet`, `NEXT_PUBLIC_RPC_URL=...`) it uses Phantom, Solflare or Backpack via Wallet Standard.
After changing the program, run `pnpm sync-idl` in `app/`.

The keeper (`demo-surfnet.cjs`) refreshes Pyth on the fork, cranks FEAR30 and funding, quotes
the book, fires take-profit / stop-loss and liquidations (both permissionless), and resolves
expired ladders. `node scripts/demo-surfnet.cjs --roll 6` opens a 6-minute ladder so you can
press **Resolve with Pyth** on `/fear30` on camera.

Gasless trading: put `FEE_PAYER_SECRET=[...]` (a JSON keypair with a little SOL, server-only)
in `app/.env.local`. The `/api/sponsor` route then pays the network fee for Unsettled-only
transactions. Leave it unset to have wallets pay their own fees.

Email / passkey login: set `NEXT_PUBLIC_TURNKEY_ORG_ID` and `NEXT_PUBLIC_TURNKEY_AUTH_PROXY_CONFIG_ID`
in `app/.env.local` (Turnkey dashboard → Authentication → Auth Proxy, with your origin allowed).

Test fixtures in `tests/fixtures/` are dumped from mainnet:
`solana program dump -u m GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y tests/fixtures/pm_amm.so` (and Metaplex `metaqbx…`).
