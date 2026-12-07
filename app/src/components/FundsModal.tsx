"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { toDataURL } from "qrcode";
import { useMarket } from "@/lib/store";
import { useActions, useSponsored } from "@/lib/actions";
import { HAS_FAUCET, IS_LOCAL } from "@/lib/config";
import { fmtMicro } from "@/lib/math";
import { RAMPS_ENABLED, TurnkeyWalletName, turnkeyFunds } from "@/lib/turnkey";
import { useToast } from "@/lib/toast";

/** Runs a Turnkey modal action and shows a toast if it fails (closing the modal is not an error). */
function useTurnkeyAction() {
  const toast = useToast();
  return (title: string, run: () => Promise<void>) =>
    run().catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e);
      if (/cancel|closed|abort/i.test(msg)) return;
      toast.push({ kind: "error", title, detail: msg });
    });
}

type Tab = "add" | "send" | "out";
const Ctx = createContext<{ open: (tab?: Tab) => void } | null>(null);
export const useFunds = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useFunds outside provider");
  return c;
};

/** Where an email user's money comes from and goes to: deposit address + QR, card purchase, send out, cash out, key export. */
export function FundsProvider({ children }: { children: ReactNode }) {
  const [tab, setTab] = useState<Tab | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setTab(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <Ctx.Provider value={{ open: (t = "add") => setTab(t) }}>
      {children}
      <AnimatePresence>
        {tab && (
          <motion.div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setTab(null)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Funds"
              className="w-full max-w-sm rounded-2xl border border-graphite bg-panel p-5 shadow-2xl"
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 16, opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
            >
              <Panel tab={tab} setTab={setTab} close={() => setTab(null)} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Ctx.Provider>
  );
}

function Panel({ tab, setTab, close }: { tab: Tab; setTab: (t: Tab) => void; close: () => void }) {
  const { publicKey, wallet } = useWallet();
  const { usdc } = useMarket();
  const isEmail = wallet?.adapter.name === TurnkeyWalletName;
  if (!publicKey) return <p className="text-sm text-muted">Connect first.</p>;
  const tabs: [Tab, string][] = [
    ["add", "Add funds"],
    ["send", "Send"],
    ["out", isEmail ? "Cash out & key" : "Cash out"],
  ];
  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <div className="flex gap-1 rounded-lg bg-raise p-1">
          {tabs.map(([t, label]) => (
            <button key={t} onClick={() => setTab(t)} className={`rounded-md px-2.5 py-1 text-sm ${tab === t ? "bg-panel text-bone" : "text-muted hover:text-bone"}`}>
              {label}
            </button>
          ))}
        </div>
        <button onClick={close} className="text-xl leading-none text-faint hover:text-bone" aria-label="Close">
          ×
        </button>
      </div>
      <p className="mb-4 text-xs text-muted">
        Wallet balance <span className="num text-bone">{usdc === null ? "…" : fmtMicro(usdc, 2)}</span> USDC
      </p>
      {tab === "add" && <AddFunds address={publicKey.toBase58()} isEmail={isEmail} />}
      {tab === "send" && <SendUsdc balance={usdc} onSent={close} />}
      {tab === "out" && <CashOut isEmail={isEmail} goSend={() => setTab("send")} />}
    </>
  );
}

function AddFunds({ address, isEmail }: { address: string; isEmail: boolean }) {
  const act = useTurnkeyAction();
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const sponsored = useSponsored();
  useEffect(() => {
    let alive = true;
    toDataURL(address, { margin: 1, width: 360, color: { dark: "#0b0b0f", light: "#f2f0ea" } }).then((u) => alive && setQr(u)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [address]);
  return (
    <div className="space-y-4">
      {RAMPS_ENABLED && isEmail && (
        <button
          onClick={() => act("Couldn't open the card purchase", () => turnkeyFunds.onRamp(address, 100))}
          className="w-full rounded-xl bg-signal px-4 py-3 text-sm font-semibold text-ink transition hover:brightness-110"
        >
          Buy USDC with card or bank
        </button>
      )}
      <div className="rounded-xl border border-graphite bg-raise p-4">
        <p className="mb-3 text-sm font-medium">Send USDC on Solana to this address</p>
        <div className="flex items-center gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {qr ? <img src={qr} alt="QR code of your wallet address" className="size-28 rounded-lg" /> : <div className="size-28 rounded-lg bg-graphite" />}
          <div className="min-w-0 flex-1">
            <p className="num break-all text-xs text-bone">{address}</p>
            <button
              onClick={() => {
                navigator.clipboard?.writeText(address);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="mt-2 rounded-lg border border-graphite px-2.5 py-1 text-xs hover:border-bone/30"
            >
              {copied ? "Copied" : "Copy address"}
            </button>
          </div>
        </div>
      </div>
      <ul className="space-y-1.5 text-xs text-muted">
        <li>
          From an exchange (Coinbase, Kraken, Binance…): withdraw <span className="text-bone">USDC</span> and pick the{" "}
          <span className="text-bone">Solana</span> network. Other networks won&apos;t arrive here.
        </li>
        <li>From Phantom or another Solana wallet: send USDC to the address above.</li>
        <li>{sponsored ? "You don't need SOL: Unsettled pays the network fees." : "Keep about 0.01 SOL here for network fees."}</li>
        {HAS_FAUCET && <li className="text-signal">{IS_LOCAL ? "On this test fork" : "On devnet"}, use “Get test USDC + SOL” in the wallet menu instead.</li>}
      </ul>
    </div>
  );
}

function SendUsdc({ balance, onSent }: { balance: number | null; onSent: () => void }) {
  const { sendUsdc } = useActions();
  const sponsored = useSponsored();
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  let dest: PublicKey | null = null;
  try {
    dest = to.trim() ? new PublicKey(to.trim()) : null;
  } catch {
    dest = null;
  }
  const micro = Math.round(Number(amount) * 1e6);
  const problem = !to.trim()
    ? null
    : !dest
      ? "That isn't a Solana address"
      : !PublicKey.isOnCurve(dest.toBytes())
        ? "Paste a wallet address, not a token account"
        : !(micro > 0)
          ? null
          : balance !== null && micro > balance
            ? "More than your wallet holds"
            : null;
  const ready = !!dest && !problem && micro > 0;
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || busy) return;
        setBusy(true);
        try {
          await sendUsdc(dest!, micro);
          onSent();
        } catch {
          // The toast already explains what happened.
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block text-xs text-muted">
        To (Solana address)
        <input value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} placeholder="e.g. 7xKX…" className="num mt-1 w-full rounded-lg border border-graphite bg-raise px-3 py-2 text-sm text-bone outline-none focus:border-bone/40" />
      </label>
      <label className="block text-xs text-muted">
        Amount (USDC)
        <div className="mt-1 flex gap-2">
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" className="num w-full rounded-lg border border-graphite bg-raise px-3 py-2 text-sm text-bone outline-none focus:border-bone/40" />
          {balance !== null && balance > 0 && (
            <button type="button" onClick={() => setAmount(String(Math.floor(balance / 1e4) / 100))} className="rounded-lg border border-graphite px-2.5 text-xs hover:border-bone/30">
              Max
            </button>
          )}
        </div>
      </label>
      {problem && <p className="text-xs text-alert">{problem}</p>}
      <p className="text-xs text-muted">
        Sending to an exchange? Use its <span className="text-bone">USDC on Solana</span> deposit address. Transfers can&apos;t be reversed.
        {sponsored ? (micro > 0 && micro < 1_000_000 ? " Unsettled covers the network fee on sends of $1 or more." : " Network fee covered by Unsettled.") : ""}
      </p>
      <button disabled={!ready || busy} className="w-full rounded-xl bg-bone px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-white disabled:opacity-40">
        {busy ? "Sending…" : micro > 0 ? `Send ${fmtMicro(micro, 2)} USDC` : "Send USDC"}
      </button>
    </form>
  );
}

function CashOut({ isEmail, goSend }: { isEmail: boolean; goSend: () => void }) {
  const act = useTurnkeyAction();
  const { publicKey } = useWallet();
  const address = publicKey?.toBase58() ?? "";
  const [warned, setWarned] = useState(false);
  return (
    <div className="space-y-4 text-sm">
      <p className="text-xs text-muted">Withdraw from the perp first (Account panel) so the USDC is back in your wallet.</p>
      {RAMPS_ENABLED && isEmail ? (
        <button onClick={() => act("Couldn't open the cash-out", () => turnkeyFunds.offRamp(address))} className="w-full rounded-xl bg-signal px-4 py-3 font-semibold text-ink hover:brightness-110">
          Sell USDC to your bank or card
        </button>
      ) : null}
      <button onClick={goSend} className="w-full rounded-xl border border-graphite bg-raise px-4 py-3 text-left hover:border-bone/30">
        <span className="block font-medium">Send to an exchange or wallet</span>
        <span className="block text-xs text-muted">Then sell for cash there. Use a USDC on Solana deposit address.</span>
      </button>
      {isEmail && (
        <div className="rounded-xl border border-graphite p-4">
          <p className="font-medium">Export your private key</p>
          <p className="mt-1 text-xs text-muted">
            Your email wallet is yours. Import the key into Phantom or Solflare to use it anywhere. Anyone who sees it can take your funds, so never share it.
          </p>
          {warned ? (
            <button onClick={() => act("Couldn't export the key", () => turnkeyFunds.exportKey(address))} className="mt-3 rounded-lg bg-alert/90 px-3 py-1.5 text-xs font-semibold text-ink">
              Show my key in Turnkey&apos;s secure window
            </button>
          ) : (
            <button onClick={() => setWarned(true)} className="mt-3 rounded-lg border border-graphite px-3 py-1.5 text-xs hover:border-bone/30">
              Export key…
            </button>
          )}
        </div>
      )}
    </div>
  );
}
