"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { AuthState, ClientState, TurnkeyProvider, useTurnkey, type TurnkeyProviderConfig } from "@turnkey/react-wallet-kit";
import { IS_LOCAL, RPC_URL } from "@/lib/config";
import { SOLANA_ACCOUNT, TURNKEY_AUTH_PROXY_ID, TURNKEY_ORG_ID, setTurnkeyBridge } from "@/lib/turnkey";

/** USDC on Solana mainnet, in the CAIP-19 form Turnkey's ramps use. */
const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" as const;
const USDC_SOLANA = `${SOLANA_MAINNET}/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` as const;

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
    // Sessions expire: ask the user to sign in again rather than fail, and refuse to act
    // if they come back as a different Turnkey user than the connected wallet.
    const ensureSession = async (expected?: string) => {
      if (ref.current.authState !== AuthState.Authenticated) {
        await ref.current.handleLogin({ title: "Your session ended. Sign in to continue" });
        if (!(await until(() => ref.current.authState === AuthState.Authenticated, 600_000))) throw new Error("Sign-in cancelled");
      }
      if (expected && (await account()).address !== expected) {
        throw new Error("You signed in to a different account. Disconnect and connect again to switch.");
      }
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
      sign: async (unsignedHex, expected) => {
        await ensureSession(expected);
        return ref.current.signTransaction({
          unsignedTransaction: unsignedHex,
          transactionType: "TRANSACTION_TYPE_SOLANA",
          walletAccount: await account(),
        });
      },
      onRamp: async (usd, expected) => {
        await ensureSession(expected);
        await ref.current.handleOnRamp({
          walletAccount: await account(),
          lockedCaip2: SOLANA_MAINNET,
          lockedCaip19: USDC_SOLANA,
          defaultFiatCurrencyAmount: usd ? String(usd) : undefined,
          sandboxMode: IS_LOCAL,
          openInNewTab: true,
        });
      },
      offRamp: async (usdc, expected) => {
        await ensureSession(expected);
        await ref.current.handleOffRamp({
          walletAccount: await account(),
          lockedCaip2: SOLANA_MAINNET,
          lockedCaip19: USDC_SOLANA,
          defaultCryptoAmount: usdc ? String(usdc) : undefined,
          sandboxMode: IS_LOCAL,
          openInNewTab: true,
          rpcUrl: RPC_URL,
        });
      },
      exportKey: async (expected) => {
        await ensureSession(expected);
        const a = await account();
        await ref.current.handleExportWalletAccount({ address: a.address, keyFormat: "SOLANA" as never });
      },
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
