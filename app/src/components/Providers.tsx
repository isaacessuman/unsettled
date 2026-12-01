"use client";
import { useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { IS_LOCAL, RPC_URL } from "@/lib/config";
import { LocalBurnerAdapter } from "@/lib/burner";
import { MarketProvider } from "@/lib/store";
import { ToastProvider } from "@/lib/toast";
import { WalletModalProvider } from "./WalletModal";

export function Providers({ children }: { children: ReactNode }) {
  // Phantom, Solflare, Backpack… are picked up through Wallet Standard.
  // The demo wallet exists only on the local fork.
  const wallets = useMemo(() => (IS_LOCAL ? [new LocalBurnerAdapter()] : []), []);
  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect>
        <ToastProvider>
          <MarketProvider>
            <WalletModalProvider>{children}</WalletModalProvider>
          </MarketProvider>
        </ToastProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
