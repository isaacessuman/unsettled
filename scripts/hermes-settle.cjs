// Settles a ladder at the exact expiry price: fetches the signed Pyth update for the expiry
// second from Hermes, posts it through the Pyth receiver (fully verified), and resolves every
// open strike against that account in the same batch. The program accepts a posted price only
// from [expiry, expiry + 2 s], and Hermes serves any past second, so this works whenever it runs.
const { HermesClient } = require("@pythnetwork/hermes-client");
const { PythSolanaReceiver } = require("@pythnetwork/pyth-solana-receiver");
const { VersionedTransaction } = require("@solana/web3.js");

const HERMES_URL = process.env.HERMES_URL || "https://hermes.pyth.network";
// Hermes has required an API key since Aug 2026 (Authorization: Bearer). Never commit it.
const PYTH_API_KEY = process.env.PYTH_API_KEY;
const POSTED_WINDOW_SECS = 2; // program constant

/** Minimal wallet for the receiver's Anchor 0.29 provider. */
function walletFor(kp) {
  const sign = (tx) => {
    if (tx instanceof VersionedTransaction) tx.sign([kp]);
    else tx.partialSign(kp);
    return tx;
  };
  return { publicKey: kp.publicKey, payer: kp, signTransaction: async (tx) => sign(tx), signAllTransactions: async (txs) => txs.map(sign) };
}

/**
 * @param o.ladderAccount the ladder's address; o.ladder its decoded account
 * @param o.feedId config.priceFeedId (32 bytes)
 * @returns the settlement publish time
 */
async function settleWithHermes({ connection, kp, program, ladderAccount, ladder, feedId, config, wallet, pmAmm }) {
  const expiry = Number(ladder.expiryTs);
  const feedHex = "0x" + Buffer.from(feedId).toString("hex");
  if (!PYTH_API_KEY) throw new Error("PYTH_API_KEY is not set (Hermes requires one)");
  const upd = await new HermesClient(HERMES_URL, { accessToken: PYTH_API_KEY }).getPriceUpdatesAtTimestamp(expiry, [feedHex], { encoding: "base64", parsed: true });
  const publish = upd.parsed?.[0]?.price?.publish_time;
  if (publish === undefined || publish < expiry || publish > expiry + POSTED_WINDOW_SECS) {
    throw new Error(`Hermes has no SOL/USD price within ${POSTED_WINDOW_SECS} s of expiry ${expiry} (got ${publish})`);
  }
  const receiver = new PythSolanaReceiver({ connection, wallet: walletFor(kp) });
  const tb = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await tb.addPostPriceUpdates(upd.binary.data);
  await tb.addPriceConsumerInstructions(async (priceUpdateFor) => {
    const priceUpdate = priceUpdateFor(feedHex);
    const out = [];
    for (let i = 0; i < ladder.strikeCount; i++) {
      if (!(ladder.createdMask & (1 << i)) || ladder.resolvedMask & (1 << i)) continue;
      const instruction = await program.methods
        .resolveLadderMarket(i)
        .accountsPartial({ config, ladder: ladderAccount, wallet, market: ladder.markets[i], priceUpdate, pmAmmProgram: pmAmm })
        .instruction();
      out.push({ instruction, signers: [], computeUnits: 120_000 });
    }
    return out;
  });
  const txs = await tb.buildVersionedTransactions({ computeUnitPriceMicroLamports: Number(process.env.CU_PRICE_MICRO_LAMPORTS ?? 20_000) });
  // Send one by one and keep going after a failure: the last transactions close the posted
  // price accounts and return their rent, so they must go out even if a resolve fails.
  let firstErr = null;
  for (const t of txs) {
    try {
      await receiver.provider.sendAll([t], { skipPreflight: true, commitment: "confirmed" });
    } catch (e) {
      firstErr ??= e;
    }
  }
  if (firstErr) throw firstErr;
  return publish;
}

module.exports = { settleWithHermes };
