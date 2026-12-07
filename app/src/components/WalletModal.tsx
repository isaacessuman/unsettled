"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletReadyState, type WalletName } from "@solana/wallet-adapter-base";
import { IS_DEVNET, IS_LOCAL } from "@/lib/config";
import { TurnkeyWalletName, turnkeyIntent } from "@/lib/turnkey";
import { useSponsored } from "@/lib/actions";

const Ctx = createContext<{ open: () => void } | null>(null);
export const useWalletModal = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWalletModal outside provider");
  return c;
};

const SUGGESTED = [
  { name: "Phantom", url: "https://phantom.com/download" },
  { name: "Solflare", url: "https://solflare.com/download" },
  { name: "Backpack", url: "https://backpack.app/download" },
];

export function WalletModalProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const { wallets, select, connected, wallet: selected, connect } = useWallet();
  const [pending, setPending] = useState<string | null>(null);
  const sponsored = useSponsored();

  // Close once a wallet connects (adjust state during render).
  if (connected && (isOpen || pending)) {
    setOpen(false);
    setPending(null);
  }

  // WalletProvider has autoConnect on, so select() alone connects.

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const installed = wallets
    .filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable)
    // Email / passkey first: it's the path for anyone without a wallet extension.
    .sort((a, b) => Number(b.adapter.name === TurnkeyWalletName) - Number(a.adapter.name === TurnkeyWalletName));
  const missing = SUGGESTED.filter((s) => !wallets.some((w) => w.adapter.name === s.name && w.readyState === WalletReadyState.Installed));

  return (
    <Ctx.Provider value={{ open: () => setOpen(true) }}>
      {children}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setOpen(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Connect a wallet"
              className="w-full max-w-sm rounded-2xl border border-graphite bg-panel p-5 shadow-2xl"
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 16, opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 30 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-semibold">Connect a wallet</h2>
                <button onClick={() => setOpen(false)} className="text-xl leading-none text-faint hover:text-bone" aria-label="Close">
                  ×
                </button>
              </div>
              <ul className="space-y-2">
                {installed.map((w) => (
                  <li key={w.adapter.name}>
                    <button
                      onClick={() => {
                        if (w.adapter.name === TurnkeyWalletName) {
                          // Turnkey shows its own sign-in dialog; get out of its way.
                          turnkeyIntent.clicked = true;
                          setOpen(false);
                          if (selected?.adapter.name === TurnkeyWalletName) {
                            connect().catch(() => {});
                            return;
                          }
                        } else setPending(w.adapter.name);
                        select(w.adapter.name as WalletName);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-graphite bg-raise px-3.5 py-3 text-left transition hover:border-bone/30 hover:bg-graphite/60"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={w.adapter.icon} alt="" className="size-7 rounded-md" />
                      <span className="flex-1">
                        <span className="block font-medium">{w.adapter.name}</span>
                        {w.adapter.name === TurnkeyWalletName && (
                          <span className="block text-xs text-muted">No extension, no seed phrase.{sponsored ? " Fees covered." : ""}</span>
                        )}
                      </span>
                      {w.adapter.name === TurnkeyWalletName ? (
                        <span className="rounded-full bg-signal/15 px-2 py-0.5 text-[11px] font-medium text-signal">Easiest</span>
                      ) : pending === w.adapter.name ? (
                        <span className="text-xs text-muted">Connecting…</span>
                      ) : w.readyState === WalletReadyState.Loadable && IS_LOCAL ? (
                        <span className="rounded-full bg-signal/15 px-2 py-0.5 text-[11px] font-medium text-signal">Local fork</span>
                      ) : (
                        <span className="text-xs text-muted">Detected</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {missing.length > 0 && (
                <div className="mt-4 border-t border-graphite pt-4">
                  <p className="mb-2 text-xs text-muted">Don&apos;t have one yet?</p>
                  <div className="flex gap-2">
                    {missing.map((s) => (
                      <a key={s.name} href={s.url} target="_blank" rel="noreferrer" className="rounded-lg border border-graphite px-3 py-1.5 text-xs text-muted hover:text-bone">
                        {s.name} ↗
                      </a>
                    ))}
                  </div>
                </div>
              )}
              {IS_LOCAL && (
                <p className="mt-4 text-xs leading-relaxed text-faint">
                  You&apos;re on a local mainnet fork. The demo wallet is a throwaway key kept in this browser; use the faucet for test USDC.
                </p>
              )}
              {IS_DEVNET && (
                <p className="mt-4 text-xs leading-relaxed text-faint">
                  This is Solana devnet: test USDC only, no real money. Email sign-in is easiest; a browser wallet must be switched to devnet.
                </p>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Ctx.Provider>
  );
}
