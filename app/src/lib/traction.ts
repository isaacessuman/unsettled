// Traction, counted from the chain: who used Unsettled and the pm-AMM markets it
// created, how much they traded and what fees that generated. Server-side only
// (it scans transaction history), served by /api/traction.
import { utils } from "@anchor-lang/core";
import { Connection, PublicKey, type VersionedTransactionResponse } from "@solana/web3.js";
import { fetchHistory, fetchSnapshot } from "./chain";
import { LOT_MICRO_PER_BP, PM_AMM_ID, USDC_MINT } from "./config";

export type Traction = {
  /** Unix seconds when this was computed. */
  at: number;
  excluded: number;
  pmAmm: { markets: number; traders: number; swaps: number; volumeMicro: number; feesMicro: number; creatorFeesMicro: number; lpDeposits: number };
  perp: { accounts: number; traders: number; trades: number; volumeMicro: number; feesMicro: number };
  /** Wallets that did anything at all (pm-AMM swaps, LP deposits or perp accounts). */
  users: number;
  /** True when a history scan hit its cap, so the numbers are a lower bound. */
  partial: boolean;
};

const SIG_LIMIT = 1000;
/** Hard caps on one scan, so a busy market can't turn /api/traction into thousands of RPC calls. */
const MAX_MARKETS = 60;
const MAX_TXS = 3000;
const disc = (b: number[]) => Buffer.from(b).toString("hex");
// Discriminators from the pm-AMM IDL (idls/pm_amm.json).
const SWAP = disc([248, 198, 158, 145, 225, 117, 135, 200]);
const DEPOSIT_LIQUIDITY = disc([245, 99, 59, 25, 151, 71, 233, 249]);
// swap accounts: signer, market, collateral_mint, yes_mint, no_mint, vault,
// user_collateral, user_yes, user_no, dao_usdc, creator_usdc, token_program
const A = { signer: 0, market: 1, userUsdc: 6, daoUsdc: 9, creatorUsdc: 10 };

/** Keepers, market makers and the admin are ours: they never count as users. */
export function excludedWallets(admin: string | undefined) {
  const env = (process.env.TRACTION_EXCLUDE ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return new Set([admin, ...env].filter(Boolean) as string[]);
}

function usdcDelta(tx: VersionedTransactionResponse, accountIndex: number) {
  type Bal = { accountIndex: number; mint: string; uiTokenAmount: { amount: string } };
  const find = (arr: Bal[] | null | undefined) =>
    arr?.find((b) => b.accountIndex === accountIndex && b.mint === USDC_MINT.toBase58());
  const pre = Number(find(tx.meta?.preTokenBalances)?.uiTokenAmount.amount ?? 0);
  const post = Number(find(tx.meta?.postTokenBalances)?.uiTokenAmount.amount ?? 0);
  return post - pre;
}

async function fetchTxs(conn: Connection, sigs: string[]) {
  const opts = { maxSupportedTransactionVersion: 0, commitment: "confirmed" as const };
  const out: (VersionedTransactionResponse | null)[] = [];
  for (let i = 0; i < sigs.length; i += 50) {
    const chunk = sigs.slice(i, i + 50);
    try {
      out.push(...(await conn.getTransactions(chunk, opts)));
    } catch {
      out.push(...(await Promise.all(chunk.map((s) => conn.getTransaction(s, opts).catch(() => null)))));
    }
  }
  return out;
}

export async function computeTraction(conn: Connection): Promise<Traction> {
  const snap = await fetchSnapshot(conn);
  const perp = snap.perp;
  const excluded = excludedWallets(perp?.admin);
  const counts = (w: string) => !excluded.has(w);
  let partial = false;

  // ---- pm-AMM: every market our ladders created
  const markets = snap.ladders.flatMap((l) => l.strikes.filter((s) => s.created).map((s) => s.market));
  const marketSet = new Set(markets);
  const sigSet = new Set<string>();
  if (markets.length > MAX_MARKETS) partial = true;
  for (const m of markets.slice(0, MAX_MARKETS)) {
    const sigs = await conn.getSignaturesForAddress(new PublicKey(m), { limit: SIG_LIMIT }).catch(() => []);
    if (sigs.length === SIG_LIMIT) partial = true;
    for (const s of sigs) if (!s.err) sigSet.add(s.signature);
  }
  const pmTraders = new Set<string>();
  const lps = new Set<string>();
  let swaps = 0, volumeMicro = 0, feesMicro = 0, creatorFeesMicro = 0, lpDeposits = 0;
  if (sigSet.size > MAX_TXS) partial = true;
  for (const tx of await fetchTxs(conn, [...sigSet].slice(0, MAX_TXS))) {
    if (!tx?.meta || tx.meta.err) continue;
    const keys = tx.transaction.message.getAccountKeys({ accountKeysFromLookups: tx.meta.loadedAddresses });
    const ixs = [
      ...tx.transaction.message.compiledInstructions.map((ix) => ({ p: ix.programIdIndex, a: ix.accountKeyIndexes, d: Buffer.from(ix.data) })),
      ...(tx.meta.innerInstructions ?? []).flatMap((g) => g.instructions.map((ix) => ({ p: ix.programIdIndex, a: ix.accounts, d: Buffer.from(utils.bytes.bs58.decode(ix.data)) }))),
    ];
    for (const ix of ixs) {
      if (!keys.get(ix.p)?.equals(PM_AMM_ID)) continue;
      const tag = ix.d.subarray(0, 8).toString("hex");
      const key = (i: number) => keys.get(ix.a[i])?.toBase58() ?? "";
      if (!marketSet.has(key(A.market))) continue;
      const signer = key(A.signer);
      if (tag === DEPOSIT_LIQUIDITY) {
        if (counts(signer)) { lps.add(signer); lpDeposits++; }
        continue;
      }
      if (tag !== SWAP || !counts(signer)) continue;
      swaps++;
      pmTraders.add(signer);
      volumeMicro += Math.abs(usdcDelta(tx, ix.a[A.userUsdc]));
      const creator = Math.max(0, usdcDelta(tx, ix.a[A.creatorUsdc]));
      creatorFeesMicro += creator;
      feesMicro += creator + Math.max(0, usdcDelta(tx, ix.a[A.daoUsdc]));
    }
  }

  // ---- perp: accounts on the book and the trade tape
  const owners = (perp?.traders ?? []).map((t) => t.owner).filter((o) => o !== PublicKey.default.toBase58());
  const accounts = owners.filter(counts);
  const hist = perp ? await fetchHistory(conn, perp.takerFeeBps, undefined, SIG_LIMIT) : null;
  if (hist?.full) partial = true;
  const perpTraders = new Set<string>();
  let trades = 0, perpVolume = 0;
  for (const f of hist?.fills ?? []) {
    const owner = perp?.traders[f.trader]?.owner;
    if (!owner || !counts(owner)) continue;
    trades++;
    perpTraders.add(owner);
    perpVolume += f.qty * f.priceBps * LOT_MICRO_PER_BP;
  }
  const perpFees = Math.round((perpVolume * (perp?.takerFeeBps ?? 0)) / 10_000);

  return {
    at: snap.now,
    excluded: excluded.size,
    pmAmm: { markets: markets.length, traders: pmTraders.size, swaps, volumeMicro, feesMicro, creatorFeesMicro, lpDeposits },
    perp: { accounts: accounts.length, traders: perpTraders.size, trades, volumeMicro: perpVolume, feesMicro: perpFees },
    users: new Set([...pmTraders, ...lps, ...accounts]).size,
    partial,
  };
}
