# Unsettled — Design Doc (pre-hackathon prep)

> **Insurance for when Solana goes wild.**
> A fully on-chain perp on SOL's 30-day expected volatility, priced by prediction markets, settled by Pyth.

Prepared Nov 30, 2026 for the Solana "Perps and Prediction Markets" hackathon (launches Dec 1). No project code exists yet; the repo starts Dec 1.

---

## 1. Problem (verified)

1. **Solana LPs are short volatility and can't hedge it.** An AMM LP position behaves like a short straddle (Milionis, Moallemi, Roughgarden, *LVR*). Impermanent loss can be hedged with volatility products. On Solana you can *sell* volatility (covered calls on Leaps Finance), but nothing lets you simply *buy* SOL volatility. Volmex's SVIV measures it, but no SVIV perp exists on any venue.
2. **Solana's open prediction-market engine has no oracle settlement.** The PREDICT pm-AMM resolves by its market creator; its own docs list this as a known limitation. Polymarket moved its price markets to oracle settlement after resolution disputes (e.g. the $7M UMA case). Most prediction markets are thin: 87% of 7,466 markets studied had < $10K volume or were concentrated in a few traders.

**Known adoption risk:** impermanent-loss hedges on Ethereum (Panoptic, GammaSwap, Smilee) saw little use. Our answer is a one-tap flow, plain language, and real users during the week.

## 2. Judging fit

**Live hackathon facts (as of Dec 1):**
- Main track **$50,000 across 6 places**: $9,900 / $9,000 / $8,500 / $8,000 / $7,500 / $7,100. PREDICT bounty $1,000. OrbitFlare free RPC.
- **Submissions close Tue Dec 8, 4:00pm ET.** Judging runs through Dec 15.
- Main-track judges: **Phoenix** (order-book perps), **Solflare** (wallet / consumer UX), **World**.
- Eligibility: new projects or new features, **as long as the submitted work was built during the hackathon**. Pre-launch design/prep is fine; all project code starts Dec 1. Open-source components are fine if declared. One submission per team; at least one link; edits allowed until close.
- The organisers list "margin and risk engines, liquidations and keepers", "order books", "AMMs and market makers" and "resolution and oracles" under what to build. We hit all four.

- Judging question: *"Could this be a real app that people will actually use?"* We need a real user (LPs), a working end-to-end demo (mainnet), a reason it belongs on Solana (Pyth, cheap cranks, pm-AMM is Solana-native), and quality of execution.
- Solana Foundation perps priorities: fully on-chain, **order book rather than pool-priced**, Solana-first with revenue set at the protocol level, innovative, open source.
- PREDICT bounty: pm-AMM is core; traction counts most; explain why pm-AMM beats order book / LMSR / CPMM / parimutuel.

## 3. Architecture

```
          Pyth SOL/USD ─────────────┐
                                     ▼
 pm-AMM ladder markets ──► [index crank] ──► FEAR30 index (TWAP)
 ("SOL below $K on T")         │                    │
        ▲                      │                    ▼
        │  CPI create/resolve  │          [perp order book + margin]
        │  (PDA authority)     │           limit/IOC orders, funding,
 [Pyth resolver] ◄─────────────┘           isolated margin, liquidations
                                                    ▲
                                    Next.js app: trade, "Hedge my LP", fear chart
```

One Anchor (or Pinocchio, if size matters) program, `unsettled`:

| Account | Purpose |
|---|---|
| `Config` | admin, fee split, risk params, Pyth feed id |
| `Ladder` | list of pm-AMM market pubkeys with strike K and expiry T, ladder authority PDA |
| `Index` | latest index, TWAP/EMA, last update slot, per-market implied vols |
| `Book` | zero-copy: fixed bid/ask slots (e.g. 32 per side), price-time priority |
| `Trader` (PDA per user) | collateral, position size, entry price, funding checkpoint |
| `InsuranceFund` | USDC vault |

### Instructions
- `create_ladder_market(K, T)`: CPI `initialize_market` + `deposit_liquidity` with the ladder PDA as authority. **Checked in pm-AMM source (`initialize_market.rs`):** `authority` is a plain `Signer` and also the `payer` for every `init`. So the ladder authority must be a **data-less, system-owned PDA funded with SOL** (a "PDA wallet") that signs via `invoke_signed`; keep ladder state in a separate account. The creator's 1% fee goes to that PDA's USDC ATA (create it with `allowOwnerOffCurve`).
- `resolve_ladder_market`: **permissionless**. Takes a Pyth `PriceUpdateV2`; checks the feed id, `publish_time ∈ [endTs, endTs+2s]` for a posted update or `[endTs, endTs+60s]` for the push account, and a confidence bound; CPI `resolve_market(Yes|No)`. Fallback: after `endTs+24h`, accept only a push price published in the last 60 s (see the Dec 1 notes below).
- `update_index`: permissionless crank. Reads the ladder Market accounts and Pyth, computes the implied vol per market, interpolates to 30 days, updates the TWAP.
- `place_order` / `cancel_order` / `match` (IOC taker walks the book, max N fills per tx, like Roster).
- `settle_funding`: hourly; rate = clamp(k · (mark_twap − index_twap) / index_twap).
- `liquidate`: permissionless when equity < maintenance; the insurance fund absorbs any shortfall.
- `deposit` / `withdraw` collateral.

## 4. Index math (validated in prep)

Each ladder market prices **P = Pr(SOL_T < K)**. Under a lognormal model with zero drift:

```
P = Φ(d),   d = (ln(K/S) + v²/2) / v,   v = σ√τ
⇒ v²/2 − d·v + ln(K/S) = 0
⇒ v = d − √(d² − 2·ln(K/S))     (take the smaller positive root; for K < S
                                  the probability peaks at v = √(−2 ln(K/S)))
σ = v / √τ
```

- The pm-AMM's on-chain price is `P_yes = Φ((y − x)/L_eff)`, with `L_eff = L₀·√(T − t)`, read straight from the Market account's reserves.
- **Use "below" (crash) strikes at about 75–85% of spot.** They have a single clean root and low sensitivity. Strikes above spot give two roots, and the inversion can fail at high volatility.
- 30-day constant maturity: interpolate **total variance** `w = σ²τ` linearly in τ between the bracketing tenors, then `σ₃₀ = √(w₃₀ / τ₃₀)`.
- On-chain Φ⁻¹ uses a fixed-point rational approximation (Acklam/AS241). Measure compute units on day 1.

**Prep simulation** (true vol 0.96, 30d and 45d tenors, strikes at 80 and 85, each price with uniform ±2-point noise to mimic the 2% fee band): the 4-market average error is **1.5% at the median and 4.1% at the 95th percentile**. A single market with a +1-point price error moves the estimate by about 3–5%.
Caveat: if every market is biased the *same* way, the errors don't average out. TWAP plus arbitrage between the perp and the ladder is the mitigation.

## 5. Risk design (Roster-style safety section)

- Isolated margin only; the most a trader can lose is their posted margin.
- Max leverage 3x at launch; per-position cap **$5–10**.
- **Self-setting open-interest cap:** max OI ≤ k × (USDC needed to move the index by X%), computed from the ladder reserves and the 2% fee. Thin ladder → small cap, automatically (anti-Mango).
- Index changes are clamped per update; the TWAP feeds funding and liquidations.
- Rounding: amounts owed round up, amounts paid round down. A random-sequence invariant test checks after every instruction that vault ≥ Σ collateral + PnL owed.
- Closing a position never depends on Pyth being live: it uses the last stored index.
- Known inherited risks, documented honestly: pm-AMM is unaudited, has a single-key upgrade authority, and resolves markets by creator only. The ladder PDA removes our own discretion over resolution.

## 6. "Hedge my LP"

The user enters LP value `V`, pool (SOL-USDC) and range width. Full-range constant-product IL ≈ `V·σ²τ/8`, so the sensitivity to vol is ≈ `V·σ·τ/4`. A concentrated range multiplies this by `1/(1 − √(p_a/p_b))`. The app suggests a long FEAR30 size that offsets that sensitivity, then submits it in one tap. Label it clearly as an approximate hedge (implied vs. realized volatility).

## 7. Budget (mainnet, lean)

| Item | Cost |
|---|---|
| Development and testing on Surfpool mainnet fork | $0 |
| Program deploy (keep under ~150KB, exact `--max-len`) | ~0.4–1 SOL, **refundable** via `solana program close` |
| Ladder: 4–6 markets × ~$10 | ~$40–60 + ~0.05 SOL rent each |
| Market-making bot + insurance fund | ~$60 |
| Fee payer (gasless UX) | ~0.05 SOL |
| RPC (OrbitFlare week + Helius free), Vercel, Pyth | $0 (Hermes needs a free API key) |
| **Total** | **~0.6–1.3 SOL (mostly refundable) + ~$100 USDC** |

## 8. Wow factors

1. Prediction markets → on-chain volatility oracle, charted live against Volmex SVIV.
2. One-tap "Hedge my LP".
3. Fully on-chain order-book perp; agents can make markets.
4. Permissionless Pyth resolution a judge can trigger (an upstream contribution to PREDICT).
5. Self-setting open-interest cap from the cost to manipulate.
6. "The Roll" demo: a market resolves on camera; the index doesn't flinch (a fast ladder on the Surfpool fork, clearly labelled).
7. Mainnet proof: signature table, invariant tests, "what's real and what isn't".
8. Protocol revenue from launch: the ladder PDA is the market creator and earns 1% of ladder swap volume.

## 9. Build order (Dec 1 – Dec 8, 4pm ET deadline)

| Day | Goal |
|---|---|
| 1 | Repo created. Day-1 checks (below). Ladder CPI + Pyth resolver on Surfpool. |
| 2 | Index crank (Φ⁻¹, inversion, interpolation, TWAP) + invariant tests. |
| 3 | Order book, margin, funding, liquidation. |
| 4 | Next.js app: trade screen, fear chart vs SVIV, "Hedge my LP", email login + fee payer. |
| 5 | **Mainnet deploy.** Seed the ladder (+ commitment vaults), start the MM bot, recruit real users. |
| 6 | README (problem, mechanism, safety, why Solana, signature table, what's real), polish. |
| 7 | Pitch video (≤3 min) + technical video (≤5 min). **Submit a day early.** |

**Cut order if short on time:** SVIV chart overlay → commitment vaults → "The Roll" fast ladder → email login (fall back to a wallet adapter). Never cut: index, resolver, perp core loop, mainnet, videos.

## 10. Day-1 verification checklist

- [x] pm-AMM `initialize_market` / `resolve_market` work via CPI with a PDA authority. The authority pays rent, so use a data-less system-owned PDA wallet (confirmed from source; still test it on Surfpool)
- [x] pm-AMM Market account layout (443 bytes) deserialized from the IDL (index reads reserves on the fork and in LiteSVM)
- [ ] Pyth SOL/USD feed id and `PriceUpdateV2` account on mainnet; is the sponsored feed account available? (feed id + account parsing done on the fork; confirm the sponsored account at mainnet deploy)
- [ ] Hermes API key obtained; latency of a fresh update after `endTs` (mainnet only: the fork writes Pyth directly)
- [x] On-chain Φ / Φ⁻¹ compute-unit cost under budget (≈92k CU for 8 markets)
- [x] Program binary size → deploy rent (386,408 bytes → ≈1.96 SOL, refundable on close)
- [x] Pre-launch prep: rules say the *submitted work* must be built during the hackathon, so design prep is fine and all code starts Dec 1

## 11. Submission checklist

- [ ] Public GitHub repo (MIT), crediting pm-AMM, Pyth, Anchor/Pinocchio (LICENSE + credits in README done; flip repo to public)
- [x] Live demo URL: https://unsettled-fear30.netlify.app (devnet; main track only, so devnet replaces mainnet)
- [x] Live domain added to Turnkey's allowed origins (email/passkey login works on the live site)
- [ ] Pitch video ≤ 3 min; technical video ≤ 5 min
- [x] ~~Sponsor track~~: not entering; main track only (still credit Helius for the devnet RPC)
- [ ] Teammates invited by username
- [ ] Submitted before the deadline (aim for a day early); edits allowed until close

## Sources

- Hackathon: https://hackathons.solana.com/hackathons/perps-and-prediction-markets · rules precedent: https://hackathons.solana.com/hackathons/stocklana · https://hackathons.solana.com/how-it-works
- Solana Foundation perps priorities: https://solana.com/news/build-onchain-perps
- pm-AMM: https://predict-pm-amm.dev · https://predict-pm-amm.dev/hackathon.md · https://github.com/sparkfun-labs/pm-amm/blob/main/doc/api-reference.md
- LVR: https://arxiv.org/pdf/2208.06046 · IL hedging: https://arxiv.org/pdf/2407.05146
- Volmex SVIV: https://volmex.finance/indices/sviv · BVIV perps: https://cryptobriefing.com/volmex-bitcoin-volatility-futures-hyperliquid/
- UMA dispute: https://www.theblock.co/post/348171 · Polymarket + Chainlink: https://www.theblock.co/news/ecosystems/2025-09-12-polymarket-turns-to-chainlink-oracles-for-resolution-of-price-focused-bets-370444
- Pyth historical data: https://docs.pyth.network/price-feeds/use-historical-price-data · Surfpool: https://solana.com/docs/tools/surfpool

## Competitive check (Dec 1)

At least seven other entries build on pm-AMM. Several already auto-resolve markets
from an oracle: Cadence (off-chain Express server + Pyth), PredictPulse (multi-oracle),
Agent Call Markets (Pyth), Sentinel, DropGuard (CoinGecko, manual). None builds a
volatility index or a perp on top of pm-AMM.

Consequence: "auto-resolution" is not our headline. FEAR30 + Hedge my LP is.
Our resolver stays as supporting infrastructure, and its edge is that it is fully
on-chain: the market authority is our program's PDA, so the only way a ladder
market can resolve is our instruction reading a Pyth price for the right window.
No server, no keeper key that can mis-resolve.

pm-AMM interface: `idls/pm_amm.json` (from `@pm-amm/sdk` 0.2.0; the on-chain
metadata copy is corrupt). `resolve_market` takes `signer` + `market` and a `Side`.

## Build log: ladder + resolver (Dec 1)

Implemented: `initialize_config`, `create_ladder`, `create_ladder_market` (CPI to
pm-AMM `initialize_market`, PDA wallet signs and pays), `resolve_ladder_market`
(permissionless; reads Pyth PriceUpdateV2, CPI `resolve_market` signed by the PDA).

Facts learned from running against mainnet bytecode:
- pm-AMM stores `winning_side` as 1 = YES, 2 = NO (0 = unresolved).
- Rent per ladder market (market + 2 mints + vault + 2 Metaplex metadata): 0.034 SOL,
  paid by the wallet PDA. A 5-strike ladder ≈ 0.17 SOL.
- Program binary is 225 KB → ~1.6 SOL deploy rent (refundable on close). Deploy with
  `--max-len` equal to the binary size; consider trimming before mainnet.
- Pyth SOL/USD sponsored feed `7UVimf…` is a PriceUpdateV2 (Full verification), so a
  keeper can settle with it directly when it updates inside the window; otherwise
  post a fresh update from Hermes.

Settlement rule: the first valid resolve fixes one price for the whole ladder, from a
Full-verified update published in [expiry, expiry+120s]; after expiry+1h any update
published after expiry is accepted. Known limitation: inside the 120 s window the first
resolver can choose among several published prices (≤ 2 min of optionality).

Tests: 8 passing (2 unit, 6 LiteSVM incl. "nobody, not even admin, can resolve a ladder
market directly in pm-AMM"). Surfpool e2e: 4-strike ladder around live $73.28, settled
at $69.62 by a fresh keeper key, all four sides correct.

## Build log: FEAR30 index (Dec 1)

`update_index` (permissionless crank) reads 1–2 ladders and a fresh Pyth spot
(≤ 60 s old) and writes `FearIndex { fear30_bps, fear30_ema_bps, … }`.

Key finding: pm-AMM prices YES as Φ((y − x)/L_eff), so each pool's state gives the
Black-Scholes `d` exactly, with no inverse-normal or curve fitting:
`d = (reserve_no − reserve_yes) / (L₀ · √(end_ts − last_accrual_ts))`
(reserves and L₀ are I80F48 micro-USDC; verified against mainnet bytecode: a
2000 bps market gives Φ(d) = 0.2000). Then σ = (d + √(d² − 2 ln(K/S))) / √τ, averaged
in variance per ladder and interpolated in total variance to 30 days.

Filters per strike: K/S in [0.50, 0.98], pool value ≥ $5, ladder ≥ 1 h from expiry,
market not resolved. Output clamped to [1%, 1000%]. EMA half-life 15 min.

pm-AMM constraint: initial price must be ≥ 1% (100 bps). Short ladders therefore need
strikes nearer spot (14 d at 60% vol: an 80% strike is ~3%, a 70% strike ~0.1% → rejected).
Ladder recipe: strikes at 80/85/90/95% of spot, tenors bracketing 30 d (e.g. 14 d + 45 d).

Results:
- LiteSVM, real pm-AMM bytecode: ladders opened at 60% / 90% vol → index reads 60.01%
  and 90.00%; interpolated 84.17% vs 84.17% expected. 92k CU for 8 markets.
- Surfpool fork, real USDC, live spot $73.16: 14 d @ 70% + 45 d @ 85% → FEAR30 81.85%.

**Risk this exposes (must drive perp sizing):** with $300–500 pools, ~$400 of YES buys
doubles the raw index (82% → 166%). The 15-min EMA moved only 82% → 83%, so funding and
liquidations must use the EMA, and perp open interest must be capped by the cost of
holding the index away from fair for longer than the EMA window (arbitrageurs earn the
2% fee-adjusted mispricing back). Deeper ladder liquidity directly raises that cap.

## Build log: FEAR30 perp (Dec 1)

One `Perp` zero-copy account (5.6 KB) holds risk params, 48 trader slots and a
32+32 order book (Roster-style fixed slots), so a fill settles both sides atomically
with no extra accounts. USDC sits in a PDA token vault.

Contract: 1 contract = $0.0001 per bp of FEAR30 (at 80.00% → $0.80 notional).
Instructions: `init_perp`, `set_risk_params` (admin, validated), `register_trader`,
`deposit`, `withdraw`, `place_order` (limit / IOC, price-time priority, maker price,
self-trade prevention), `cancel_order` (0 = all), `liquidate`, `crank_funding`.

Risk:
- Margin and liquidation priced at the FEAR30 **EMA**, never the raw reading.
- IM 33.34% (3x), MM 20%, per-trader cap, open-order loss counted in IM.
- Orders within ±50% of the index; funding mark = book mid (both sides present, else the index) clamped to
  index ±5%; funding closes the gap over a day; accrual capped at 1 h per step.
- **Open interest capped by ladder depth**: long notional ≤ `oi_depth_bps` × the value
  of the pools behind FEAR30 (`FearIndex.depth_micro`). Deeper ladders → bigger perp.
- **Oracle-free exit**: if FEAR30 is not updated for 30 min the perp goes reduce-only:
  IOC orders that shrink a position still execute with no oracle; nothing can open,
  liquidations pause, only flat accounts withdraw.
- Takeover liquidation at the EMA: liquidator assumes the position and earns half the
  1% fee, insurance gets the other half; deficits use insurance, then `bad_debt`
  (recorded, never hidden). Taker fee 0.10%: half insurance, half protocol revenue.
- Unrealised gains are not withdrawable until the position is closed.

Accounting: `quote` balance per open position (−Σ qty × price × LOT), folded into
collateral when flat, so the book is zero-sum by construction.

Tests (28 passing):
- 16 unit, including a **randomized invariant test**: 20 seeds × 1,500 random ops
  (orders, cancels, index moves, time jumps, liquidations, deposits; 88 liquidations).
  After every op: Σ positions = 0, OI = Σ longs, open-order totals match the book,
  and deposits + bad debt ≥ all claims (incl. unsettled funding). Leftover rounding
  dust is a few hundred micro-USDC, always in the vault's favour.
- 3 on-chain perp tests with a real SPL vault: profit withdrawal (+$9.83 on a 10-point
  move after fees), unrealised gains locked, owner-only trading, on-chain liquidation,
  stale-index reduce-only exit, admin-only validated risk params. Vault token balance
  checked against claims after each.

Binary: built with `opt-level = "z"` → 360 KB → **≈ 1.83 SOL deploy rent** (refundable
when the program is closed). Plus ≈ 0.034 SOL per ladder market and ≈ 0.04 SOL for the
perp account. Mainnet total ≈ 2.2 SOL, mostly refundable: above the earlier 0.6–1.3
estimate. Further cuts possible (drop anchor-spl for hand-rolled token CPIs, trim logs).

## Build log: TP/SL, The Roll, SVIV, proof, gasless (Dec 1)

**Take-profit / stop-loss, on-chain.** Each trader slot stores `tp_bps` / `sl_bps`
(levels on the FEAR30 EMA). `set_triggers` (owner only) checks a long's TP is above
the index and SL below (reversed for shorts). `execute_trigger` is **permissionless**:
once the EMA crosses a level, anyone can close the whole position with an IOC limited
to 5% slippage (inside the order band). Triggers clear when a position goes flat or
flips. The keeper fires them, but so can any user, so they don't depend on us.
Tests: 18 unit (TP/SL and flip-clearing added; the fuzz now also sets and fires random
triggers, 9 fires on seed 1), 9 ladder, 4 on-chain perp (a stranger fires a take-profit).
Binary 370 KB.

**The Roll.** `node scripts/demo-surfnet.cjs --roll 6` opens a 6-minute ladder around
spot. Ladders with under 1 h left are already out of FEAR30, so settling one never
moves the index. On `/fear30` an expired ladder shows **Resolve with Pyth**, which
anyone can press; it sends `resolve_ladder_market` for every open strike with the
Pyth account. If nobody does, the keeper resolves it 60–110 s after expiry.

**FEAR30 vs Volmex SVIV.** Live from Volmex's public API
(`rest-v1.volmex.finance/public/iv/history?symbol=SVIV`), plotted against the hourly
FEAR30 EMA with gap and correlation. On the fork FEAR30 comes from demo ladders, so the
comparison is meaningful only on mainnet.

**Proof page (`/proof`).** Live solvency check (vault USDC vs all collateral, realised
P&L, funding owed, insurance and fees), bad debt, longs = shorts, every account with an
explorer link, the last 40 program transactions by instruction, test counts, and a
plain "what's real / what isn't" table.

**Funding countdown.** Funding accrues continuously, so there is no countdown to show.
The bar shows the hourly rate and each position shows its estimated next-hour payment.

**Gasless trading.** `app/src/app/api/sponsor` co-signs as fee payer when
`FEE_PAYER_SECRET` (server-only) is set. It refuses anything except Unsettled
instructions plus a compute-unit limit, refuses priority fees, refuses any transaction
where the sponsor key appears inside an instruction, requires the trader's signature,
simulates before sending, and rate-limits each trader (`SPONSOR_MAX_PER_HOUR`, default 60).
The sponsor can only ever lose the 5,000-lamport signature fee. Transactions that touch
other programs (e.g. creating a USDC account) fall back to the wallet paying.
Verified on the fork: setting TP/SL cost the trader nothing; the sponsor paid 10,000 lamports.

**Email login: not built.** It needs an embedded-wallet provider (e.g. Privy) app ID,
which only the team can create. Wallet login works.

**Email and passkey login (Turnkey).** `@turnkey/react-wallet-kit` with the Auth Proxy, so
no backend. Each user gets a Turnkey sub-organisation with one Solana account
(`m/44'/501'/0'/0'`), created at sign-up. `TurnkeyAdapter` (app/src/lib/turnkey.ts) is a
normal wallet-adapter, so every flow (trade, TP/SL, deposit, withdraw, Resolve) works
unchanged, and transactions go through the gasless sponsor, so email users never need SOL.
Withdraw only adds the "create USDC account" instruction when that account is missing, to
keep it gasless. Configured in the Turnkey dashboard: Auth Proxy on, allowed origin
`http://localhost:3030` (add the real domain before launch), 6-digit email codes, passkeys,
1-day sessions.
IDs go in `NEXT_PUBLIC_TURNKEY_ORG_ID` and `NEXT_PUBLIC_TURNKEY_AUTH_PROXY_CONFIG_ID`.
Not done: a policy limiting email wallets to Unsettled transactions. Each user is the root
of their own sub-organisation and Turnkey policies don't bind root users, so it would need
a different setup (a delegated signing key with a policy), which isn't worth it before Dec 8.

## Build log: plan audit + protocol revenue (Dec 1)

Audited the plan against the build. Gap found: wow factor #8 (ladder creator fees) had no
way out. pm-AMM pays half of each ladder swap fee to the market creator's USDC account,
which is the wallet PDA's ATA, and only the program can sign for that PDA. Added
`sweep_fees(amount)` (admin-only, `0` = all, signed with the wallet seeds) plus a LiteSVM
test (non-admin rejected, over-balance rejected, partial then full sweep). The keeper now
creates the fee ATA (`allowOwnerOffCurve`), and `/proof` shows protocol revenue (perp
taker-fee share + ladder creator fees). Also added the MIT LICENSE and a judge-facing README.

Tests: 18 unit + 10 ladder (2 ignored) + 4 perp, all passing. Binary 378,000 bytes.

Not built (on the cut list): commitment vaults. Mainnet decision still open: the per-trader
cap is 20,000 contracts (≈$16 at 80%), above the planned $5–10.

## Build log: judging prep (Dec 1)

- README: "Why pm-AMM" (vs order book, LMSR, constant-product, parimutuel) and "Built during
  the hackathon". OrbitFlare credit removed until we actually claim and use their RPC.
- `/proof` traction panel (`/api/traction`): users, trades, volume and fees on the perp and on
  our pm-AMM markets, counted from transaction history; our own wallets excluded via
  `TRACTION_EXCLUDE`.
- Mobile: chart toolbar no longer widens /trade; "What's real" stacks on phones. All pages
  checked at 390px with no sideways scroll.
- **Gap found:** nothing in the app trades the pm-AMM ladder markets, so pm-AMM traction (the
  PREDICT bounty's biggest criterion) stays at zero even with real users. Needs an in-app way
  to buy ladder outcomes.

## Build log: Crash cover (Dec 1)

Closes the pm-AMM traction gap: `/cover` lets anyone buy "SOL below $K on T" (YES) or
"stays above" (NO) on the ladder markets, sell back before expiry and claim after Pyth
settlement. Every action is a direct pm-AMM `swap` / `claim_winnings` (instructions encoded in
`app/src/lib/cover.ts`), so it counts as real pm-AMM users, trades, volume and fees, pays
pm-AMM's 2% fee (1% PREDICT DAO, 1% our wallet PDA) and deepens the pools behind FEAR30 (which
also raises the perp's depth-based OI cap).

- Quotes are exact: the swap is simulated and the receiving token account read back.
- pm-AMM's swap needs ~683k CU; the limit is 1.4M (no priority fee, so no extra cost).
- Gasless: the sponsor now also pays for pm-AMM swaps/claims, but only on markets whose
  authority is our wallet PDA, only for the signing trader, and token-account rent only for
  that trader's YES/NO accounts on those markets (capped per trader and per hour, since an
  owner could close the account and reclaim the rent). Tested: valid buy accepted; a sponsored
  USDC account, a non-trade pm-AMM instruction and an account for someone else are refused.
- Tested on the fork with the Turnkey email wallet: $25 YES buy (paid exactly $25, got 86.70,
  fee $0.25 to each side), $5 NO buy and sell-back (both sponsored, trader SOL unchanged), and
  a buy on a 6-minute Roll ladder followed by settlement and claim.

## Build log: perp fee withdrawal (Dec 1)

Gap: the perp's protocol share of taker fees (`Perp.protocol_fees`) accrued in the shared vault
but nothing could take it out, so "revenue from day one" was only half true. Added
`withdraw_protocol_fees(amount)` (admin-only, `0` = all): capped at the `protocol_fees` counter, so
it can never reach trader collateral or the insurance fund, and refused with `VaultShort` while the
vault holds less than everything it owes. Test: non-admin refused, over-withdrawal refused, short
vault refused, partial + full withdrawal, insurance untouched, then both traders still withdraw
everything. Upgraded on the fork and withdrew $1 for real.

Tests: 18 unit + 10 ladder (2 ignored) + 5 perp. Binary 386,408 bytes (≈1.96 SOL deploy rent).

## Build log: Big move, Range, Blinks, public feed (Dec 1)

- **Big move / Range** (`app/src/components/CoverBundle.tsx`). Big move = YES at the lower strike
  + NO at the upper (mutually exclusive, exactly one pays outside the range). Range = NO at the
  lower + YES at the upper (both pay inside, one pays outside: the honest payoff table shows all
  three outcomes). The budget is split by price so both legs get about the same contracts. Two
  pm-AMM swaps measured at ~1.48M CU (one swap 605k–740k), over the 1.4M transaction cap, so
  each leg is its own transaction: `sendMany` in `actions.ts` signs them with one
  `signAllTransactions` approval, sponsors each, and reports partial fills if a later leg fails.
  Tested with the Turnkey wallet: $50 Big move ($59/$70) gave 59.28 + 60.31 contracts and $50
  Range ($66–$70) gave 45.76 + 45.76, both exactly as quoted, both legs sponsored.
- **Blinks** (`/actions.json`, `/api/actions/cover`, `/api/actions/cover/icon`). GET describes a
  strike with live odds and $5/$25/$100/custom buttons; POST checks USDC and SOL, quotes by
  simulation and returns an unsigned swap with 2% slippage, buyer as fee payer (no server
  signature, so nothing to abuse). `/cover?market=…&side=…` deep-links the same strike; the page
  has a Share button. Tested from a fresh keypair on the fork: $25 → 255.31 contracts, as quoted;
  unfunded and oversized requests refused with readable messages.
- **FEAR30 feed** (`programs/unsettled/src/feed.rs`, `/api/fear30`, `docs/FEED.md`). Library
  function only, so the deployed binary doesn't change. Two unit tests: fresh read; wrong owner,
  wrong address, wrong discriminator, stale and never-updated refused.

Tests: 20 unit + 10 ladder (2 ignored) + 5 perp.

## Build log: free public API (Dec 1)

No API keys: the data is public on-chain, so keys would gate nothing and only slow adoption.
`app/src/lib/publicApi.ts` gives every endpoint open CORS, a per-IP limit (60/min,
`PUBLIC_API_PER_MIN`) and shared server caches (one snapshot read per 5 s, history per 60 s), so
RPC cost doesn't grow with traffic. Endpoints: `/api/fear30`, `/api/fear30/history?hours=` (1–168,
rebuilt from index logs, up to 2,000 signatures), `/api/ladders` (probability below, implied vol and
pool size per strike), `/api/perp` (aggregated book, mark, funding, OI and cap, fees, margin,
insurance). `/developers` documents them; footer and FEAR30 page link to it. Burst test: 429 after
60 requests in a minute. Paid keys (higher limits, SLA) only if real traffic shows up after launch.

## Build log: forensic review and hardening (Dec 1)

Three independent reviews (program, server routes, client). Fixed:

- **Program.** EMA input clamped to ±25% of the previous average and step capped at 5 min
  (`fear::smoothed_bps`); ladders under 1 day to expiry ignored; `depth_micro` grows at most 10% per
  update. Funding mark = mid only with both sides, band 20% → 5%. Orders under 100 contracts don't
  rest (`MIN_RESTING_QTY`). `close_trader` frees a flat, empty seat (anyone may close one holding
  ≤ $10, refunded to its owner). Flat accounts with a negative balance are written off against
  insurance then `bad_debt`. Liquidation fee capped at the account's remaining collateral.
  Resolve window 120 s → 10 s after expiry.
- **Sponsor.** Only instructions the trader signs; no permissionless cranks, no priority fees; a
  new seat needs a deposit in the same transaction; USDC sends from the trader's own account
  allowed (with recipient account creation); per-trader, per-IP and global hourly caps, charged only
  after a passing simulation of the exact signed bytes; returns the signed transaction so the client
  can rebroadcast.
- **Routes.** Blinks use the shared 5 s snapshot and a per-IP limit; Blink icon no longer cached for a
  year; traction is rate limited with a failure back-off.
- **Client.** Deposits include fill-vs-EMA loss; max size by binary search over the program's checks;
  rebroadcast until confirmed; no double send when the sponsor's outcome is unknown; error toasts
  everywhere; funding counted in free collateral; book walk mirrors `MAX_FILLS`.
- **Keeper.** Calls pm-AMM `accrue` on each pool (≈500k CU each, two per transaction) before
  `update_index`, so the index prices current pool state.
- **Email funding.** Funds panel: address + QR, send USDC, Turnkey on/off-ramp (behind
  `NEXT_PUBLIC_TURNKEY_RAMPS`), key export. See `docs/FUNDING.md`.

Still open: partial liquidation; reducing trades still need IM; `set_risk_params` has no timelock;
`initialize_config` must be called right after deploy (deploy script verifies the admin).

Tests: 23 unit + 10 ladder (2 ignored) + 6 perp. Fork journey from a fresh zero-SOL wallet: 19/19.

## Build log: second forensic pass (Dec 1)

Two fresh reviewers (program, app) plus a full UI walkthrough on the fork. Fixed:

- **Depth cap** could be stacked by calling `update_index` many times in one transaction, and
  collapsed by passing one thin ladder. Now `fear::bounded_depth`: ±10% per 5 min scaled by elapsed
  time, zero when no time passes, in both directions.
- **Resolve window** 10 s → 60 s. The app and keeper settle with Pyth's push account, which doesn't
  reliably publish inside 10 s; misses fell through to the 1-hour fallback, where the settler picks
  the moment. The keeper settles every tick, well inside 60 s. (Mainnet: posting a Hermes update for
  the exact expiry second would remove the window entirely.)
- **Liquidator reward** is always half the full fee, from insurance when the account is short, so
  underwater accounts stay worth liquidating. A flat write-off also frees the seat.
- **Book dust**: an unfilled limit order under 100 contracts is refused (`OrderTooSmall`); a maker
  order partly filled below 100 leaves the book.
- **Sponsor**: budgets are reserved synchronously before any await and released if not sent, so
  parallel requests can't overshoot (tested: a 12-request burst landed exactly to the cap); every
  request counts toward a per-IP request limit; sends under $1 and sends to yourself are refused;
  every sponsor-paid token account counts toward the rent caps.
- **App**: limit orders under 100 blocked with a message; mark mirrors the program (mid or index);
  withdraw shows $0 free while stale unless flat; TP/SL requires the full size to fill; a 503 from the
  sponsor is "not sent"; Turnkey refuses to act if the user re-signs into a different account, and
  ramp/export errors show a toast.
- **RPC load**: one batched read for the core accounts, wallet balances no longer re-polled on every
  snapshot, polling pauses in background tabs, trade history every 6 s. 6.9 → 4.1 RPC calls/s per
  tab. Mainnet needs a private RPC (Helius/Triton) for `NEXT_PUBLIC_RPC_URL`.

Checked in the browser on the fork: limit order (rests; under 100 blocked), market order, market
close, max withdraw, Crash cover buy, Big move bundle, selling a leg, Hedge my LP, Funds → send USDC
to a fresh address, Add funds QR. No console errors.

Still open: seat squatting costs ~$480 of refundable capital (48 × $10); partial liquidation;
reducing trades need IM; `set_risk_params` has no timelock; Hermes-based settlement.

Tests: 24 unit (incl. invariant fuzz, 20 seeds × 1,500 ops) + 10 ladder (2 ignored probes) + 6 perp.
Fork: journey 22/22, seat lifecycle 7/7, Blink purchase OK. Deployed bytecode matches the build.

## Build log: closing the open items (Dec 1)

Layout change: `Trader.last_active_ts` and `Perp.pending_risk` (perp account now 6,400 bytes). Free
on mainnet (not deployed yet); the fork was reset and reseeded.

- **Seat squatting**: a flat seat with no orders can be freed by anyone if it holds ≤ $10 *or* has
  had no fill for 7 days (`SEAT_IDLE_SECS`); the balance always goes to the owner. Activity means a
  fill (taker, maker or liquidation) or registering, so tiny deposits don't keep a seat.
- **Partial liquidation**: after cancelling the account's orders, the liquidator takes the smallest
  q (binary search) with `equity − fee(q) ≥ IM(|pos| − q)`; all of it when less than $50 would
  remain or no q works. Trading at the index leaves equity unchanged and `liq_fee < mm < im`, so the
  condition is monotonic. Write-offs only apply after a full takeover.
- **Reducing orders**: an order that shrinks |position| without flipping and without raising the
  worst case needs `equity ≥ open-order loss`, not IM. Over-cap positions (after a cap cut) may
  still shrink. The order ticket mirrors both rules.
- **Risk timelock**: `set_risk_params` queues; the permissionless `apply_risk_params` applies after
  24 h. Lowering only the position/OI caps is immediate. Sending the current values cancels. The
  queue shows in the market bar and in `/api/perp` (`pendingRiskChange`).
- **Config front-running**: `initialize_config` takes the program and its ProgramData and requires
  `upgrade_authority == admin`.
- **Settlement**: a posted receiver account must be from [expiry, expiry + 2 s]. Hermes serves signed
  prices for any past second, so the keeper (`scripts/hermes-settle.cjs`, `SETTLE=hermes`, default
  off-fork) posts the exact expiry update whenever it runs: no window to pick from. The push feed
  account (only holds the latest price) keeps 60 s. The last-resort fallback moved from 1 h to 24 h.
  Also fixed: the keeper only tried to settle 60–110 s after expiry, outside the push window; it now
  settles 15–55 s after (push) or any time after 5 s (Hermes).

Hermes has required an API key since Aug 2026 (`PYTH_API_KEY`, sent as a Bearer token; never
commit it). Without one, or if Hermes fails, the keeper falls back to the push feed inside its 60 s
window. The Hermes post-and-settle path is written against Pyth's receiver SDK but has **not yet run
end to end**: the fork test got `401 unauthorized` from Hermes. The program side (2 s window for
posted accounts, 60 s for the push account, 24 h fallback) is covered by LiteSVM tests.

Verified on the reset fork: journey 22/22, seat lifecycle 7/7, Blink purchase, a 5.5-min ladder
settled by the keeper from the push feed 21 s after expiry (all 4 strikes), a queued IM change
shown in the market bar then cancelled.

### Forensic pass (Dec 1)

- **Fallback can't be gamed**: after 24 h only a *fresh* push price (published in the last 60 s) is
  accepted, and posted updates are always held to [expiry, expiry + 2 s]. Before, a late settler
  could pick any post-expiry price.
- **Perp**: a maker whose resting order would leave them under maintenance margin has that order
  cancelled instead of filled; a stale-mode exit can't leave negative equity; lowering
  `max_position` no longer blocks liquidators from taking over positions.
- **Sponsor**: only token accounts that don't exist yet count against the rent budget; duplicate
  creations are rejected; plain USDC sends have their own smaller budget; global budgets survive
  map trimming; the client IP is the platform header on Vercel and the last proxy hop elsewhere.
  The client also skips creation instructions for accounts that exist. Limits are per instance:
  move them to a shared store before mainnet.
- **Keeper**: stamps the Pyth push price right before each resolve (with retries inside the window)
  and applies timelocked risk changes once due. Hermes settlement always sends the close-account
  transactions, even when a resolve fails.
- **Known limitations, documented not fixed**: seat squatting (seats are free to claim; idle seats
  can be freed after inactivity), a full book can be locked by many small orders, the
  `update_index` caller chooses which ladders it passes (bounded by the minimum-count and
  depth checks), and funding uses the instantaneous book mid as its mark.

Tests: 29 unit + 11 ladder (2 ignored probes) + 6 perp = 46.

## Build log: devnet launch (Dec 6)

Main track only, so the live demo runs on devnet instead of mainnet. Everything needed exists there:
the PREDICT pm-AMM (same program ID), Metaplex, the Pyth receiver and a live, fully verified SOL/USD push
feed (updates every few seconds). The program reads its collateral mint and Pyth feed from config, so no
program changes were needed.

- Collateral is our own test USDC mint; its authority is a 1-of-2 SPL multisig (admin + a faucet key), so
  the hosted faucet can mint test USDC without holding the program's admin key.
- The keeper reads live Pyth and keeps each ladder pool priced at Volmex SVIV as SOL moves (secant-sized
  swaps every few minutes); without it the pools would go stale as nobody else trades them on devnet.
  FEAR30 on devnet therefore tracks SVIV by construction; the app says so.
- Hosting: app on Netlify (`netlify.toml`), keeper on Railway (`scripts/Dockerfile.keeper`), secrets in each
  platform's environment, never in the repo.
- `scripts/journey-devnet.cjs`: 8/8 on devnet (seat, $100 deposit, long 200, close, withdraw, $5 of cover bought and sold back).
- Chart history fix: new activity is paged back to the last seen transaction, so a hidden tab leaves no gap,
  and older pages load until the start of the index.

Live end-to-end pass on the deployed site (Dec 6), signed in with an email wallet, no approval pop-ups:
faucet, market long, TP/SL set and kept through a 50% close, resting limit placed and cancelled,
market close, withdraw, Crash cover buy and sell, Big move and Range bundles (two legs, one approval),
Hedge my LP open and close, arcade. All pages and public APIs return 200 with a clean console.
Fixed on the way: the signed-in header overflowed between 768 and 1024 px.

