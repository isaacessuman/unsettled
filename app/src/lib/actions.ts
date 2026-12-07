"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BN, Program, type Idl } from "@anchor-lang/core";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { ComputeBudgetProgram, LAMPORTS_PER_SOL, Transaction, type Connection, type TransactionInstruction } from "@solana/web3.js";
import idl from "./idl/unsettled.json";
import { CONFIG_PDA, HAS_FAUCET, INDEX_PDA, IS_DEVNET, ORDER_BAND_BPS, BPS, PERP_PDA, PM_AMM_ID, PYTH_SOL_USD, RPC_URL, USDC_MINT, VAULT_PDA, WALLET_PDA } from "./config";
import { PublicKey } from "@solana/web3.js";

const PROGRAM_ID = new PublicKey(idl.address);
/** Programs the gasless sponsor will pay for (it re-checks every instruction server-side). */
const SPONSORABLE = [PROGRAM_ID, PM_AMM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID];
let sponsorCache: Promise<PublicKey | null> | null = null;
/** The gasless fee payer, if this deployment runs one (see app/src/app/api/sponsor). */
export function sponsorKey() {
  sponsorCache ??= fetch("/api/sponsor")
    .then((r) => r.json())
    .then((j: { feePayer?: string | null }) => (j.feePayer ? new PublicKey(j.feePayer) : null))
    .catch(() => {
      // A network blip shouldn't switch gasless off for the whole session: ask again in 30 s.
      setTimeout(() => (sponsorCache = null), 30_000);
      return null;
    });
  return sponsorCache;
}

const isAtaCreate = (ix: TransactionInstruction) => ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID);
/**
 * Token accounts that already exist, among those `ixs` would create. Creation is only
 * sent when needed: it keeps transactions small and doesn't spend the sponsor's
 * account budget on accounts that cost nothing.
 */
async function existingAtas(conn: Connection, ixs: TransactionInstruction[]) {
  const keys = ixs.filter(isAtaCreate).map((ix) => ix.keys[1].pubkey);
  const have = new Set<string>();
  if (!keys.length) return have;
  const infos = await conn.getMultipleAccountsInfo(keys).catch(() => null);
  infos?.forEach((info, i) => info && have.add(keys[i].toBase58()));
  return have;
}
const pruneAtas = (ixs: TransactionInstruction[], have: Set<string>) => ixs.filter((ix) => !(isAtaCreate(ix) && have.has(ix.keys[1].pubkey.toBase58())));
import { useMarket } from "./store";
import { useToast } from "./toast";
import { parseTx, type LadderState, type OrderState, type Snapshot } from "./chain";
import { buyIxs, claimIxs, sellIxs, SWAP_UNITS, type MarketKeys, type Outcome } from "./cover";
import { walkBook } from "./math";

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

/** Furthest price an order may name: just inside the ±ORDER_BAND_BPS band around the index. */
export function bandEdge(side: Side, indexBps: number) {
  const band = Math.floor((indexBps * ORDER_BAND_BPS) / BPS);
  return side === "buy" ? indexBps + band - 1 : indexBps - band + 1;
}

/**
 * Price limit for an IOC that sweeps `qty` from the book, with `slip` tolerance.
 * Mirrors the program's matching: the trader's own orders (`slot`) never fill
 * and, unless `ownCancelled`, use up one of the MAX_FILLS iterations.
 */
export function sweepLimit(side: Side, qty: number, book: { bids: OrderState[]; asks: OrderState[] }, indexBps: number, slip = 0.01, slot = -1, ownCancelled = false) {
  const { lastBps } = walkBook(book, side, qty, slot, bandEdge(side, indexBps), ownCancelled);
  if (lastBps === null) return null;
  const band = Math.floor((indexBps * ORDER_BAND_BPS) / BPS);
  const limit = side === "buy" ? Math.ceil(lastBps * (1 + slip)) : Math.floor(lastBps * (1 - slip));
  return Math.min(Math.max(limit, indexBps - band + 1), indexBps + band - 1);
}

/** Whether this deployment pays network fees (null while checking). */
export function useSponsored() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    sponsorKey().then((k) => alive && setOn(!!k));
    return () => {
      alive = false;
    };
  }, []);
  return on;
}

/** Label for who pays the network fee. */
export const feeLabel = (sponsored: boolean | null) => (sponsored === null ? "…" : sponsored ? "Covered by Unsettled" : "Paid in SOL (~$0.001)");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
/** Marks an error whose toast is already showing, so outer guards don't add a second one. */
const TOASTED = new WeakSet<object>();
/** HTTP statuses where the sponsor certainly did not send the transaction: off, rate limited, rejected up front. */
const SPONSOR_NOT_SENT = new Set([400, 429, 501, 503]);
const unknownStatus = (status: number | null) =>
  new Error(
    `The gasless relay ${status ? `answered HTTP ${status}` : "could not be reached"}, so we can't tell whether your transaction was sent. Check your transaction history before trying again.`,
  );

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

  /**
   * Waits for `sig` to confirm, rebroadcasting the same signed bytes (if we have
   * them) every ~2 s until it confirms or the blockhash expires.
   */
  const land = useCallback(
    async (sig: string, raw: Uint8Array | null, blockhash: string, lastValidBlockHeight: number) => {
      let done = false;
      if (raw) {
        void (async () => {
          while (!done) {
            await sleep(2000);
            if (done) break;
            await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
          }
        })();
      }
      try {
        const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
        if (res.value.err) throw new Error(JSON.stringify(res.value.err));
      } finally {
        done = true;
      }
    },
    [connection],
  );

  /**
   * Hands a wallet-signed, sponsor-paid transaction to /api/sponsor. Returns the
   * signature (and the fully signed bytes when the server sends them back), or
   * null when the sponsor certainly did not send it (so the trader may pay instead).
   * Throws when the outcome is unknown, so we never send the same trade twice.
   */
  const relay = useCallback(async (signed: Transaction): Promise<{ sig: string; raw: Uint8Array | null } | null> => {
    let r: Response;
    try {
      r = await fetch("/api/sponsor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tx: signed.serialize({ requireAllSignatures: false }).toString("base64") }),
      });
    } catch {
      throw unknownStatus(null);
    }
    const j = (await r.json().catch(() => ({}))) as { sig?: string; tx?: string; error?: string; logs?: string[] };
    if (r.ok && j.sig) {
      let raw: Uint8Array | null = null;
      try {
        raw = j.tx ? fromB64(j.tx) : null;
      } catch {
        raw = null;
      }
      return { sig: j.sig, raw };
    }
    if (r.status === 422) throw Object.assign(new Error(j.error ?? "Simulation failed"), { logs: j.logs ?? [] });
    if (SPONSOR_NOT_SENT.has(r.status)) return null;
    throw unknownStatus(r.status);
  }, []);

  /** Signs with the wallet and broadcasts ourselves, so the same bytes can be rebroadcast. */
  const signAndSend = useCallback(
    async (tx: Transaction): Promise<{ sig: string; raw: Uint8Array | null }> => {
      if (wallet.signTransaction) {
        const raw = (await wallet.signTransaction(tx)).serialize();
        const sig = await connection.sendRawTransaction(raw, { skipPreflight: true });
        return { sig, raw };
      }
      return { sig: await wallet.sendTransaction(tx, connection, { skipPreflight: true }), raw: null };
    },
    [wallet, connection],
  );

  const send = useCallback(
    async (title: string, ixsFor: TransactionInstruction[] | ((payer: PublicKey) => TransactionInstruction[]), done: string | ((after: Snapshot | null) => string), units = 600_000) => {
      if (!owner) throw new Error("Connect a wallet first");
      // Some instructions (creating token accounts) name the fee payer, so they are built per payer.
      const have = await existingAtas(connection, typeof ixsFor === "function" ? ixsFor(owner) : ixsFor);
      const ixsWith = (payer: PublicKey) => pruneAtas(typeof ixsFor === "function" ? ixsFor(payer) : ixsFor, have);
      const ixs = ixsWith(owner);
      const id = toast.push({ kind: "pending", title, detail: "Confirm in your wallet…" });
      let sig: string | null = null;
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
        let raw: Uint8Array | null = null;
        let sponsored = false;
        if (sponsor) {
          // Gasless: Unsettled pays the network fee, the trader signs as usual.
          const tx = build(sponsor);
          const sim = await connection.simulateTransaction(tx);
          if (sim.value.err) throw Object.assign(new Error(JSON.stringify(sim.value.err)), { logs: sim.value.logs ?? [] });
          const sent = await relay(await wallet.signTransaction!(tx));
          // null: the sponsor is off, rate limited or refused before sending, so paying yourself can't double-send.
          if (sent) {
            sig = sent.sig;
            raw = sent.raw;
            sponsored = true;
          }
        }
        if (!sig) {
          const tx = build(owner);
          const sim = await connection.simulateTransaction(tx);
          if (sim.value.err) throw Object.assign(new Error(JSON.stringify(sim.value.err)), { logs: sim.value.logs ?? [] });
          ({ sig, raw } = await signAndSend(tx));
        }
        toast.update(id, { detail: sponsored ? "Submitted, network fee covered by Unsettled. Confirming…" : "Submitted. Waiting for confirmation…", sig });
        await land(sig, raw, blockhash, lastValidBlockHeight);
        const after = await refresh();
        const doneTitle = typeof done === "function" ? done(after) : done;
        toast.update(id, { kind: "ok", title: doneTitle, detail: await summarise(sig), sig });
        return sig;
      } catch (e) {
        toast.update(id, { kind: "error", title: "Transaction failed", detail: friendlyError(e), ...(sig ? { sig } : {}) });
        if (e && typeof e === "object") TOASTED.add(e);
        throw e;
      }
    },
    [owner, toast, connection, wallet, refresh, summarise, relay, signAndSend, land],
  );

  /** Runs a user action; any failure that hasn't shown a toast yet (thrown before send) gets one. */
  const guard = useCallback(
    async <T,>(title: string, f: () => Promise<T>): Promise<T> => {
      try {
        return await f();
      } catch (e) {
        if (!(e && typeof e === "object" && TOASTED.has(e))) {
          toast.push({ kind: "error", title, detail: friendlyError(e) });
          if (e && typeof e === "object") TOASTED.add(e);
        }
        throw e;
      }
    },
    [toast],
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
        const have = await existingAtas(connection, parts.flatMap((p) => p(owner)));
        const build = (payer: PublicKey) =>
          parts.map((p) => {
            const t = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ...pruneAtas(p(payer), have));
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
        const { signAllTransactions, signTransaction } = wallet;
        if (!signAllTransactions && !signTransaction) throw new Error("This wallet can't sign transactions for sending in a batch. Try another wallet.");
        const signAll = (txs: Transaction[]) => (signAllTransactions ? signAllTransactions(txs) : Promise.all(txs.map((t) => signTransaction!(t))));
        const sponsor = signTransaction ? await sponsorKey() : null;
        let rest = parts.length;
        if (sponsor) {
          const txs = build(sponsor);
          await check(txs);
          const signed = await signAll(txs);
          for (const tx of signed) {
            const sent = await relay(tx);
            // null: the sponsor certainly didn't send this one, so pay for it and the rest yourself.
            if (!sent) break;
            toast.update(id, { detail: `${sigs.length} of ${parts.length} confirmed. Confirming the next…`, sig: sent.sig });
            await land(sent.sig, sent.raw, blockhash, lastValidBlockHeight);
            sigs.push(sent.sig);
            rest--;
            toast.update(id, { detail: `${sigs.length} of ${parts.length} confirmed, network fee covered by Unsettled`, sig: sent.sig });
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
            const raw = tx.serialize();
            const sig = await connection.sendRawTransaction(raw, { skipPreflight: true });
            await land(sig, raw, bh, lv);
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
        if (e && typeof e === "object") TOASTED.add(e);
        await refresh();
        throw e;
      }
    },
    [owner, toast, connection, wallet, refresh, relay, land],
  );

  /** Instructions that make sure the wallet has a trader slot; returns the slot to use. */
  /** A new seat must be funded in the same transaction (the sponsor also requires it). */
  const MIN_FIRST_DEPOSIT = 1_000_000;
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
    (micro: number) =>
      guard("Deposit failed", async () => {
        const { slot: s, ixs } = await ensureSlot();
        if (ixs.length && micro < MIN_FIRST_DEPOSIT) throw new Error("Your first deposit needs to be at least $1");
        return send("Depositing USDC", [...ixs, await depositIx(s, micro)], "Deposit confirmed");
      }),
    [ensureSlot, depositIx, send, guard],
  );

  const withdraw = useCallback(
    (micro: number) => guard("Withdrawal failed", async () => {
      if (!owner || slot < 0) throw new Error("No account to withdraw from yet");
      const ix = await program.methods
        .withdraw(slot, new BN(micro))
        .accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA, vault: VAULT_PDA, userCollateral: userUsdc!, tokenProgram: TOKEN_PROGRAM_ID })
        .instruction();
      // Only create the USDC account if it's missing, so an existing one keeps the withdrawal gasless.
      const exists = !!(await connection.getAccountInfo(userUsdc!).catch(() => null));
      const ixs = exists ? [ix] : [createAssociatedTokenAccountIdempotentInstruction(owner!, userUsdc!, owner!, USDC_MINT), ix];
      return send("Withdrawing USDC", ixs, "Withdrawal confirmed");
    }),
    [program, slot, owner, userUsdc, send, connection, guard],
  );

  /** Place an order, depositing `depositMicro` first in the same transaction if given. */
  const placeOrder = useCallback(
    (side: Side, priceBps: number, qty: number, ioc: boolean, depositMicro = 0, label?: string, triggers?: { tpBps: number; slBps: number }) =>
      guard("Order failed", async () => {
      const { slot: s, ixs } = await ensureSlot();
      if (ixs.length && depositMicro < MIN_FIRST_DEPOSIT) throw new Error("Your first trade needs a deposit of at least $1");
      if (depositMicro > 0) ixs.push(await depositIx(s, depositMicro));
      ixs.push(await orderIx(s, side, priceBps, qty, ioc));
      // TP/SL in the same transaction: the program checks them against the position the order just opened.
      if (triggers && (triggers.tpBps || triggers.slBps)) {
        ixs.push(await program.methods.setTriggers(s, triggers.tpBps, triggers.slBps).accountsPartial({ owner: owner!, perp: PERP_PDA, index: INDEX_PDA }).instruction());
      }
      const verb = side === "buy" ? "Long" : "Short";
      return send(label ?? `${verb} ${qty.toLocaleString()} FEAR30`, ixs, label ? `${label}: done` : `${verb} order placed`);
    }),
    [ensureSlot, depositIx, orderIx, send, program, owner, guard],
  );

  const cancel = useCallback(
    (orderId: number) =>
      guard("Cancel failed", async () => {
        if (!owner || slot < 0) throw new Error("No account yet");
        const ix = await program.methods.cancelOrder(slot, new BN(orderId)).accountsPartial({ owner, perp: PERP_PDA, index: INDEX_PDA }).instruction();
        return send(orderId === 0 ? "Cancelling all orders" : "Cancelling order", [ix], "Cancelled");
      }),
    [program, slot, owner, send, guard],
  );

  /**
   * Close the position at market (IOC sweeping the book, 3% slippage cap), or
   * just `qty` of it. A full close cancels your resting orders first in the same
   * transaction; a partial one leaves them (they then use up matching iterations).
   */
  const closePosition = useCallback(
    (qty?: number) =>
      guard("Couldn't close the position", async () => {
        if (!owner || !snap?.perp || !snap.index || slot < 0) throw new Error("Market not loaded");
        const pos = snap.perp.traders[slot].position;
        if (pos === 0) throw new Error("You have no open position");
        const side: Side = pos > 0 ? "sell" : "buy";
        const full = qty === undefined || qty >= Math.abs(pos);
        const size = full ? Math.abs(pos) : Math.max(1, Math.floor(qty));
        const limit = sweepLimit(side, size, snap.perp, snap.index.emaBps, 0.03, slot, full);
        if (limit === null) throw new Error("The book is empty on that side right now");
        const ixs: TransactionInstruction[] = [];
        if (full) ixs.push(await program.methods.cancelOrder(slot, new BN(0)).accountsPartial({ owner, perp: PERP_PDA, index: INDEX_PDA }).instruction());
        ixs.push(await orderIx(slot, side, limit, size, true));
        const target = Math.abs(pos) - size; // contracts left if everything fills
        return send(full ? "Closing position" : `Closing ${size.toLocaleString()}`, ixs, (after) => {
          const now = after?.perp?.traders[slot]?.position;
          if (now === undefined) return full ? "Close confirmed" : `Close ${size.toLocaleString()}: confirmed`;
          const left = Math.abs(now);
          if (left <= target) return full ? "Position closed" : `Closed ${size.toLocaleString()}`;
          return `Partly closed, ${left.toLocaleString()} contracts left`;
        });
      }),
    [snap, slot, program, owner, orderIx, send, guard],
  );

  /** Take-profit / stop-loss levels on the smoothed FEAR30, in bps (0 = off). */
  const setTriggers = useCallback(
    (tpBps: number, slBps: number) =>
      guard("Couldn't set TP/SL", async () => {
        if (!owner || slot < 0) throw new Error("No account yet");
        const ix = await program.methods.setTriggers(slot, tpBps, slBps).accountsPartial({ owner, perp: PERP_PDA, index: INDEX_PDA }).instruction();
        const label = tpBps || slBps ? `TP ${tpBps ? (tpBps / 100).toFixed(2) : "off"} · SL ${slBps ? (slBps / 100).toFixed(2) : "off"}` : "TP/SL removed";
        return send("Setting TP/SL", [ix], label);
      }),
    [program, slot, owner, send, guard],
  );

  /** Anyone can settle an expired ladder from Pyth: one resolve per unresolved strike. */
  const resolveLadder = useCallback(
    (l: LadderState) => guard("Couldn't settle the ladder", async () => {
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
    }),
    [program, send, guard],
  );

  /** Test networks only: Surfpool cheatcodes on the fork, our /api/faucet (test mint) on devnet. */
  const faucet = useCallback(async () => {
    if (!HAS_FAUCET || !owner) return;
    const id = toast.push({ kind: "pending", title: "Getting test funds" });
    try {
      if (IS_DEVNET) {
        const r = await fetch("/api/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner: owner.toBase58() }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? `Faucet ${r.status}`);
        toast.update(id, { kind: "ok", title: `Added ${j.usdc.toLocaleString()} test USDC${j.sol ? ` and ${j.sol} SOL` : ""}` });
        await refresh();
        return;
      }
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

  // ---- Send USDC out of the wallet (email users cashing out to an exchange or another wallet)
  const sendUsdc = useCallback(
    (to: PublicKey, micro: number) =>
      guard("Send failed", () => {
        const dest = getAssociatedTokenAddressSync(USDC_MINT, to);
        const label = `$${(micro / 1e6).toFixed(2)} USDC`;
        const short = `${to.toBase58().slice(0, 4)}…${to.toBase58().slice(-4)}`;
        return send(
          `Sending ${label}`,
          (payer) => [
            createAssociatedTokenAccountIdempotentInstruction(payer, dest, to, USDC_MINT),
            createTransferCheckedInstruction(userUsdc!, USDC_MINT, dest, owner!, BigInt(micro), 6),
          ],
          `Sent ${label} to ${short}`,
          100_000,
        );
      }),
    [send, owner, userUsdc, guard],
  );

  // ---- Crash cover: pm-AMM ladder outcome tokens
  const buyCover = useCallback(
    (m: MarketKeys, side: Outcome, usdcMicro: bigint, minOut: bigint, label: string) =>
      guard("Purchase failed", () => send(`Buying ${label}`, (payer) => buyIxs(owner!, payer, m, side, usdcMicro, minOut), `Bought ${label}`, SWAP_UNITS)),
    [send, owner, guard],
  );
  const sellCover = useCallback(
    (m: MarketKeys, side: Outcome, tokens: bigint, minOut: bigint, label: string) =>
      guard("Sale failed", () => send(`Selling ${label}`, (payer) => sellIxs(owner!, payer, m, side, tokens, minOut), `Sold ${label}`, SWAP_UNITS)),
    [send, owner, guard],
  );
  const claimCover = useCallback(
    (m: MarketKeys, tokens: bigint, label: string) => guard("Claim failed", async () => send(`Claiming ${label}`, claimIxs(owner!, m, tokens), `Claimed ${label}`, 200_000)),
    [send, owner, guard],
  );

  /** Big move / Range: one buy per leg, each its own transaction, one approval. */
  const buyBundle = useCallback(
    (legs: { m: MarketKeys; side: Outcome; usdcMicro: bigint; minOut: bigint }[], label: string) =>
      guard("Purchase failed", () =>
        sendMany(
          `Buying ${label}`,
          legs.map((l) => (payer: PublicKey) => buyIxs(owner!, payer, l.m, l.side, l.usdcMicro, l.minOut)),
          `Bought ${label}`,
          SWAP_UNITS,
        ),
      ),
    [sendMany, owner, guard],
  );

  /** Wraps a caller's own pre-send step (e.g. a fresh quote) so its failure shows a toast too. */
  const report = guard;

  return { deposit, withdraw, placeOrder, cancel, closePosition, setTriggers, resolveLadder, faucet, buyCover, sellCover, claimCover, buyBundle, sendUsdc, report, connected: !!owner };
}
