import { connection as dynamicRequest } from "next/server";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { IS_DEVNET, RPC_URL, USDC_MINT } from "@/lib/config";
import { clientIp } from "@/lib/publicApi";

/**
 * Devnet test faucet: mints 1,000 test USDC from our own test mint, plus a little devnet SOL
 * for wallets that have none. Only on devnet, and only with FAUCET_SECRET set (the test mint's
 * authority, a JSON byte array, server-only). Limits are per server instance:
 * one claim per wallet per hour, three per IP per hour, 300 per hour overall.
 */
const USDC_PER_CLAIM = 1_000 * 1e6;
const SOL_PER_CLAIM = 0.01 * LAMPORTS_PER_SOL;
const HOUR = 3_600_000;
const claims = new Map<string, number[]>();

function take(key: string, limit: number) {
  const now = Date.now();
  const recent = (claims.get(key) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= limit) return false;
  recent.push(now);
  claims.set(key, recent);
  if (claims.size > 20_000) for (const k of [...claims.keys()].slice(0, 5_000)) if (!k.startsWith("all")) claims.delete(k);
  return true;
}

let authority: Keypair | null | undefined;
function faucetKey() {
  if (authority === undefined) {
    try {
      authority = process.env.FAUCET_SECRET ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.FAUCET_SECRET))) : null;
    } catch {
      authority = null;
    }
  }
  return authority;
}

export async function POST(req: Request) {
  await dynamicRequest();
  const key = faucetKey();
  if (!IS_DEVNET || !key) return Response.json({ error: "The faucet only runs on devnet." }, { status: 404 });
  let owner: PublicKey;
  try {
    owner = new PublicKey((await req.json()).owner);
  } catch {
    return Response.json({ error: "Send { owner: <wallet address> }." }, { status: 400 });
  }
  const ip = clientIp(req);
  if (!take(`w:${owner.toBase58()}`, 1)) return Response.json({ error: "One claim per wallet per hour. Try again later." }, { status: 429 });
  if (!take(`ip:${ip}`, 3) || !take("all", 300)) return Response.json({ error: "The faucet is busy. Try again in a while." }, { status: 429 });

  const conn = new Connection(process.env.FAUCET_RPC_URL ?? RPC_URL, "confirmed");
  try {
    const ata = getAssociatedTokenAddressSync(USDC_MINT, owner, true);
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(key.publicKey, ata, owner, USDC_MINT),
      // FAUCET_MINT_AUTHORITY: a 1-of-2 SPL multisig (admin + this key), so the hosted faucet key can
      // mint test USDC without being the program's admin. Unset: this key is the mint authority itself.
      process.env.FAUCET_MINT_AUTHORITY
        ? createMintToInstruction(USDC_MINT, ata, new PublicKey(process.env.FAUCET_MINT_AUTHORITY), USDC_PER_CLAIM, [key.publicKey])
        : createMintToInstruction(USDC_MINT, ata, key.publicKey, USDC_PER_CLAIM),
    );
    const sol = await conn.getBalance(owner);
    const giveSol = sol < SOL_PER_CLAIM / 2;
    if (giveSol) tx.add(SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: owner, lamports: SOL_PER_CLAIM }));
    const sig = await conn.sendTransaction(tx, [key]);
    await conn.confirmTransaction(sig, "confirmed");
    return Response.json({ signature: sig, usdc: USDC_PER_CLAIM / 1e6, sol: giveSol ? SOL_PER_CLAIM / LAMPORTS_PER_SOL : 0 });
  } catch (e) {
    // Give the claim back so a failed send doesn't lock the wallet out for an hour.
    claims.get(`w:${owner.toBase58()}`)?.pop();
    return Response.json({ error: e instanceof Error ? e.message.slice(0, 200) : "Faucet failed" }, { status: 502 });
  }
}
