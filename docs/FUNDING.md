# Getting money in and out (email and passkey users)

An email sign-in gives the user a normal Solana wallet (a Turnkey embedded wallet). Money moves
in and out of it the same way as any Solana wallet. The user never needs SOL: the gasless
sponsor (`/api/sponsor`) pays network fees for trading, deposits, withdrawals and USDC sends.

All of this lives in the **Funds** panel (wallet menu → Add funds / Send USDC / Cash out & export key).

## In

1. **From an exchange or another wallet (works today).** Copy the address or scan the QR code,
   then withdraw **USDC on the Solana network** from Coinbase, Kraken, Binance, Phantom, etc.
   USDC sent on Ethereum, Base or another network will not arrive.
2. **Card or bank purchase (needs setup).** "Buy USDC with card or bank" opens Turnkey's fiat
   on-ramp, locked to USDC on Solana and delivered straight to the user's wallet. Coinbase or
   MoonPay does the payment and KYC; Unsettled never touches card details.

## Out

1. **Send USDC** to any Solana address (an exchange's USDC-on-Solana deposit address, or a
   wallet). Sponsored: the sponsor pays the fee and creates the recipient's USDC account if needed.
2. **Sell to bank or card (needs setup).** Turnkey's off-ramp through Coinbase or MoonPay.
3. **Export private key.** Shown inside Turnkey's secure export frame, so Unsettled's page never
   sees it. Import into Phantom or Solflare to use the wallet anywhere.

Withdraw from the perp first (Account panel) so the USDC is in the wallet, not in margin.

## Turning on card and bank ramps for mainnet

1. Turnkey dashboard → Wallet Kit / Fiat on-ramp: enable **Coinbase** and/or **MoonPay**.
   Both need business verification (KYB) through Turnkey before live mode.
2. Add the live domain to the Auth Proxy allowed origins (also needed for login).
3. Set `NEXT_PUBLIC_TURNKEY_RAMPS=1` in the app's environment. Without it the buttons stay hidden
   and users fund by transfer, which always works.
4. On the local fork the ramps run in sandbox mode (`sandboxMode` follows `IS_LOCAL`).

Notes: Coinbase retired guest checkout on June 30, 2026, so Coinbase buyers need a Coinbase
account; MoonPay supports card purchases without one. Availability depends on the user's country.

Sources: Turnkey fiat on-ramp docs (docs.turnkey.com/wallets/fiat-on-ramp), Coinbase onramp FAQ
(docs.cdp.coinbase.com).
