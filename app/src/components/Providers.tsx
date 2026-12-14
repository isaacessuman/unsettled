"use client";
import { useCallback, useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import type { Adapter } from "@solana/wallet-adapter-base";
import { IS_LOCAL, RPC_URL, RPC_WS_URL } from "@/lib/config";
import { LocalBurnerAdapter } from "@/lib/burner";
import { TURNKEY_ENABLED, TurnkeyAdapter, TurnkeyWalletName, turnkeyHasSession, turnkeyIntent } from "@/lib/turnkey";
import { MarketProvider } from "@/lib/store";
import { ToastProvider } from "@/lib/toast";
import { WalletModalProvider } from "./WalletModal";
import { FundsProvider } from "./FundsModal";
import { TurnkeyLogin } from "./TurnkeyLogin";

export function Providers({ children }: { children: ReactNode }) {
  // Phantom, Solflare, Backpack… are picked up through Wallet Standard.
  // Email / passkey login appears when Turnkey IDs are configured; the demo wallet only on the local fork.
  const wallets = useMemo(
    () => [...(TURNKEY_ENABLED ? [new TurnkeyAdapter()] : []), ...(IS_LOCAL ? [new LocalBurnerAdapter()] : [])],
    [],
  );
  // Reconnect the email wallet on reload only if its session is still alive; never pop the sign-in by itself.
  const autoConnect = useCallback(async (adapter: Adapter) => {
    if (adapter.name !== TurnkeyWalletName) return true;
    if (turnkeyIntent.clicked) {
      turnkeyIntent.clicked = false;
      return true;
    }
    return turnkeyHasSession();
  }, []);
  const tree = (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed", wsEndpoint: RPC_WS_URL }}>
      <WalletProvider wallets={wallets} autoConnect={autoConnect}>
        <ToastProvider>
          <MarketProvider>
            <WalletModalProvider>
              <FundsProvider>{children}</FundsProvider>
            </WalletModalProvider>
          </MarketProvider>
        </ToastProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
  return TURNKEY_ENABLED ? <TurnkeyLogin>{tree}</TurnkeyLogin> : tree;
}
