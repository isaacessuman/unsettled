"use client";
import { useCallback, useMemo } from "react";
import { BN, Program, type Idl } from "@anchor-lang/core";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { ComputeBudgetProgram, LAMPORTS_PER_SOL, Transaction, type TransactionInstruction } from "@solana/web3.js";
import idl from "./idl/unsettled.json";
import { CONFIG_PDA, INDEX_PDA, IS_LOCAL, ORDER_BAND_BPS, BPS, PERP_PDA, PM_AMM_ID, PYTH_SOL_USD, RPC_URL, USDC_MINT, VAULT_PDA, WALLET_PDA } from "./config";
import { PublicKey } from "@solana/web3.js";

const PROGRAM_ID = new PublicKey(idl.address);
/** Programs the gasless sponsor will pay for (it re-checks every instruction server-side). */
const SPONSORABLE = [PROGRAM_ID, PM_AMM_ID, ASSOCIATED_TOKEN_PROGRAM_ID];
let sponsorCache: Promise<PublicKey | null> | null = null;
/** The gasless fee payer, if this deployment runs one (see app/src/app/api/sponsor). */
export function sponsorKey() {
  sponsorCache ??= fetch("/api/sponsor")
    .then((r) => r.json())
    .then((j: { feePayer?: string | null }) => (j.feePayer ? new PublicKey(j.feePayer) : null))
    .catch(() => null);
  return sponsorCache;
}
import { useMarket } from "./store";
import { useToast } from "./toast";
import { parseTx, type LadderState, type OrderState } from "./chain";
import { buyIxs, claimIxs, sellIxs, SWAP_UNITS, type MarketKeys, type Outcome } from "./cover";

export type Side = "buy" | "sell";

const ERRORS = new Map<number, string>((idl.errors ?? []).map((e: { code: number; msg?: string; name: string }) => [e.code, e.msg ?? e.name]));

export function friendlyError(e: unknown): string {
  const text = e instanceof Error ? `${e.message} ${(e as { logs?: string[] }).logs?.join(" ") ?? ""}` : String(e);
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (hex) return ERRORS.get(parseInt(hex[1], 16)) ?? `Program error ${parseInt(hex[1], 16)}`;
  const anchor = /Error Code: (\w+)\. Error Number: (\d+)\. Error Message: ([^.]+)/.exec(text);
  if (anchor) return anchor[3];
  if (/User rejected|rejected the request/i.test(text)) return "You cancelled the request in your wallet.";
  if (/insufficient funds|insufficient lamports/i.test(text)) return "Not enough SOL or USDC for this transaction.";
  return text.slice(0, 180);
}

/** Price limit for an IOC that sweeps `qty` from the book, with `slip` tolerance. */
export function sweepLimit(side: Side, qty: number, book: { bids: OrderState[]; asks: OrderState[] }, indexBps: number, slip = 0.01) {
  const levels = side === "buy" ? book.asks : book.bids;
  if (!levels.length) return null;
  let left = qty;
  let px = levels[0].priceBps;
  for (const o of levels) {
    px = o.priceBps;
    left -= o.qty;
    if (left <= 0) break;
  }
  const band = Math.floor((indexBps * ORDER_BAND_BPS) / BPS);
  const limit = side === "buy" ? Math.ceil(px * (1 + slip)) : Math.floor(px * (1 - slip));
  return Math.min(Math.max(limit, indexBps - band + 1), indexBps + band - 1);
}

export function useActions() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const { snap, slot, refresh } = useMarket();
  const toast = useToast();

  const program = useMemo(() => new Program(idl as Idl, { connection }), [connection]);
  const owner = wallet.publicKey;
  const userUsdc = owner ? getAssociatedTokenAddressSync(USDC_MINT, owner) : null;

  const feeBps = snap?.perp?.takerFeeBps ?? 0;
  /** "Filled 1,205 at 85.05 · fee $1.02" from the confirmed transaction's logs. */
  const summarise = useCallback(
    async (sig: string) => {
      try {
        const tx = await connection.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
        const { orders } = parseTx(tx, sig, feeBps);
        const parts = orders.map((o) => {
          const bits: string[] = [];
          if (o.filled) bits.push(`Filled ${o.filled.toLocaleString()}${o.priceBps ? ` at ${(o.priceBps / 100).toFixed(2)}` : ""}`);
          if (o.rested) bits.push(`${o.rested.toLocaleString()} resting on the book`);
          if (!o.filled && !o.rested) bits.push("Nothing filled at that price");
          if (o.feeMicro) bits.push(`fee $${(o.feeMicro / 1e6).toFixed(2)}`);
          return bits.join(" · ");
        });
        return parts.join(" / ") || undefined;
      } catch {
        return undefined;
      }
    },
    [connection, feeBps],
  );

  const send = useCallback(
    async (title: string, ixsFor: TransactionInstruction[] | ((payer: PublicKey) => TransactionInstruction[]), done: string, units = 600_000) => {
      if (!owner) throw new Error("Connect a wallet first");
      // Some instructions (creating token accounts) name the fee payer, so they are built per payer.
      const ixsWith = (payer: PublicKey) => (typeof ixsFor === "function" ? ixsFor(payer) : ixsFor);
      const ixs = ixsWith(owner);
      const id = toast.push({ kind: "pending", title, detail: "Confirm in your wallet…" });
      try {
        const build = (payer: PublicKey) => {
          const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ...ixsWith(payer));
          t.recentBlockhash = blockhash;
          t.feePayer = payer;
          return t;
        };
        const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
        const walletSigns = ixs.some((ix) => ix.keys.some((k) => k.isSigner && k.pubkey.equals(owner)));
        const sponsor = walletSigns && ixs.every((ix) => SPONSORABLE.some((p) => ix.programId.equals(p))) && wallet.signTransaction ? await sponsorKey() : null;
        let sig: string | null = null;
        if (sponsor) {
          // Gasless: Unsettled pays the network fee, the trader signs as usual.
          const tx = build(sponsor);
          const sim = await connection.simulateTransaction(tx);
          if (sim.value.err) throw Object.assign(new Error(JSON.stringify(sim.value.err)), { logs: sim.value.logs ?? [] });
          const signed = await wallet.signTransaction!(tx);
          const r = await fetch("/api/sponsor", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ tx: signed.serialize({ requireAllSignatures: false }).toString("base64") }),
          });
          const j = (await r.json().catch(() => ({}))) as { sig?: string; error?: string; logs?: string[] };
          if (j.sig) sig = j.sig;
          else if (r.status === 422) throw Object.assign(new Error(j.error ?? "Simulation failed"), { logs: j.logs ?? [] });
          // Any other sponsor problem (off, rate-limited, down): fall back to paying the fee yourself.
        }
        if (!sig) {
          const tx = build(owner);
          const sim = await connection.simulateTransaction(tx);
          if (sim.value.err) throw Object.assign(new Error(JSON.stringify(sim.value.err)), { logs: sim.value.logs ?? [] });
          sig = await wallet.sendTransaction(tx, connection, { skipPreflight: true });
        }
        toast.update(id, { detail: sponsor && sig ? "Submitted, network fee covered by Unsettled. Confirming…" : "Submitted. Waiting for confirmation…", sig });
        const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
        if (res.value.err) throw new Error(JSON.stringify(res.value.err));
        toast.update(id, { kind: "ok", title: done, detail: await summarise(sig), sig });
        await refresh();
        return sig;
      } catch (e) {
        toast.update(id, { kind: "error", title: "Transaction failed", detail: friendlyError(e) });
        throw e;
      }
    },
    [owner, toast, connection, wallet, refresh, summarise],
  );

  /**
   * Several transactions behind one wallet approval (signAllTransactions), sent in
   * order. Used where one transaction can't fit, like two pm-AMM swaps (~740k CU each).
   * Not atomic: if a later one fails, the earlier ones stand, and the error says so.
   */
  const sendMany = useCallback(
    async (title: string, parts: ((payer: PublicKey) => TransactionInstruction[])[], done: string, units: number) => {
      if (!owner) throw new Error("Connect a wallet first");
      const id = toast.push({ kind: "pending", title, detail: "Confirm in your wallet…" });
      const sigs: string[] = [];
      try {
        const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
        const build = (payer: PublicKey) =>
          parts.map((p) => {
            const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ...p(payer));
            t.recentBlockhash = blockhash;
            t.feePayer = payer;
            return t;
          });
        const check = async (txs: Transaction[]) => {
          for (const tx of txs) {
            const sim = await connection.simulateTransaction(tx);
            if (sim.value.err) throw Object.assign(new Error(JSON.stringify(sim.value.err)), { logs: sim.value.logs ?? [] });
          }
        };
        const signAll = (txs: Transaction[]) => (wallet.signAllTransactions ? wallet.signAllTransactions(txs) : Promise.all(txs.map((t) => wallet.signTransaction!(t))));
        const sponsor = wallet.signTransaction ? await sponsorKey() : null;
        let rest = parts.length;
        if (sponsor) {
          const txs = build(sponsor);
          await check(txs);
          const signed = await signAll(txs);
          for (const tx of signed) {
            const r = await fetch("/api/sponsor", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ tx: tx.serialize({ requireAllSignatures: false }).toString("base64") }),
            });
            const j = (await r.json().catch(() => ({}))) as { sig?: string; error?: string; logs?: string[] };
            if (!j.sig) {
              if (r.status === 422) throw Object.assign(new Error(j.error ?? "Simulation failed"), { logs: j.logs ?? [] });
              break; // sponsor off or rate-limited: pay the rest yourself
            }
            const res = await connection.confirmTransaction({ signature: j.sig, blockhash, lastValidBlockHeight }, "confirmed");
            if (res.value.err) throw new Error(JSON.stringify(res.value.err));
            sigs.push(j.sig);
            rest--;
            toast.update(id, { detail: `${sigs.length} of ${parts.length} confirmed, network fee covered by Unsettled`, sig: j.sig });
          }
        }
        if (rest > 0) {
          const { blockhash: bh, lastValidBlockHeight: lv } = await connection.getLatestBlockhash("confirmed");
          const txs = parts.slice(parts.length - rest).map((p) => {
            const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ...p(owner));
            t.recentBlockhash = bh;
            t.feePayer = owner;
            return t;
          });
          await check(txs);
          const signed = await signAll(txs);
          for (const tx of signed) {
            const sig = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: true });
            const res = await connection.confirmTransaction({ signature: sig, blockhash: bh, lastValidBlockHeight: lv }, "confirmed");
            if (res.value.err) throw new Error(JSON.stringify(res.value.err));
            sigs.push(sig);
            toast.update(id, { detail: `${sigs.length} of ${parts.length} confirmed`, sig });
          }
        }
        toast.update(id, { kind: "ok", title: done, sig: sigs.at(-1) });
        await refresh();
        return sigs;
      } catch (e) {
        const partial = sigs.length ? ` (${sigs.length} of ${parts.length} legs went through; you can sell them below)` : "";
        toast.update(id, { kind: "error", title: "Transaction failed", detail: friendlyError(e) + partial, sig: sigs.at(-1) });
        await refresh();
        throw e;
      }
    },
    [owner, toast, connection, wallet, refresh],
  );

  /** Instructions that make sure the wallet has a trader slot; returns the slot to use. */
  const ensureSlot = useCallback(async (): Promise<{ slot: number; ixs: TransactionInstruction[] }> => {
    if (!owner || !snap?.perp) throw new Error("Market not loaded");
    if (slot >= 0) return { slot, ixs: [] };
    const free = snap.perp.traders.findIndex((t) => t.owner === "11111111111111111111111111111111");
    if (free < 0) throw new Error("All trader seats are taken in this beta");
    const ix = await program.methods.registerTrader().accountsPartial({ owner, perp: PERP_PDA }).instruction();
    return { slot: free, ixs: [ix] };
  }, [owner, snap, slot, program]);

  const depositIx = useCallback(
    (s: number, micro: number) =>
      program.methods
        .deposit(s, new BN(micro))
        .accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA, vault: VAULT_PDA, userCollateral: userUsdc!, tokenProgram: TOKEN_PROGRAM_ID })
        .instruction(),
    [program, owner, userUsdc],
  );

  const orderIx = useCallback(
    (s: number, side: Side, priceBps: number, qty: number, ioc: boolean) =>
      program.methods
        .placeOrder(s, side === "buy" ? { bid: {} } : { ask: {} }, priceBps, new BN(qty), ioc)
        .accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA })
        .instruction(),
    [program, owner],
  );

  const deposit = useCallback(
    async (micro: number) => {
      const { slot: s, ixs } = await ensureSlot();
      return send("Depositing USDC", [...ixs, await depositIx(s, micro)], "Deposit confirmed");
    },
    [ensureSlot, depositIx, send],
  );

  const withdraw = useCallback(
    async (micro: number) => {
      const ix = await program.methods
        .withdraw(slot, new BN(micro))
        .accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA, vault: VAULT_PDA, userCollateral: userUsdc!, tokenProgram: TOKEN_PROGRAM_ID })
        .instruction();
      // Only create the USDC account if it's missing, so an existing one keeps the withdrawal gasless.
      const exists = !!(await connection.getAccountInfo(userUsdc!).catch(() => null));
      const ixs = exists ? [ix] : [createAssociatedTokenAccountIdempotentInstruction(owner!, userUsdc!, owner!, USDC_MINT), ix];
      return send("Withdrawing USDC", ixs, "Withdrawal confirmed");
    },
    [program, slot, owner, userUsdc, send, connection],
  );

  /** Place an order, depositing `depositMicro` first in the same transaction if given. */
  const placeOrder = useCallback(
    async (side: Side, priceBps: number, qty: number, ioc: boolean, depositMicro = 0, label?: string, triggers?: { tpBps: number; slBps: number }) => {
      const { slot: s, ixs } = await ensureSlot();
      if (depositMicro > 0) ixs.push(await depositIx(s, depositMicro));
      ixs.push(await orderIx(s, side, priceBps, qty, ioc));
      // TP/SL in the same transaction: the program checks them against the position the order just opened.
      if (triggers && (triggers.tpBps || triggers.slBps)) {
        ixs.push(await program.methods.setTriggers(s, triggers.tpBps, triggers.slBps).accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA }).instruction());
      }
      const verb = side === "buy" ? "Long" : "Short";
      return send(label ?? `${verb} ${qty.toLocaleString()} FEAR30`, ixs, label ? `${label}: done` : `${verb} order placed`);
    },
    [ensureSlot, depositIx, orderIx, send, program, owner],
  );

  const cancel = useCallback(
    async (orderId: number) => {
      const ix = await program.methods.cancelOrder(slot, new BN(orderId)).accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA }).instruction();
      return send(orderId === 0 ? "Cancelling all orders" : "Cancelling order", [ix], "Cancelled");
    },
    [program, slot, owner, send],
  );

  const closePosition = useCallback(async () => {
    if (!snap?.perp || !snap.index || slot < 0) return;
    const pos = snap.perp.traders[slot].position;
    if (pos === 0) return;
    const side: Side = pos > 0 ? "sell" : "buy";
    const qty = Math.abs(pos);
    const limit = sweepLimit(side, qty, snap.perp, snap.index.emaBps, 0.03);
    if (limit === null) throw new Error("The book is empty on that side right now");
    const cancelIx = await program.methods.cancelOrder(slot, new BN(0)).accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA }).instruction();
    return send("Closing position", [cancelIx, await orderIx(slot, side, limit, qty, true)], "Position closed");
  }, [snap, slot, program, owner, orderIx, send]);

  /** Take-profit / stop-loss levels on the smoothed FEAR30, in bps (0 = off). */
  const setTriggers = useCallback(
    async (tpBps: number, slBps: number) => {
      const ix = await program.methods.setTriggers(slot, tpBps, slBps).accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA }).instruction();
      const label = tpBps || slBps ? `TP ${tpBps ? (tpBps / 100).toFixed(2) : "off"} · SL ${slBps ? (slBps / 100).toFixed(2) : "off"}` : "TP/SL removed";
      return send("Setting TP/SL", [ix], label);
    },
    [program, slot, owner, send],
  );

  /** Anyone can settle an expired ladder from Pyth: one resolve per unresolved strike. */
  const resolveLadder = useCallback(
    async (l: LadderState) => {
      const ixs: TransactionInstruction[] = [];
      for (const s of l.strikes) {
        if (!s.created || s.resolved) continue;
        ixs.push(
          await program.methods
            .resolveLadderMarket(s.index)
            .accountsPartial({ config: CONFIG_PDA, ladder: new PublicKey(l.address), wallet: WALLET_PDA, market: new PublicKey(s.market), priceUpdate: PYTH_SOL_USD, pmAmmProgram: PM_AMM_ID })
            .instruction(),
        );
      }
      if (!ixs.length) return;
      return send(`Settling ladder #${l.id} from Pyth`, ixs, `Ladder #${l.id} settled`, 1_000_000);
    },
    [program, send],
  );

  /** Localnet only: mint test USDC and SOL to the connected wallet via Surfpool cheatcodes. */
  const faucet = useCallback(async () => {
    if (!IS_LOCAL || !owner) return;
    const id = toast.push({ kind: "pending", title: "Getting test funds" });
    try {
      const call = async (method: string, params: unknown[]) => {
        const r = await fetch(RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        const j = await r.json();
        if (j.error) throw new Error(j.error.message);
      };
      await connection.confirmTransaction(await connection.requestAirdrop(owner, 2 * LAMPORTS_PER_SOL), "confirmed").catch(() => {});
      await call("surfnet_setTokenAccount", [owner.toBase58(), USDC_MINT.toBase58(), { amount: 10_000 * 1e6 }]);
      toast.update(id, { kind: "ok", title: "Added 10,000 test USDC and 2 SOL" });
      await refresh();
    } catch (e) {
      toast.update(id, { kind: "error", title: "Faucet failed", detail: friendlyError(e) });
    }
  }, [owner, connection, toast, refresh]);

  // ---- Crash cover: pm-AMM ladder outcome tokens
  const buyCover = useCallback(
    (m: MarketKeys, side: Outcome, usdcMicro: bigint, minOut: bigint, label: string) =>
      send(`Buying ${label}`, (payer) => buyIxs(owner!, payer, m, side, usdcMicro, minOut), `Bought ${label}`, SWAP_UNITS),
    [send, owner],
  );
  const sellCover = useCallback(
    (m: MarketKeys, side: Outcome, tokens: bigint, minOut: bigint, label: string) =>
      send(`Selling ${label}`, (payer) => sellIxs(owner!, payer, m, side, tokens, minOut), `Sold ${label}`, SWAP_UNITS),
    [send, owner],
  );
  const claimCover = useCallback(
    (m: MarketKeys, tokens: bigint, label: string) => send(`Claiming ${label}`, claimIxs(owner!, m, tokens), `Claimed ${label}`, 200_000),
    [send, owner],
  );

  /** Big move / Range: one buy per leg, each its own transaction, one approval. */
  const buyBundle = useCallback(
    (legs: { m: MarketKeys; side: Outcome; usdcMicro: bigint; minOut: bigint }[], label: string) =>
      sendMany(
        `Buying ${label}`,
        legs.map((l) => (payer: PublicKey) => buyIxs(owner!, payer, l.m, l.side, l.usdcMicro, l.minOut)),
        `Bought ${label}`,
        SWAP_UNITS,
      ),
    [sendMany, owner],
  );

  return { deposit, withdraw, placeOrder, cancel, closePosition, setTriggers, resolveLadder, faucet, buyCover, sellCover, claimCover, buyBundle, connected: !!owner };
}
