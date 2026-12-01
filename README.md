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

Test fixtures in `tests/fixtures/` are dumped from mainnet:
`solana program dump -u m GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y tests/fixtures/pm_amm.so` (and Metaplex `metaqbx…`).
