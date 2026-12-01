// Crash cover: buy, sell and claim outcome tokens on the pm-AMM ladder markets
// Unsettled creates ("SOL below $K on date T"). YES pays $1 if SOL settles below
// the strike, NO pays $1 if it doesn't. Every trade is a real pm-AMM swap, so it
// pays pm-AMM's fee (half to its DAO, half to our wallet PDA as market creator)
// and deepens the pools FEAR30 is read from.
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { ComputeBudgetProgram, Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { PM_AMM_ID, USDC_MINT } from "./config";

/** pm-AMM's protocol DAO (from @pm-amm/sdk); its USDC ATA takes half of each swap fee. */
export const PROTOCOL_DAO = new PublicKey("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");
const DAO_USDC = getAssociatedTokenAddressSync(USDC_MINT, PROTOCOL_DAO, true);

const SWAP = Buffer.from([248, 198, 158, 145, 225, 117, 135, 200]);
const CLAIM = Buffer.from([161, 215, 24, 59, 14, 236, 242, 221]);
export const DIR = { UsdcToYes: 0, UsdcToNo: 1, YesToUsdc: 2, NoToUsdc: 3 } as const;
export type Dir = (typeof DIR)[keyof typeof DIR];
export type Outcome = "yes" | "no";
/** pm-AMM swaps solve the Gaussian curve on-chain and can need ~400k+ CU. No priority fee, so a high limit costs nothing. */
export const SWAP_UNITS = 1_400_000;

export type MarketKeys = { market: PublicKey; authority: PublicKey; yesMint: PublicKey; noMint: PublicKey; vault: PublicKey };

/** pm-AMM Market layout: 8 discriminator, authority, market_id, collateral, yes, no, vault. */
export function parseMarketKeys(market: PublicKey, data: Buffer): MarketKeys {
  const key = (o: number) => new PublicKey(data.subarray(o, o + 32));
  return { market, authority: key(8), yesMint: key(80), noMint: key(112), vault: key(144) };
}

export function userTokenAccounts(owner: PublicKey, m: MarketKeys) {
  return {
    usdc: getAssociatedTokenAddressSync(USDC_MINT, owner),
    yes: getAssociatedTokenAddressSync(m.yesMint, owner),
    no: getAssociatedTokenAddressSync(m.noMint, owner),
  };
}

// DataView rather than Buffer bigint helpers: browser Buffer polyfills may lack them.
const u64 = (n: number | bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return Buffer.from(b);
};

function swapIx(owner: PublicKey, m: MarketKeys, dir: Dir, amountIn: bigint, minOut: bigint) {
  const t = userTokenAccounts(owner, m);
  const w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });
  return new TransactionInstruction({
    programId: PM_AMM_ID,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true },
      w(m.market),
      { pubkey: USDC_MINT, isSigner: false, isWritable: false },
      w(m.yesMint),
      w(m.noMint),
      w(m.vault),
      w(t.usdc),
      w(t.yes),
      w(t.no),
      w(DAO_USDC),
      w(getAssociatedTokenAddressSync(USDC_MINT, m.authority, true)),
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([SWAP, Buffer.from([dir]), u64(amountIn), u64(minOut)]),
  });
}

function claimIx(owner: PublicKey, m: MarketKeys, amount: bigint) {
  const t = userTokenAccounts(owner, m);
  const w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });
  return new TransactionInstruction({
    programId: PM_AMM_ID,
    keys: [
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: m.market, isSigner: false, isWritable: false },
      { pubkey: USDC_MINT, isSigner: false, isWritable: false },
      w(m.yesMint),
      w(m.noMint),
      w(m.vault),
      w(t.yes),
      w(t.no),
      w(t.usdc),
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([CLAIM, u64(amount)]),
  });
}

/** The swap needs the trader's YES and NO accounts to exist; `payer` funds them if missing. */
function ataIxs(owner: PublicKey, payer: PublicKey, m: MarketKeys) {
  const t = userTokenAccounts(owner, m);
  return [
    createAssociatedTokenAccountIdempotentInstruction(payer, t.yes, owner, m.yesMint),
    createAssociatedTokenAccountIdempotentInstruction(payer, t.no, owner, m.noMint),
  ];
}

export function buyIxs(owner: PublicKey, payer: PublicKey, m: MarketKeys, side: Outcome, usdcMicro: bigint, minOut: bigint) {
  return [...ataIxs(owner, payer, m), swapIx(owner, m, side === "yes" ? DIR.UsdcToYes : DIR.UsdcToNo, usdcMicro, minOut)];
}

export function sellIxs(owner: PublicKey, payer: PublicKey, m: MarketKeys, side: Outcome, tokens: bigint, minOut: bigint) {
  return [...ataIxs(owner, payer, m), swapIx(owner, m, side === "yes" ? DIR.YesToUsdc : DIR.NoToUsdc, tokens, minOut)];
}

export function claimIxs(owner: PublicKey, m: MarketKeys, winningTokens: bigint) {
  return [claimIx(owner, m, winningTokens)];
}

const tokenAmount = (data: Uint8Array | null | undefined) =>
  data && data.length >= 72 ? new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true) : 0n;

/** Balances of the trader's YES / NO tokens for each market (0 when the account doesn't exist). */
export async function fetchHoldings(conn: Connection, owner: PublicKey, markets: MarketKeys[]) {
  const keys = markets.flatMap((m) => {
    const t = userTokenAccounts(owner, m);
    return [t.yes, t.no];
  });
  const infos = keys.length ? await conn.getMultipleAccountsInfo(keys) : [];
  return markets.map((m, i) => ({ market: m.market.toBase58(), yes: tokenAmount(infos[2 * i]?.data), no: tokenAmount(infos[2 * i + 1]?.data) }));
}

/**
 * Exact quote: simulate the swap and read what lands in the receiving account.
 * `feePayer` must hold a little SOL (the sponsor, or the trader).
 */
export async function quote(conn: Connection, owner: PublicKey, feePayer: PublicKey, m: MarketKeys, dir: Dir, amountIn: bigint) {
  const t = userTokenAccounts(owner, m);
  const receive = dir === DIR.UsdcToYes ? t.yes : dir === DIR.UsdcToNo ? t.no : t.usdc;
  const before = tokenAmount((await conn.getAccountInfo(receive))?.data);
  const tx = new Transaction().add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: SWAP_UNITS }),
    ...ataIxs(owner, feePayer, m),
    swapIx(owner, m, dir, amountIn, 0n),
  );
  tx.feePayer = feePayer;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  const sim = await conn.simulateTransaction(tx.compileMessage(), undefined, [receive]).catch(async () =>
    // Older RPCs: legacy signature without accounts; fall back to "unknown".
    null,
  );
  if (!sim) throw new Error("Quote unavailable");
  if (sim.value.err) throw Object.assign(new Error(JSON.stringify(sim.value.err)), { logs: sim.value.logs ?? [] });
  const acc = sim.value.accounts?.[0];
  const after = acc ? tokenAmount(Buffer.from(acc.data[0], "base64")) : 0n;
  return after - before;
}
