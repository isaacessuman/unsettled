#!/usr/bin/env bash
# Local mainnet fork for Unsettled.
# Surfpool fetches mainnet accounts lazily, so the PREDICT pm-AMM program
# (GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y) and Pyth accounts are
# available without cloning. Pyth prices do NOT update inside the fork:
# tests post their own price updates and use time-warp cheatcodes.
#
# Set SURFPOOL_DATASOURCE_RPC_URL to a private RPC (Helius/OrbitFlare) to
# avoid public-RPC rate limits. Never commit that URL.
set -euo pipefail
cd "$(dirname "$0")/.."
exec surfpool start --network mainnet --no-tui --no-deploy "$@"
