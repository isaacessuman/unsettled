import { connection as dynamicRequest } from "next/server";
import { BorshCoder, type Idl } from "@anchor-lang/core";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import idl from "@/lib/idl/unsettled.json";
import { RPC_URL, USDC_MINT } from "@/lib/config";

/**
 * Gasless trading: this server pays the Solana network fee for transactions the
 * trader has already signed, when every instruction is one of:
 * - an Unsettled instruction the trader signs (deposit, trade, withdraw, …);
 * - a pm-AMM swap or claim on a market Unsettled created (Crash cover);
 * - a USDC transfer out of the trader's own wallet (so email users can cash out);
 * - creating the trader's outcome-token account, or the recipient's USDC account;
 * - a compute-unit limit (never a priority fee).
 * The sponsor key only pays fees and capped rent; it never signs for anyone's money.
 *
 * Off unless FEE_PAYER_SECRET (a JSON byte array, server-only — never NEXT_PUBLIC)
 * is set. Keep that wallet topped up with a little SOL and nothing else: its balance
 * is the hard ceiling on what abuse can cost. Limits below are per server instance.
 */

const PROGRAM_ID = new PublicKey(idl.address);
const PM_AMM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const COMPUTE_BUDGET = ComputeBudgetProgram.programId;
/** Creator of every ladder market: pm-AMM trades are sponsored only on markets it created. */
const WALLET_PDA = PublicKey.findProgramAddressSync([Buffer.from("wallet")], PROGRAM_ID)[0];
const PM_SWAP = "f8c69e91e17587c8";
const PM_CLAIM = "a1d7183b0eecf2dd";
const coder = new BorshCoder(idl as Idl);
/** Unsettled instructions that need the trader's signature. Permissionless cranks are not sponsored. */
const TRADER_SIGNED = new Set(["register_trader", "deposit", "withdraw", "place_order", "cancel_order", "set_triggers", "liquidate", "close_trader"]);
/** A new seat is sponsored only with a real deposit in the same transaction. */
const MIN_SEAT_DEPOSIT = 1_000_000;

const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const MAX_PER_TRADER_HOUR = num(process.env.SPONSOR_MAX_PER_HOUR, 60);
const MAX_PER_IP_HOUR = num(process.env.SPONSOR_MAX_PER_IP_HOUR, 120);
const MAX_TOTAL_HOUR = num(process.env.SPONSOR_MAX_TOTAL_PER_HOUR, 1_500);
/** Every request (sent or not) counts here, so failing requests can't burn RPC credit for free. */
const MAX_REQUESTS_PER_IP_HOUR = num(process.env.SPONSOR_MAX_REQUESTS_PER_IP_HOUR, 300);
/** Smallest sponsored USDC send: a zero or dust send could only farm account rent. */
const MIN_SEND_MICRO = 1_000_000;
// Creating a token account costs ~0.002 SOL of rent that its owner could later reclaim,
// so new accounts paid for by the sponsor are capped per trader and overall.
const MAX_NEW_ACCOUNTS_PER_TRADER = num(process.env.SPONSOR_MAX_ACCOUNTS_PER_TRADER, 8);
const MAX_NEW_ACCOUNTS_PER_HOUR = num(process.env.SPONSOR_MAX_ACCOUNTS_PER_HOUR, 40);
const RPC = process.env.SPONSOR_RPC_URL ?? RPC_URL;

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

// ---- limits (best-effort, in memory)
const HOUR = 3_600_000;
const buckets = new Map<string, number[]>();
function recent(key: string) {
  const now = Date.now();
  const r = (buckets.get(key) ?? []).filter((t) => now - t < HOUR);
  if (r.length) buckets.set(key, r);
  else buckets.delete(key);
  return r;
}
/**
 * Checks and books `n` uses of every bucket in one synchronous step (no await in
 * between), so parallel requests can't all pass the check before any is counted.
 * Returns an undo for requests that end up not being sent.
 */
function reserve(limits: [string, number, number][]): (() => void) | null {
  if (!limits.every(([k, max, n]) => recent(k).length + n <= max)) return null;
  const now = Date.now();
  for (const [k, , n] of limits) if (n) buckets.set(k, [...recent(k), ...Array(n).fill(now)]);
  if (buckets.size > 50_000) for (const k of [...buckets.keys()].slice(0, 10_000)) buckets.delete(k);
  return () => {
    for (const [k, , n] of limits) {
      const r = buckets.get(k);
      if (!r) continue;
      for (let i = 0; i < n; i++) {
        const j = r.lastIndexOf(now);
        if (j >= 0) r.splice(j, 1);
      }
    }
  };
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
  // Behind Vercel (or any proxy that overwrites these), the first forwarded address is the client.
  const ip = req.headers.get("x-vercel-forwarded-for") || req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
  if (!reserve([[`req:${ip}`, MAX_REQUESTS_PER_IP_HOUR, 1]])) return bad("Too many requests. Try again later or pay the fee yourself.", 429);

  let tx: Transaction;
  try {
    const body = (await req.json()) as { tx?: string };
    tx = Transaction.from(Buffer.from(body.tx ?? "", "base64"));
  } catch {
    return bad("Couldn't read the transaction");
  }

  // 1. Exactly two signers: the sponsor (fee payer) and the trader, who has signed.
  if (!tx.feePayer?.equals(s.publicKey)) return bad("Fee payer must be the sponsor");
  if (tx.instructions.length === 0 || tx.instructions.length > 8) return bad("Unexpected transaction shape");
  const others = tx.signatures.filter((sig) => !sig.publicKey.equals(s.publicKey));
  if (others.length !== 1 || !others[0].signature) return bad("Trader signature missing");
  const trader = others[0].publicKey;
  const owner = trader.toBase58();
  const traderUsdc = getAssociatedTokenAddressSync(USDC_MINT, trader);

  // 2. Every instruction must be on the list, and at least one must do something for the trader.
  const pmMarkets: PublicKey[] = [];
  const atas: Ata[] = [];
  const usdcRecipients = new Set<string>();
  const names: string[] = [];
  let seatDeposit = 0;
  let useful = 0;
  for (const ix of tx.instructions) {
    if (ix.programId.equals(COMPUTE_BUDGET)) {
      // Only a compute-unit limit (type 2). A priority fee (type 3) would be paid by us.
      if (ix.data[0] !== 2) return bad("Priority fees aren't sponsored");
      continue;
    }
    if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      // CreateIdempotent only: [payer, ata, owner, mint, system, token].
      if (ix.data.length !== 1 || ix.data[0] !== 1 || ix.keys.length !== 6) return bad("Only token-account creation is sponsored");
      const [payer, ata, ataOwner, mint, , tokenProgram] = ix.keys.map((k) => k.pubkey);
      if (!payer.equals(s.publicKey) && !payer.equals(trader)) return bad("Unexpected rent payer");
      if (!tokenProgram.equals(TOKEN_PROGRAM_ID)) return bad("Unexpected token program");
      atas.push({ ata, mint, owner: ataOwner, payer });
      continue;
    }
    if (ix.keys.some((k) => k.pubkey.equals(s.publicKey))) return bad("Sponsor can't be used inside an instruction");
    if (ix.programId.equals(PROGRAM_ID)) {
      let name: string | undefined;
      let data: Record<string, unknown> = {};
      try {
        const d = coder.instruction.decode(Buffer.from(ix.data));
        name = d?.name;
        data = (d?.data ?? {}) as Record<string, unknown>;
      } catch {}
      if (!name || !TRADER_SIGNED.has(name)) return bad("Only instructions you sign are sponsored");
      if (!ix.keys.some((k) => k.isSigner && k.pubkey.equals(trader))) return bad("The trader must sign every Unsettled instruction");
      if (name === "deposit") seatDeposit = Math.max(seatDeposit, Number(String(data.amount ?? 0)));
      names.push(name);
      useful++;
      continue;
    }
    if (ix.programId.equals(PM_AMM_ID)) {
      const tag = ix.data.subarray(0, 8).toString("hex");
      if (tag !== PM_SWAP && tag !== PM_CLAIM) return bad("Only pm-AMM trades and claims are sponsored");
      if (ix.keys.length < 10 || !ix.keys[0].pubkey.equals(trader)) return bad("The trader must sign the pm-AMM trade");
      pmMarkets.push(ix.keys[1].pubkey);
      useful++;
      continue;
    }
    if (ix.programId.equals(TOKEN_PROGRAM_ID)) {
      // TransferChecked of USDC out of the trader's own account: [source, mint, dest, authority].
      if (ix.data[0] !== 12 || ix.keys.length !== 4) return bad("Only USDC transfers are sponsored");
      const [source, mint, dest, authority] = ix.keys.map((k) => k.pubkey);
      if (!mint.equals(USDC_MINT) || !source.equals(traderUsdc) || !authority.equals(trader)) return bad("Only USDC from your own wallet");
      if (dest.equals(traderUsdc)) return bad("Can't send to yourself");
      if (ix.data.length < 10 || ix.data.readBigUInt64LE(1) < BigInt(MIN_SEND_MICRO)) return bad("Sponsored sends start at $1");
      usdcRecipients.add(dest.toBase58());
      useful++;
      continue;
    }
    return bad("Only Unsettled and its ladder markets are sponsored");
  }
  if (!useful) return bad("Nothing to sponsor");
  if (names.includes("register_trader") && seatDeposit < MIN_SEAT_DEPOSIT) return bad("A new seat needs a deposit of at least $1 in the same transaction");

  // Book the budgets now, before any await; undo them if the transaction isn't sent.
  // Every token account the sponsor would pay rent for counts, existing or not.
  const newAccounts = atas.filter((a) => a.payer.equals(s.publicKey)).length;
  const undo = reserve([
    [`t:${owner}`, MAX_PER_TRADER_HOUR, 1],
    [`ip:${ip}`, MAX_PER_IP_HOUR, 1],
    ["all", MAX_TOTAL_HOUR, 1],
    [`a:${owner}`, MAX_NEW_ACCOUNTS_PER_TRADER, newAccounts],
    ["a:all", MAX_NEW_ACCOUNTS_PER_HOUR, newAccounts],
  ]);
  if (!undo) return bad("Too many sponsored transactions right now. Try again later or pay the fee yourself.", 429);
  const res = await relay(s, tx, trader, pmMarkets, atas, usdcRecipients).catch(() => bad("Network unavailable, try again", 503));
  // 200 = sent; 502 = we tried to send, so it may have landed. Anything else wasn't sent.
  if (res.status !== 200 && res.status !== 502) undo();
  return res;
}

type Ata = { ata: PublicKey; mint: PublicKey; owner: PublicKey; payer: PublicKey };

async function relay(s: Keypair, tx: Transaction, trader: PublicKey, pmMarkets: PublicKey[], atas: Ata[], usdcRecipients: Set<string>): Promise<Response> {

  // Token accounts: the trader's own outcome-token accounts on our markets, or the USDC
  // account of a recipient the trader is paying in this transaction.
  const conn = new Connection(RPC, "confirmed");
  const mints = new Set<string>();
  if (pmMarkets.length) {
    const infos = await conn.getMultipleAccountsInfo(pmMarkets).catch(() => null);
    if (!infos) return bad("Network unavailable, try again", 503);
    for (const info of infos) {
      if (!info || !info.owner.equals(PM_AMM_ID) || info.data.length < 144 || !new PublicKey(info.data.subarray(8, 40)).equals(WALLET_PDA)) return bad("Not an Unsettled ladder market");
      mints.add(new PublicKey(info.data.subarray(80, 112)).toBase58());
      mints.add(new PublicKey(info.data.subarray(112, 144)).toBase58());
    }
  }
  for (const a of atas) {
    const outcome = a.owner.equals(trader) && mints.has(a.mint.toBase58());
    const recipient = a.mint.equals(USDC_MINT) && usdcRecipients.has(a.ata.toBase58());
    if (!outcome && !recipient) return bad("Token accounts are sponsored only for ladder outcome tokens or a USDC recipient");
  }

  // 3. Sign as fee payer, simulate the exact bytes we will send (signatures checked), send.
  tx.partialSign(s);
  if (!tx.verifySignatures()) return bad("Signatures don't match the transaction");
  const raw = tx.serialize();
  const sim = await conn.simulateTransaction(VersionedTransaction.deserialize(raw), { sigVerify: true, replaceRecentBlockhash: false }).catch(() => null);
  if (!sim) return bad("Network unavailable, try again", 503);
  if (sim.value.err) return Response.json({ error: JSON.stringify(sim.value.err), logs: sim.value.logs ?? [] }, { status: 422 });
  try {
    const sig = await conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 });
    // The client rebroadcasts these exact bytes until they confirm or expire.
    return Response.json({ sig, tx: raw.toString("base64") });
  } catch (e) {
    return bad(e instanceof Error ? e.message : "Send failed", 502);
  }
}
