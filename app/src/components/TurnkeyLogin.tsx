"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { AuthState, ClientState, TurnkeyProvider, useTurnkey, type TurnkeyProviderConfig } from "@turnkey/react-wallet-kit";
import { SOLANA_ACCOUNT, TURNKEY_AUTH_PROXY_ID, TURNKEY_ORG_ID, setTurnkeyBridge } from "@/lib/turnkey";

const wallet = { walletName: "Unsettled", walletAccounts: [SOLANA_ACCOUNT] };

const config: TurnkeyProviderConfig = {
  organizationId: TURNKEY_ORG_ID,
  authProxyConfigId: TURNKEY_AUTH_PROXY_ID,
  auth: {
    // Every new user gets exactly one Solana account, whichever way they sign up.
    createSuborgParams: { emailOtpAuth: { customWallet: wallet }, passkeyAuth: { customWallet: wallet, passkeyName: "Unsettled" } },
    autoRefreshSession: true,
  },
  ui: {
    darkMode: true,
    preferLargeActionButtons: true,
    borderRadius: 16,
    authModal: { methodOrder: ["email", "passkey"] },
    colors: {
      dark: {
        primary: "#c6f432",
        primaryText: "#0b0b0f",
        button: "#1b1c22",
        modalBackground: "#15161b",
        modalText: "#f2f0ea",
        iconBackground: "#2a2b31",
        iconText: "#f2f0ea",
        success: "#c6f432",
        successText: "#0b0b0f",
        danger: "#ff4d4d",
        dangerText: "#0b0b0f",
      },
    },
  },
};

type Tk = ReturnType<typeof useTurnkey>;

const solAccount = (ws: Tk["wallets"]) =>
  ws.flatMap((w) => w.accounts).find((a) => a.addressFormat === "ADDRESS_FORMAT_SOLANA");

/** Waits until `pred` holds, checking the latest hook state. */
function until(pred: () => boolean, ms: number) {
  return new Promise<boolean>((resolve) => {
    if (pred()) return resolve(true);
    const t0 = Date.now();
    const id = setInterval(() => {
      if (pred()) {
        clearInterval(id);
        resolve(true);
      } else if (Date.now() - t0 > ms) {
        clearInterval(id);
        resolve(false);
      }
    }, 250);
  });
}

function Bridge() {
  const tk = useTurnkey();
  const ref = useRef(tk);
  useEffect(() => {
    ref.current = tk;
  });

  useEffect(() => {
    const ready = () => until(() => ref.current.clientState !== ClientState.Loading && ref.current.clientState !== undefined, 10_000);
    const account = async () => {
      let a = solAccount(ref.current.wallets);
      if (!a) {
        // Older users (or a sign-up that skipped wallet creation) get their Solana account now.
        const ws = await ref.current.refreshWallets();
        a = solAccount(ws);
      }
      if (!a) {
        await ref.current.createWallet({ walletName: "Unsettled", accounts: [SOLANA_ACCOUNT] });
        a = solAccount(await ref.current.refreshWallets());
      }
      if (!a) throw new Error("Couldn't create your Solana wallet");
      return a;
    };
    setTurnkeyBridge({
      hasSession: async () => {
        const r = await ready();
        // The stored session can restore a moment after the client reports ready.
        await until(() => ref.current.authState === AuthState.Authenticated, 4_000);
        return r && ref.current.authState === AuthState.Authenticated;
      },
      login: async () => {
        await ready();
        if (ref.current.authState !== AuthState.Authenticated) {
          await ref.current.handleLogin({ title: "Sign in to Unsettled" });
          // The modal resolves on its own schedule; wait for the session (or give up after 10 minutes).
          const ok = await until(() => ref.current.authState === AuthState.Authenticated, 600_000);
          if (!ok) throw new Error("Sign-in cancelled");
        }
        const a = await account();
        return a.address;
      },
      sign: async (unsignedHex) =>
        ref.current.signTransaction({
          unsignedTransaction: unsignedHex,
          transactionType: "TRANSACTION_TYPE_SOLANA",
          walletAccount: await account(),
        }),
      logout: async () => {
        if (ref.current.authState === AuthState.Authenticated) await ref.current.logout();
      },
    });
    return () => setTurnkeyBridge(null);
  }, []);
  return null;
}

export function TurnkeyLogin({ children }: { children: ReactNode }) {
  return (
    <TurnkeyProvider config={config} callbacks={{ onError: (e) => console.warn("Turnkey:", e) }}>
      <Bridge />
      {children}
    </TurnkeyProvider>
  );
}
