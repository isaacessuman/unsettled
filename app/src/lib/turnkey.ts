// Email / passkey login through Turnkey embedded wallets, exposed to the rest of the app
// as an ordinary Solana wallet adapter. Every user gets their own Turnkey sub-organisation
// and Solana key; Turnkey signs inside secure enclaves and neither Turnkey nor Unsettled
// can sign alone. Signing is relayed through <TurnkeyBridge/>, which lives inside
// TurnkeyProvider and has access to the useTurnkey() hook.
import {
  BaseSignerWalletAdapter,
  WalletReadyState,
  type TransactionOrVersionedTransaction,
  type WalletName,
} from "@solana/wallet-adapter-base";
import { PublicKey, Transaction, VersionedTransaction, type TransactionVersion } from "@solana/web3.js";

export const TURNKEY_ORG_ID = process.env.NEXT_PUBLIC_TURNKEY_ORG_ID ?? "";
export const TURNKEY_AUTH_PROXY_ID = process.env.NEXT_PUBLIC_TURNKEY_AUTH_PROXY_CONFIG_ID ?? "";
export const TURNKEY_ENABLED = !!(TURNKEY_ORG_ID && TURNKEY_AUTH_PROXY_ID);

export const TurnkeyWalletName = "Email or passkey" as WalletName<"Email or passkey">;

/** The one Solana account every new user gets at sign-up. */
export const SOLANA_ACCOUNT = {
  curve: "CURVE_ED25519",
  pathFormat: "PATH_FORMAT_BIP32",
  path: "m/44'/501'/0'/0'",
  addressFormat: "ADDRESS_FORMAT_SOLANA",
} as const;

export type TurnkeyBridge = {
  /** Opens Turnkey's sign-in if needed; resolves with the user's Solana address. */
  login: () => Promise<string>;
  /** True once Turnkey has loaded and finds a live session. */
  hasSession: () => Promise<boolean>;
  /** Hex-encoded unsigned transaction in, hex-encoded signed transaction out. */
  sign: (unsignedHex: string, expectedAddress?: string) => Promise<string>;
  logout: () => Promise<void>;
  /** Card / bank purchase of USDC on Solana straight into this wallet (Coinbase or MoonPay via Turnkey). */
  onRamp: (usd?: number, expectedAddress?: string) => Promise<void>;
  /** Sell USDC from this wallet for cash. */
  offRamp: (usdc?: number, expectedAddress?: string) => Promise<void>;
  /** Shows the wallet's private key in Turnkey's secure export screen, so the user can take it anywhere. */
  exportKey: (expectedAddress?: string) => Promise<void>;
};

let bridge: TurnkeyBridge | null = null;
const waiting: ((b: TurnkeyBridge) => void)[] = [];
export function setTurnkeyBridge(b: TurnkeyBridge | null) {
  bridge = b;
  if (b) waiting.splice(0).forEach((w) => w(b));
}
const getBridge = () => (bridge ? Promise.resolve(bridge) : new Promise<TurnkeyBridge>((r) => waiting.push(r)));

const ICON =
  "data:image/svg+xml;base64," +
  (typeof btoa === "function"
    ? btoa(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#15161B"/><rect x="7" y="10" width="18" height="13" rx="2.5" fill="none" stroke="#C6F432" stroke-width="2"/><path d="m8 12 8 6 8-6" fill="none" stroke="#C6F432" stroke-width="2" stroke-linejoin="round"/></svg>',
      )
    : "");

export class TurnkeyAdapter extends BaseSignerWalletAdapter {
  name = TurnkeyWalletName;
  url = "https://www.turnkey.com";
  icon = ICON;
  readyState = typeof window === "undefined" ? WalletReadyState.Unsupported : WalletReadyState.Loadable;
  supportedTransactionVersions: ReadonlySet<TransactionVersion> = new Set(["legacy", 0] as TransactionVersion[]);
  connecting = false;
  private key: PublicKey | null = null;

  get publicKey() {
    return this.key;
  }

  async connect() {
    if (this.key) return;
    this.connecting = true;
    try {
      const addr = await (await getBridge()).login();
      this.key = new PublicKey(addr);
      this.emit("connect", this.key);
    } catch (e) {
      this.emit("error", e as never);
      throw e;
    } finally {
      this.connecting = false;
    }
  }

  async disconnect() {
    this.key = null;
    try {
      await bridge?.logout();
    } catch {}
    this.emit("disconnect");
  }

  async signTransaction<T extends TransactionOrVersionedTransaction<this["supportedTransactionVersions"]>>(tx: T): Promise<T> {
    if (!this.key) throw new Error("Sign in first");
    const b = await getBridge();
    if (tx instanceof VersionedTransaction) {
      const signed = await b.sign(Buffer.from(tx.serialize()).toString("hex"), this.key.toBase58());
      return VersionedTransaction.deserialize(Buffer.from(signed, "hex")) as T;
    }
    const legacy = tx as Transaction;
    const signedHex = await b.sign(legacy.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("hex"), this.key.toBase58());
    const signed = Transaction.from(Buffer.from(signedHex, "hex"));
    // Keep the original object (and any signatures already on it) and copy ours across.
    const mine = signed.signatures.find((s) => s.publicKey.equals(this.key!));
    if (!mine?.signature) throw new Error("Turnkey didn't return a signature");
    legacy.addSignature(this.key, mine.signature);
    return legacy as T;
  }
}

/** Fiat ramps are live only once the Turnkey org has Coinbase/MoonPay enabled (see docs/FUNDING.md). */
export const RAMPS_ENABLED = TURNKEY_ENABLED && process.env.NEXT_PUBLIC_TURNKEY_RAMPS === "1";
/** Email-wallet extras, for the Funds panel. Each opens a Turnkey modal. */
export const turnkeyFunds = {
  onRamp: async (address: string, usd?: number) => (await getBridge()).onRamp(usd, address),
  offRamp: async (address: string, usdc?: number) => (await getBridge()).offRamp(usdc, address),
  exportKey: async (address: string) => (await getBridge()).exportKey(address),
};

/** For wallet autoConnect: reconnect silently only if a Turnkey session is still alive. */
export async function turnkeyHasSession() {
  const b = await Promise.race([getBridge(), new Promise<null>((r) => setTimeout(() => r(null), 10_000))]);
  return b ? b.hasSession() : false;
}

/** Set when the user picks "Email or passkey", so autoConnect lets the sign-in open. */
export const turnkeyIntent = { clicked: false };
