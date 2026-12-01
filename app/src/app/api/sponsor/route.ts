import { connection as dynamicRequest } from "next/server";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "@/lib/idl/unsettled.json";

/**
 * Gasless trading: this server pays the Solana network fee for transactions
 * that call only the Unsettled program, or trade / claim on pm-AMM markets
 * Unsettled created (Crash cover), including the trader's token accounts for
 * those outcome tokens (rent capped per trader and per hour). The trader still
 * signs everything that touches their money; the sponsor key only pays.
 *
 * Off unless FEE_PAYER_SECRET (a JSON byte array, server-only — never NEXT_PUBLIC)
 * is set. Keep that wallet topped up with a little SOL and nothing else.
 */

const PROGRAM_ID = new PublicKey(idl.address);
const PM_AMM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const ATA_PROGRAM = ASSOCIATED_TOKEN_PROGRAM_ID;
const TOKEN_PROGRAM = TOKEN_PROGRAM_ID;
/** Creator of every ladder market: pm-AMM trades are sponsored only on markets it created. */
const WALLET_PDA = PublicKey.findProgramAddressSync([Buffer.from("wallet")], PROGRAM_ID)[0];
const PM_SWAP = "f8c69e91e17587c8";
const PM_CLAIM = "a1d7183b0eecf2dd";
// Creating a token account costs ~0.002 SOL of rent that the owner could later reclaim,
// so new accounts paid for by the sponsor are capped per trader and overall.
const MAX_NEW_ACCOUNTS_PER_TRADER = Number(process.env.SPONSOR_MAX_ACCOUNTS_PER_TRADER ?? 8);
const MAX_NEW_ACCOUNTS_PER_HOUR = Number(process.env.SPONSOR_MAX_ACCOUNTS_PER_HOUR ?? 40);
const COMPUTE_BUDGET = ComputeBudgetProgram.programId;
const RPC = process.env.SPONSOR_RPC_URL ?? process.env.NEXT_PUBLIC_RPC_URL ?? "http://127.0.0.1:8899";
const MAX_PER_HOUR = Number(process.env.SPONSOR_MAX_PER_HOUR ?? 60);

let sponsor: Keypair | null | undefined;
function getSponsor() {
  if (sponsor !== undefined) return sponsor;
  const raw = process.env.FEE_PAYER_SECRET;
  try {
    sponsor = raw ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw))) : null;
  } catch {
    sponsor = null;
  }
  return sponsor;
}

// Best-effort per-trader limit. Resets when the server restarts; fine for a hackathon demo.
const usage = new Map<string, number[]>();
function allow(owner: string) {
  const now = Date.now();
  const recent = (usage.get(owner) ?? []).filter((t) => now - t < 3_600_000);
  if (recent.length >= MAX_PER_HOUR) return false;
  recent.push(now);
  usage.set(owner, recent);
  return true;
}

const accountsByTrader = new Map<string, number>();
let accountsThisHour: number[] = [];
function allowAccounts(owner: string, n: number) {
  if (n === 0) return true;
  const now = Date.now();
  accountsThisHour = accountsThisHour.filter((t) => now - t < 3_600_000);
  const mine = accountsByTrader.get(owner) ?? 0;
  if (mine + n > MAX_NEW_ACCOUNTS_PER_TRADER || accountsThisHour.length + n > MAX_NEW_ACCOUNTS_PER_HOUR) return false;
  accountsByTrader.set(owner, mine + n);
  for (let i = 0; i < n; i++) accountsThisHour.push(now);
  return true;
}

const bad = (msg: string, status = 400) => Response.json({ error: msg }, { status });

export async function GET() {
  await dynamicRequest();
  const s = getSponsor();
  return Response.json({ enabled: !!s, feePayer: s?.publicKey.toBase58() ?? null });
}

export async function POST(req: Request) {
  const s = getSponsor();
  if (!s) return bad("Gasless trading is off on this deployment", 501);

  let tx: Transaction;
  try {
    const body = (await req.json()) as { tx?: string };
    tx = Transaction.from(Buffer.from(body.tx ?? "", "base64"));
  } catch {
    return bad("Couldn't read the transaction");
  }

  // 1. Every other signer must already have signed: that's the trader.
  if (!tx.feePayer?.equals(s.publicKey)) return bad("Fee payer must be the sponsor");
  if (tx.instructions.length === 0 || tx.instructions.length > 8) return bad("Unexpected transaction shape");
  const others = tx.signatures.filter((sig) => !sig.publicKey.equals(s.publicKey));
  if (others.length !== 1 || !others[0].signature) return bad("Trader signature missing");
  const trader = others[0].publicKey;
  const owner = trader.toBase58();

  // 2. Only Unsettled, pm-AMM trades on our own markets, and the trader's token accounts for them.
  const conn = new Connection(RPC, "confirmed");
  const pmMarkets: PublicKey[] = [];
  const atas: { ata: PublicKey; mint: PublicKey }[] = [];
  for (const ix of tx.instructions) {
    if (ix.programId.equals(COMPUTE_BUDGET)) {
      // Only a compute-unit limit (type 2). A priority fee (type 3) would be paid by us.
      if (ix.data[0] !== 2) return bad("Priority fees aren't sponsored");
      continue;
    }
    if (ix.programId.equals(ATA_PROGRAM)) {
      // CreateIdempotent only: [payer, ata, owner, mint, system, token]. The sponsor may pay rent, for the trader's own account.
      const [payer, ata, ataOwner, mint, , tokenProgram] = ix.keys.map((k) => k.pubkey);
      if (ix.data.length !== 1 || ix.data[0] !== 1 || ix.keys.length !== 6) return bad("Only token-account creation is sponsored");
      if (!payer.equals(s.publicKey) && !payer.equals(trader)) return bad("Unexpected rent payer");
      if (!ataOwner.equals(trader) || !tokenProgram.equals(TOKEN_PROGRAM)) return bad("Token accounts must belong to the trader");
      atas.push({ ata, mint });
      continue;
    }
    if (ix.keys.some((k) => k.pubkey.equals(s.publicKey))) return bad("Sponsor can't be used inside an instruction");
    if (ix.programId.equals(PROGRAM_ID)) continue;
    if (ix.programId.equals(PM_AMM_ID)) {
      const tag = ix.data.subarray(0, 8).toString("hex");
      if (tag !== PM_SWAP && tag !== PM_CLAIM) return bad("Only pm-AMM trades and claims are sponsored");
      if (!ix.keys[0]?.pubkey.equals(trader)) return bad("The trader must sign the pm-AMM trade");
      pmMarkets.push(ix.keys[1].pubkey);
      continue;
    }
    return bad("Only Unsettled and its ladder markets are sponsored");
  }
  // pm-AMM markets must be ones Unsettled created; token accounts must be for their outcome tokens.
  const mints = new Set<string>();
  if (pmMarkets.length) {
    const infos = await conn.getMultipleAccountsInfo(pmMarkets);
    for (const info of infos) {
      if (!info || !info.owner.equals(PM_AMM_ID) || !new PublicKey(info.data.subarray(8, 40)).equals(WALLET_PDA)) return bad("Not an Unsettled ladder market");
      mints.add(new PublicKey(info.data.subarray(80, 112)).toBase58());
      mints.add(new PublicKey(info.data.subarray(112, 144)).toBase58());
    }
  }
  if (atas.some((a) => !mints.has(a.mint.toBase58()))) return bad("Token accounts are sponsored only for ladder outcome tokens");
  const sponsoredAtas = tx.instructions.filter((ix) => ix.programId.equals(ATA_PROGRAM) && ix.keys[0].pubkey.equals(s.publicKey)).map((ix) => ix.keys[1].pubkey);
  const missing = sponsoredAtas.length ? (await conn.getMultipleAccountsInfo(sponsoredAtas)).filter((a) => !a).length : 0;

  if (!allow(owner)) return bad("Too many sponsored transactions this hour. Try again later or pay the fee yourself.", 429);
  if (!allowAccounts(owner, missing)) return bad("Too many new token accounts sponsored. Try again later or pay the fee yourself.", 429);

  // 3. Sign as fee payer, check it would succeed, send.
  tx.partialSign(s);
  if (!tx.verifySignatures()) return bad("Signatures don't match the transaction");
  const sim = await conn.simulateTransaction(tx);
  if (sim.value.err) return Response.json({ error: JSON.stringify(sim.value.err), logs: sim.value.logs ?? [] }, { status: 422 });
  try {
    const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    return Response.json({ sig });
  } catch (e) {
    return bad(e instanceof Error ? e.message : "Send failed", 502);
  }
}
