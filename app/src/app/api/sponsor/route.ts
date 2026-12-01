import { connection as dynamicRequest } from "next/server";
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";
import idl from "@/lib/idl/unsettled.json";

/**
 * Gasless trading: this server pays the Solana network fee for transactions
 * that only call the Unsettled program. The trader still signs everything
 * that touches their money; the sponsor key only signs as fee payer.
 *
 * Off unless FEE_PAYER_SECRET (a JSON byte array, server-only — never NEXT_PUBLIC)
 * is set. Keep that wallet topped up with a little SOL and nothing else.
 */

const PROGRAM_ID = new PublicKey(idl.address);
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

  // 1. We must be the fee payer, and nothing else.
  if (!tx.feePayer?.equals(s.publicKey)) return bad("Fee payer must be the sponsor");
  for (const ix of tx.instructions) {
    if (ix.programId.equals(COMPUTE_BUDGET)) {
      // Only a compute-unit limit (type 2). A priority fee (type 3) would be paid by us.
      if (ix.data[0] !== 2) return bad("Priority fees aren't sponsored");
      continue;
    }
    if (!ix.programId.equals(PROGRAM_ID)) return bad("Only Unsettled instructions are sponsored");
    if (ix.keys.some((k) => k.pubkey.equals(s.publicKey))) return bad("Sponsor can't be used inside an instruction");
  }
  if (tx.instructions.length === 0 || tx.instructions.length > 8) return bad("Unexpected transaction shape");

  // 2. Every other signer must already have signed (the trader).
  const others = tx.signatures.filter((sig) => !sig.publicKey.equals(s.publicKey));
  if (others.length === 0 || others.some((sig) => !sig.signature)) return bad("Trader signature missing");
  const owner = others[0].publicKey.toBase58();
  if (!allow(owner)) return bad("Too many sponsored transactions this hour. Try again later or pay the fee yourself.", 429);

  // 3. Sign as fee payer, check it would succeed, send.
  tx.partialSign(s);
  if (!tx.verifySignatures()) return bad("Signatures don't match the transaction");
  const conn = new Connection(RPC, "confirmed");
  const sim = await conn.simulateTransaction(tx);
  if (sim.value.err) return Response.json({ error: JSON.stringify(sim.value.err), logs: sim.value.logs ?? [] }, { status: 422 });
  try {
    const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    return Response.json({ sig });
  } catch (e) {
    return bad(e instanceof Error ? e.message : "Send failed", 502);
  }
}
