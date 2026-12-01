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
cargo test
```
