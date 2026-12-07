"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { Wordmark } from "./Logo";
import { useWalletModal } from "./WalletModal";
import { useFunds } from "./FundsModal";
import { useMarket } from "@/lib/store";
import { useActions } from "@/lib/actions";
import { HAS_FAUCET, IS_DEVNET, IS_LOCAL } from "@/lib/config";
import { fmtMicro, fmtVol, shortKey } from "@/lib/math";

const NAV = [
  { href: "/hedge", label: "Hedge my LP" },
  { href: "/trade", label: "Trade" },
  { href: "/cover", label: "Crash cover" },
  { href: "/fear30", label: "How FEAR30 works" },
  { href: "/proof", label: "Proof" },
  { href: "/tutorial", label: "Learn" },
];

export function Header() {
  const path = usePathname();
  const { snap, error } = useMarket();
  // Trade is the terminal: tighter, mono, uppercase. Everything else is editorial.
  const term = path === "/trade";
  const link = (active: boolean) =>
    term
      ? `relative whitespace-nowrap px-3 py-2 font-mono text-[12px] uppercase tracking-[0.08em] transition ${active ? "text-bone" : "text-muted hover:text-bone"}`
      : `relative whitespace-nowrap px-3 py-2 text-[15px] transition ${active ? "text-signal" : "text-bone/75 hover:text-bone"}`;
  return (
    <header className={`sticky top-0 z-40 border-b border-graphite/70 ${term ? "bg-ink" : "bg-ink/70 backdrop-blur-xl"}`}>
      <div className={`mx-auto flex items-center gap-4 px-4 sm:px-6 ${term ? "h-14 max-w-none" : "h-16 max-w-[1400px]"}`}>
        <Link href="/" aria-label="Unsettled home">
          <Wordmark />
        </Link>
        <span className="ml-3 hidden h-6 w-px bg-graphite lg:block" />
        <nav className="ml-1 hidden items-center lg:flex">
          {NAV.map((n) => {
            const active = path === n.href;
            return (
              <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined} className={link(active)}>
                {n.label}
                {active && <span className={`absolute inset-x-3 h-[2px] rounded-full bg-signal ${term ? "-bottom-[10px]" : "-bottom-[12px]"}`} />}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <div
            className={`hidden items-center gap-2 rounded-full border px-3 py-1.5 sm:flex lg:hidden xl:flex ${error ? "border-alert/40" : "border-signal/30 bg-signal/[0.04]"}`}
            title={error ?? (IS_LOCAL ? "Running on a Solana mainnet fork" : IS_DEVNET ? "Solana devnet: test funds only" : "Solana mainnet")}
          >
            <span className={`size-1.5 rounded-full ${error ? "bg-alert" : snap?.stale ? "bg-muted" : "bg-signal shadow-[0_0_8px_var(--color-signal)]"}`} />
            <span className="num text-xs text-muted">FEAR30</span>
            <span className="num text-[13px] font-medium text-signal">{snap?.index ? fmtVol(snap.index.emaBps, 2) : "—"}</span>
            <span className="hidden text-[11px] text-faint lg:inline">{IS_LOCAL ? "· fork" : IS_DEVNET ? "· devnet" : ""}</span>
          </div>
          <WalletButton />
        </div>
      </div>
      <nav className="flex gap-1 overflow-x-auto border-t border-graphite/60 px-3 py-1.5 lg:hidden">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={`shrink-0 rounded-lg px-3 py-1 text-sm ${path === n.href ? "bg-raise text-signal" : "text-muted"}`}>
            {n.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}

function WalletButton() {
  const { publicKey, disconnect, wallet } = useWallet();
  const { open } = useWalletModal();
  const { usdc } = useMarket();
  const { faucet } = useActions();
  const funds = useFunds();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  if (!publicKey) {
    return (
      <button onClick={open} className="rounded-full bg-bone px-4 py-2 text-sm font-semibold text-ink transition hover:bg-white">
        Connect
      </button>
    );
  }
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setMenu((m) => !m)}
        className="flex items-center gap-2 whitespace-nowrap rounded-full border border-graphite bg-panel/80 px-3.5 py-1.5 text-sm hover:border-bone/30"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {wallet && <img src={wallet.adapter.icon} alt="" className="size-4 rounded" />}
        <span className="num">{shortKey(publicKey.toBase58())}</span>
        {usdc !== null && <span className="num hidden text-muted sm:inline lg:hidden xl:inline">{fmtMicro(usdc, 0)}</span>}
      </button>
      {menu && (
        <div className="absolute right-0 mt-2 w-56 rounded-xl border border-graphite bg-panel p-1.5 shadow-2xl">
          {HAS_FAUCET && (
            <button onClick={() => { faucet(); setMenu(false); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-raise">
              Get test USDC + SOL
            </button>
          )}
          <button onClick={() => { funds.open("add"); setMenu(false); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-raise">
            Add funds
          </button>
          <button onClick={() => { funds.open("send"); setMenu(false); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-raise">
            Send USDC
          </button>
          <button onClick={() => { funds.open("out"); setMenu(false); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-raise">
            {wallet?.adapter.name === "Email or passkey" ? "Cash out & export key" : "Cash out"}
          </button>
          <button
            onClick={() => { navigator.clipboard?.writeText(publicKey.toBase58()); setMenu(false); }}
            className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-raise"
          >
            Copy address
          </button>
          <button onClick={() => { disconnect(); setMenu(false); }} className="w-full rounded-lg px-3 py-2 text-left text-sm text-alert hover:bg-raise">
            Disconnect
          </button>
        </div>
      )}
    </div>
  );
}
