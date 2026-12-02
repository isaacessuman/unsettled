import { connection as dynamicRequest } from "next/server";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ComputeBudgetProgram, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import { ACTION_HEADERS, actionError, clusterNote, conn, findStrike, fmtDateUtc, isKey, usdK, type Pick } from "@/lib/blink";
import { buyIxs, DIR, parseMarketKeys, quote, SWAP_UNITS, type Outcome } from "@/lib/cover";
import { USDC_MINT } from "@/lib/config";
import { allowed } from "@/lib/publicApi";

/**
 * Crash cover as a Solana Action (Blink): buy "SOL below $K on date T" (or "stays above")
 * from any Blink client, without visiting the site. The transaction is a plain pm-AMM
 * swap on an Unsettled ladder market; the buyer signs it and pays the network fee.
 */

const AMOUNTS = [5, 25, 100];
const MAX_USDC = 1_000;
const SLIPPAGE_BPS = 200n;

const sideOf = (s: string | null): Outcome => (s === "no" ? "no" : "yes");
const chanceOf = (p: Pick, side: Outcome) => (side === "yes" ? p.strike.probBelow! : 1 - p.strike.probBelow!);
const headline = (p: Pick, side: Outcome) => `SOL ${side === "yes" ? "below" : "above"} ${usdK(p.strike.strikeMicro)} on ${fmtDateUtc(p.ladder.expiryTs)}`;

export function OPTIONS() {
  return new Response(null, { headers: ACTION_HEADERS });
}

export async function GET(req: Request) {
  await dynamicRequest();
  if (!allowed(req, "blink", 120)) return actionError("Too many requests, try again in a minute", 429);
  const url = new URL(req.url);
  const side = sideOf(url.searchParams.get("side"));
  const market = url.searchParams.get("market");
  if (market && !isKey(market)) return actionError("Unknown market");
  let p: Pick | null;
  try {
    p = await findStrike(market);
  } catch {
    return actionError("Network unavailable, try again shortly", 503);
  }
  const icon = `${url.origin}/api/actions/cover/icon?${new URLSearchParams({ market: p?.strike.market ?? "", side })}`;
  if (!p) {
    return Response.json(
      {
        type: "action",
        icon,
        title: "Unsettled Crash cover",
        description: "This market has settled or is about to. Open Unsettled for the current ones.",
        label: "Closed",
        disabled: true,
        error: { message: "Market closed" },
      },
      { headers: ACTION_HEADERS },
    );
  }
  const chance = chanceOf(p, side);
  const href = (amount: string) => `${url.origin}/api/actions/cover?${new URLSearchParams({ market: p.strike.market, side })}&amount=${amount}`;
  const drop = p.spotMicro ? ` (${((p.strike.strikeMicro / p.spotMicro - 1) * 100).toFixed(0)}% from now)` : "";
  return Response.json(
    {
      type: "action",
      icon,
      title: `Get paid if ${headline(p, side)}`,
      description:
        `Each contract pays $1 if ${side === "yes" ? "SOL settles below" : "SOL stays at or above"} ${usdK(p.strike.strikeMicro)}${drop}, settled by Pyth. ` +
        `Market odds now ${(chance * 100).toFixed(1)}%, about ${(1 / chance).toFixed(1)}× your money if right. ` +
        `A PREDICT pm-AMM market run by Unsettled${clusterNote}.`,
      label: "Buy cover",
      links: {
        actions: [
          ...AMOUNTS.map((a) => ({ type: "transaction", label: `$${a}`, href: href(String(a)) })),
          {
            type: "transaction",
            label: "Buy cover",
            href: href("{amount}"),
            parameters: [{ type: "number", name: "amount", label: `USDC to spend (max ${MAX_USDC})`, required: true, min: 1, max: MAX_USDC }],
          },
        ],
      },
    },
    { headers: ACTION_HEADERS },
  );
}

export async function POST(req: Request) {
  if (!allowed(req, "blink-tx", 20)) return actionError("Too many requests, try again in a minute", 429);
  const url = new URL(req.url);
  const side = sideOf(url.searchParams.get("side"));
  const market = url.searchParams.get("market");
  const amount = Number(url.searchParams.get("amount"));
  if (!isKey(market)) return actionError("Unknown market");
  if (!Number.isFinite(amount) || amount < 1 || amount > MAX_USDC) return actionError(`Enter between $1 and $${MAX_USDC}`);
  let account: PublicKey;
  try {
    const body = (await req.json()) as { account?: string };
    account = new PublicKey(body.account ?? "");
  } catch {
    return actionError("Missing or invalid account");
  }

  const c = conn();
  let p: Pick | null;
  try {
    p = await findStrike(market);
  } catch {
    return actionError("Network unavailable, try again shortly", 503);
  }
  if (!p) return actionError("This market isn't open for new cover. Open Unsettled for the current ones.");

  const micro = BigInt(Math.round(amount * 1e6));
  const [info, usdcBal, lamports] = await Promise.all([
    c.getAccountInfo(new PublicKey(market!)),
    c.getTokenAccountBalance(getAssociatedTokenAddressSync(USDC_MINT, account)).catch(() => null),
    c.getBalance(account).catch(() => 0),
  ]);
  if (!info) return actionError("Market not found");
  if (!usdcBal || BigInt(usdcBal.value.amount) < micro) return actionError(`You need $${amount} of USDC on Solana in this wallet`);
  // Two outcome-token accounts (~0.002 SOL rent each, refundable) plus the fee.
  if (lamports < 0.005 * LAMPORTS_PER_SOL) return actionError("You need about 0.005 SOL for the network fee and token accounts");

  const m = parseMarketKeys(new PublicKey(market!), info.data);
  let out: bigint;
  try {
    out = await quote(c, account, account, m, side === "yes" ? DIR.UsdcToYes : DIR.UsdcToNo, micro);
  } catch {
    return actionError("Couldn't price this trade right now, try a smaller amount");
  }
  const minOut = (out * (10_000n - SLIPPAGE_BPS)) / 10_000n;
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: SWAP_UNITS }), ...buyIxs(account, account, m, side, micro, minOut));
  tx.feePayer = account;
  tx.recentBlockhash = (await c.getLatestBlockhash("confirmed")).blockhash;
  const payout = Number(out) / 1e6;
  return Response.json(
    {
      type: "transaction",
      transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
      message: `Covered: $${amount} pays $${payout.toFixed(2)} if ${headline(p, side)}. Manage it at ${url.origin}/cover`,
    },
    { headers: ACTION_HEADERS },
  );
}
