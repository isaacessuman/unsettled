# Unsettled web app

Next.js 16 front end for Unsettled: landing, **Hedge my LP**, the FEAR30 trading terminal and the index explainer.
Everything is read straight from chain (no backend): `src/lib/chain.ts` decodes accounts and builds FEAR30 history
and the trade tape from transaction logs; `src/lib/math.ts` mirrors the on-chain risk engine.

See the root README for running it against a Surfpool mainnet fork.
