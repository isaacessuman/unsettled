"use client";
import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useMarket } from "@/lib/store";
import {
  CONFIG_PDA,
  INDEX_PDA,
  IS_DEVNET,
  IS_LOCAL,
  PERP_PDA,
  PM_AMM_ID,
  PROGRAM_ID,
  PYTH_SOL_USD,
  USDC_MINT,
  VAULT_PDA,
  WALLET_PDA,
  explorerAccount,
  explorerTx,
} from "@/lib/config";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { PublicKey } from "@solana/web3.js";
import { pendingFunding, shortKey } from "@/lib/math";
import type { Traction } from "@/lib/traction";

// pm-AMM pays half of every ladder swap fee to the market creator: our wallet PDA.
const LADDER_FEES = getAssociatedTokenAddressSync(USDC_MINT, WALLET_PDA, true);
import { Card, Usd } from "./ui";
import { PageHero } from "./PageHero";

type Activity = { sig: string; time: number; ix: string; ok: boolean };

/** Instruction name → plain words. Anything missing falls back to the raw name. */
const IX_LABEL: Record<string, string> = {
  UpdateIndex: "FEAR30 recomputed",
  PlaceOrder: "Order placed",
  CancelOrder: "Order cancelled",
  Deposit: "Deposit",
  Withdraw: "Withdraw",
  CrankFunding: "Funding settled",
  Liquidate: "Liquidation",
  SetTriggers: "TP / SL set",
  ExecuteTrigger: "TP / SL fired",
  CreateLadder: "Ladder opened",
  CreateLadderMarket: "Strike market opened",
  ResolveLadderMarket: "Resolved from Pyth",
  RegisterTrader: "Account opened",
  InitPerp: "Market created",
  SweepFees: "Protocol fees swept",
  WithdrawProtocolFees: "Protocol fees withdrawn",
  SetRiskParams: "Risk limits changed",
  InitializeConfig: "Program set up",
};

function useActivity() {
  const { connection } = useConnection();
  const [rows, setRows] = useState<Activity[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const sigs = await connection.getSignaturesForAddress(PROGRAM_ID, { limit: 40 });
        const txs = await connection.getTransactions(
          sigs.map((s) => s.signature),
          { maxSupportedTransactionVersion: 0, commitment: "confirmed" },
        );
        const out: Activity[] = [];
        txs.forEach((tx, i) => {
          const logs = tx?.meta?.logMessages ?? [];
          const names = logs
            .map((l) => /^Program log: Instruction: (\w+)/.exec(l)?.[1])
            .filter((x): x is string => !!x && x !== "Transfer" && x !== "TransferChecked");
          const uniq = [...new Set(names)];
          out.push({
            sig: sigs[i].signature,
            time: sigs[i].blockTime ?? 0,
            ix: uniq.map((n) => IX_LABEL[n] ?? n).join(" + ") || "Program call",
            ok: !sigs[i].err,
          });
        });
        if (live) setRows(out);
      } catch {
        if (live) setRows((r) => r ?? []);
      }
    };
    load();
    const t = setInterval(load, 20_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [connection]);
  return rows;
}

function useTokenBalance(account: PublicKey) {
  const { connection } = useConnection();
  const [bal, setBal] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      connection
        .getTokenAccountBalance(account)
        .then((r) => live && setBal(Number(r.value.amount)))
        .catch(() => {});
    load();
    const t = setInterval(load, 10_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [connection, account]);
  return bal;
}

const ago = (now: number, t: number) => {
  const s = Math.max(0, now - t);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
};

const TESTS = [
  { n: "29", t: "Unit tests", b: "Matching, margin, funding, partial liquidation, reduce-only margin, triggers, the FEAR30 maths and the public feed reader, in programs/unsettled/src." },
  { n: "20 × 1,500", t: "Random-trading fuzz", b: "20 seeds of 1,500 random orders, cancels, price moves, liquidations and TP/SL. After every step: vault covers every claim, open interest matches positions." },
  { n: "11", t: "Ladder tests on a VM", b: "Create, price, resolve at the exact expiry price (posted Hermes update or push feed), reject early, late or unverified prices, only the upgrade authority can initialise, admin-only fee sweep. Runs the real pm-AMM program." },
  { n: "6", t: "Perp tests on a VM", b: "Deposit → trade → funding → partial liquidation → withdraw end to end, a stranger firing your take-profit, 24 h timelocked risk changes, idle seats freed, and admin fee withdrawal that can't touch traders' money." },
];

const REAL: { what: string; status: "real" | "fork" | "not-yet"; note: string }[] = [
  { what: "Unsettled program (index, order book, margin, funding, liquidations, TP/SL)", status: "real", note: "One Anchor program, ~390 KB. Every number on this site is read from its accounts." },
  { what: "PREDICT pm-AMM markets the index reads", status: "real", note: "The real mainnet program, cloned onto the fork. It is not audited, which is why open interest is capped by its liquidity." },
  { what: "Pyth SOL/USD price account", status: "real", note: "The real mainnet account and decoder. On the fork our keeper writes fresh prices into it so time can move." },
  { what: "USDC", status: "real", note: "The real mainnet mint. On the fork, test USDC is minted by a cheat-code, so it's worth nothing." },
  { what: "Liquidity and other traders", status: "fork", note: "A demo market-maker and the keeper quote both sides so the book isn't empty. On mainnet these are real people." },
  { what: "SOL price moves", status: "fork", note: "Simulated on the fork so you can see FEAR30 react. On mainnet it's the live Pyth feed." },
  { what: "Volmex SVIV comparison", status: "real", note: "Live from Volmex's public API. Our FEAR30 on the fork is built from demo ladders, so the gap is meaningful only on mainnet." },
  { what: "Audit", status: "not-yet", note: "Not audited. Fuzzed and tested, but don't put money in it you can't lose." },
  { what: "Crash cover", status: "real", note: "Buying and selling outcome tokens is a real swap on the pm-AMM markets FEAR30 reads; winners claim $1 each after Pyth settles the market." },
  { what: "Big move and Range", status: "real", note: "Two ladder strikes bought together, one approval. Each leg is its own pm-AMM swap, because two swaps need more compute than one Solana transaction allows." },
  { what: "Crash cover Blinks", status: "real", note: "Every strike is a Solana Action: a shared link becomes a buy button in wallets and on X. Unfurling on X needs the live domain registered with Dialect." },
  { what: "FEAR30 public feed", status: "real", note: "Any Solana program can read the index for free with unsettled::feed::read_fear30 (checks owner, address, freshness). Also at /api/fear30." },
  { what: "Public API", status: "real", note: "Free and keyless: FEAR30, its history, SOL crash odds by strike and the perp's book, rate-limited per IP. See /developers." },
  { what: "Gasless trading", status: "real", note: "Our server pays the network fee for Unsettled transactions and trades on our own pm-AMM markets; you still sign every one. On whenever a fee-payer key is configured." },
  { what: "Email and passkey login", status: "real", note: "Turnkey embedded wallets: each user gets their own Solana key, held in secure enclaves. Neither Turnkey nor Unsettled can sign alone, and users can export the key." },
];

const BADGE = {
  real: "bg-signal/15 text-signal",
  fork: "bg-bone/10 text-bone",
  "not-yet": "bg-alert/15 text-alert",
} as const;
const BADGE_TEXT = { real: "Real", fork: IS_LOCAL ? "Fork only" : "Demo", "not-yet": "Not yet" } as const;

export function ProofView() {
  const { snap } = useMarket();
  const perp = snap?.perp;
  const vault = useTokenBalance(VAULT_PDA);
  const ladderFees = useTokenBalance(LADDER_FEES);
  const activity = useActivity();
  const now = snap?.now ?? 0;

  const owed = perp
    ? perp.traders.reduce((s, t) => s + t.collateral + t.quote - pendingFunding(perp, t), 0) + perp.insurance + perp.protocolFees
    : null;
  const surplus = vault !== null && owed !== null ? vault - owed : null;
  const solvent = surplus !== null && surplus >= 0;
  const longs = perp ? perp.traders.reduce((s, t) => s + Math.max(0, t.position), 0) : null;
  const shorts = perp ? perp.traders.reduce((s, t) => s + Math.max(0, -t.position), 0) : null;

  const accounts = [
    { k: "Program", v: PROGRAM_ID.toBase58(), b: "The code. Everything below is owned by it." },
    { k: "FEAR30 index", v: INDEX_PDA.toBase58(), b: "Latest FEAR30, its smoothed value, and which ladders fed it." },
    { k: "Perp market", v: PERP_PDA.toBase58(), b: "Order book, every trader's position and margin." },
    { k: "USDC vault", v: VAULT_PDA.toBase58(), b: "Holds all collateral. Only the program can move it." },
    { k: "Config", v: CONFIG_PDA.toBase58(), b: "Risk limits and the admin key." },
    { k: "Pyth SOL/USD", v: PYTH_SOL_USD.toBase58(), b: "Settles every ladder." },
    { k: "PREDICT pm-AMM", v: PM_AMM_ID.toBase58(), b: "The prediction markets FEAR30 is read from." },
    { k: "USDC mint", v: USDC_MINT.toBase58(), b: "Circle's USDC." },
  ];

  return (
    <div>
      <PageHero
        art="proof"
        side="left"
        eyebrow="Proof"
        title="Don't trust us. Check."
        sub="Every balance, price and trade here is read straight from Solana. This page shows where to look, checks the vault adds up right now, and says plainly what is real and what is still a demo."
      />
      <div className="mx-auto max-w-[1400px] px-4 sm:px-6">
      <div className="mt-12 grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <Card title="Can the vault pay everyone?" right={<span className="text-[11px] text-faint">checked live, every 10s</span>}>
          <div className="p-5">
            <div className="flex items-center gap-3">
              <span className={`grid size-14 shrink-0 place-items-center rounded-full border-2 text-2xl ${surplus === null ? "border-graphite text-muted" : solvent ? "border-signal text-signal shadow-[0_0_24px_-4px_var(--color-signal)]" : "border-alert text-alert"}`}>
                {surplus === null ? "…" : solvent ? "✓" : "!"}
              </span>
              <div>
                <div className="text-2xl font-semibold tracking-tight">
                  {surplus === null ? "Checking…" : solvent ? "Yes. Every dollar owed is in the vault." : "Short. The vault holds less than it owes."}
                </div>
                <div className="text-sm text-muted">Vault USDC ≥ all collateral, realised P&amp;L, funding owed, insurance and fees.</div>
              </div>
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
              <Item k="In the vault"><Usd micro={vault} /></Item>
              <Item k="Owed to traders + fund"><Usd micro={owed} /></Item>
              <Item k="Surplus"><Usd micro={surplus} className={surplus !== null && surplus < 0 ? "text-alert" : "text-signal"} /></Item>
              <Item k="Insurance fund"><Usd micro={perp?.insurance} /></Item>
              <Item k="Protocol revenue held"><Usd micro={perp && ladderFees !== null ? perp.protocolFees + ladderFees : null} /></Item>
              <Item k="Bad debt ever"><Usd micro={perp?.badDebt} className={perp && perp.badDebt > 0 ? "text-alert" : ""} /></Item>
              <Item k="Longs = shorts">
                <span className="num">{longs === null ? "—" : `${longs.toLocaleString()} = ${shorts?.toLocaleString()}`}</span>
              </Item>
            </dl>
            <p className="mt-4 text-xs leading-relaxed text-faint">
              Open P&amp;L nets to zero (every long has a short), so it&apos;s left out. The program enforces the same check in its tests after every step of 30,000 random trades.
            </p>
          </div>
        </Card>

        <Card title="Tested">
          <ul className="divide-y divide-graphite">
            {TESTS.map((t) => (
              <li key={t.t} className="flex gap-4 px-5 py-3">
                <span className="num w-28 shrink-0 text-2xl tracking-tight text-bone">{t.n}</span>
                <div>
                  <div className="text-sm font-medium">{t.t}</div>
                  <div className="text-xs leading-relaxed text-muted">{t.b}</div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <TractionCard />

      <Card className="mt-4" title="What's real, what isn't">
        <ul className="divide-y divide-graphite text-sm">
          {REAL.map((r) => (
            <li key={r.what} className="grid gap-x-5 gap-y-1.5 px-5 py-3 sm:grid-cols-[34%_6rem_1fr]">
              <div className="flex items-start justify-between gap-3 font-medium sm:contents">
                <span>{r.what}</span>
                <span className="shrink-0 sm:pt-0.5">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${BADGE[r.status]}`}>{BADGE_TEXT[r.status]}</span>
                </span>
              </div>
              <p className="text-muted">{r.note}</p>
            </li>
          ))}
        </ul>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Accounts" right={<span className="text-[11px] text-faint">{IS_LOCAL ? "on the local mainnet fork" : IS_DEVNET ? "on devnet" : "on mainnet"}</span>}>
          <ul className="divide-y divide-graphite">
            {accounts.map((a) => (
              <li key={a.k} className="flex items-start justify-between gap-4 px-5 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm">{a.k}</div>
                  <div className="text-xs text-muted">{a.b}</div>
                </div>
                <a href={explorerAccount(a.v)} target="_blank" rel="noreferrer" className="num shrink-0 text-xs text-signal hover:underline" title={a.v}>
                  {shortKey(a.v)} ↗
                </a>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Latest program activity" right={<span className="text-[11px] text-faint">last 40 transactions</span>}>
          <ul className="max-h-[420px] divide-y divide-graphite overflow-y-auto">
            {activity === null && <li className="px-5 py-3 text-sm text-muted">Loading…</li>}
            {activity?.length === 0 && <li className="px-5 py-3 text-sm text-muted">No transactions found.</li>}
            {activity?.map((a) => (
              <li key={a.sig} className="flex items-center justify-between gap-3 px-5 py-2">
                <div className="min-w-0">
                  <div className={`truncate text-sm ${a.ok ? "" : "text-alert"}`}>
                    {a.ix}
                    {!a.ok && " · failed"}
                  </div>
                  <div className="text-[11px] text-faint">{a.time && now ? ago(now, a.time) : ""}</div>
                </div>
                <a href={explorerTx(a.sig)} target="_blank" rel="noreferrer" className="num shrink-0 text-xs text-signal hover:underline">
                  {a.sig.slice(0, 8)}… ↗
                </a>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      </div>
    </div>
  );
}

function Item({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-[0.08em] text-faint">{k}</dt>
      <dd className="mt-0.5 text-[15px] text-bone">{children}</dd>
    </div>
  );
}

function useTraction() {
  const [data, setData] = useState<Traction | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/api/traction")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => live && d && !d.error && setData(d))
        .catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  return data;
}

function TractionCard() {
  const t = useTraction();
  const num = (x: number | undefined) => (t ? (x ?? 0).toLocaleString() : "…");
  return (
    <Card
      className="mt-4"
      title="Traction"
      right={<span className="text-[11px] text-faint">counted from the chain, every minute</span>}
    >
      <div className="grid gap-px bg-graphite sm:grid-cols-3">
        <div className="bg-panel p-5">
          <div className="text-[11px] uppercase tracking-[0.08em] text-faint">Users</div>
          <div className="num mt-1 text-3xl text-bone">{num(t?.users)}</div>
          <p className="mt-2 text-xs leading-relaxed text-faint">
            Wallets that opened a perp account, traded our pm-AMM markets or added liquidity. Our keeper, market maker and admin are left out.
          </p>
        </div>
        <div className="bg-panel p-5">
          <div className="text-[11px] uppercase tracking-[0.08em] text-faint">PREDICT pm-AMM ({num(t?.pmAmm.markets)} markets we created)</div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Item k="Traders"><span className="num">{num(t?.pmAmm.traders)}</span></Item>
            <Item k="Trades"><span className="num">{num(t?.pmAmm.swaps)}</span></Item>
            <Item k="Volume"><Usd micro={t ? t.pmAmm.volumeMicro : null} /></Item>
            <Item k="Fees generated"><Usd micro={t ? t.pmAmm.feesMicro : null} /></Item>
          </dl>
        </div>
        <div className="bg-panel p-5">
          <div className="text-[11px] uppercase tracking-[0.08em] text-faint">FEAR30 perp</div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <Item k="Accounts"><span className="num">{num(t?.perp.accounts)}</span></Item>
            <Item k="Trades"><span className="num">{num(t?.perp.trades)}</span></Item>
            <Item k="Volume"><Usd micro={t ? t.perp.volumeMicro : null} /></Item>
            <Item k="Fees generated"><Usd micro={t ? t.perp.feesMicro : null} /></Item>
          </dl>
        </div>
      </div>
      <p className="border-t border-graphite px-5 py-3 text-xs leading-relaxed text-faint">
        {IS_LOCAL
          ? "On the local fork these are demo wallets. On mainnet the same count runs on real accounts."
          : IS_DEVNET
          ? "Counted from devnet transaction history (test funds). The same count runs unchanged on mainnet."
          : "Every number is re-counted from transaction history; nothing is entered by hand."}
        {t?.partial ? " Showing the most recent 1,000 transactions per account, so totals are a lower bound." : ""}
      </p>
    </Card>
  );
}
