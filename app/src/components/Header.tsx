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
import { IS_LOCAL } from "@/lib/config";
import { fmtMicro, fmtVol, shortKey } from "@/lib/math";

const NAV = [
  { href: "/hedge", label: "Hedge my LP" },
  { href: "/trade", label: "Trade" },
  { href: "/cover", label: "Crash cover" },
  { href: "/fear30", label: "How FEAR30 works" },
  { href: "/proof", label: "Proof" },
];

export function Header() {
  const path = usePathname();
  const { snap, error } = useMarket();
  return (
    <header className="sticky top-0 z-40 border-b border-graphite/70 bg-ink/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-4 px-4 sm:px-6">
        <Link href="/" aria-label="Unsettled home">
          <Wordmark />
        </Link>
        <nav className="ml-4 hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={`rounded-lg px-3 py-1.5 text-sm transition ${path === n.href ? "bg-raise text-bone" : "text-muted hover:text-bone"}`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <div className="hidden items-center gap-2 rounded-full border border-graphite px-3 py-1 sm:flex" title={error ?? undefined}>
            <span className={`size-1.5 rounded-full ${error ? "bg-alert" : snap?.stale ? "bg-muted" : "bg-signal"}`} />
            <span className="text-xs text-muted">{IS_LOCAL ? "Mainnet fork" : "Mainnet"}</span>
            {snap?.index && <span className="num text-xs text-bone">FEAR30 {fmtVol(snap.index.emaBps, 1)}</span>}
          </div>
          <WalletButton />
        </div>
      </div>
      <nav className="flex gap-1 overflow-x-auto border-t border-graphite/60 px-3 py-1.5 md:hidden">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={`shrink-0 rounded-lg px-3 py-1 text-sm ${path === n.href ? "bg-raise text-bone" : "text-muted"}`}>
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
      <button onClick={open} className="rounded-lg bg-bone px-3.5 py-1.5 text-sm font-semibold text-ink transition hover:bg-white">
        Connect
      </button>
    );
  }
  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setMenu((m) => !m)}
        className="flex items-center gap-2 rounded-lg border border-graphite bg-panel px-3 py-1.5 text-sm hover:border-bone/30"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {wallet && <img src={wallet.adapter.icon} alt="" className="size-4 rounded" />}
        <span className="num">{shortKey(publicKey.toBase58())}</span>
        {usdc !== null && <span className="num hidden text-muted sm:inline">{fmtMicro(usdc, 0)}</span>}
      </button>
      {menu && (
        <div className="absolute right-0 mt-2 w-56 rounded-xl border border-graphite bg-panel p-1.5 shadow-2xl">
          {IS_LOCAL && (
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
