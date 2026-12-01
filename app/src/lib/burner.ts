// Local-only demo wallet for the Surfpool fork. Never enabled on mainnet.
import {
  BaseSignerWalletAdapter,
  WalletReadyState,
  type TransactionOrVersionedTransaction,
  type WalletName,
} from "@solana/wallet-adapter-base";
import { Keypair, type PublicKey, type TransactionVersion, VersionedTransaction } from "@solana/web3.js";

export const BurnerWalletName = "Local demo wallet" as WalletName<"Local demo wallet">;
const KEY = "unsettled.localnet.burner";

const ICON =
  "data:image/svg+xml;base64," +
  (typeof btoa === "function"
    ? btoa(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#15161B"/><path d="M5 17h5l2.5-9 3 16 2.5-11v4a4.5 4.5 0 0 0 9 0v-7" fill="none" stroke="#C6F432" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      )
    : "");

export class LocalBurnerAdapter extends BaseSignerWalletAdapter {
  name = BurnerWalletName;
  url = "https://github.com/";
  icon = ICON;
  readyState = typeof window === "undefined" ? WalletReadyState.Unsupported : WalletReadyState.Loadable;
  supportedTransactionVersions: ReadonlySet<TransactionVersion> = new Set(["legacy", 0] as TransactionVersion[]);
  connecting = false;
  private kp: Keypair | null = null;

  get publicKey(): PublicKey | null {
    return this.kp?.publicKey ?? null;
  }

  async connect() {
    this.connecting = true;
    try {
      let secret: Uint8Array | null = null;
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) secret = Uint8Array.from(JSON.parse(raw));
      } catch {}
      this.kp = secret ? Keypair.fromSecretKey(secret) : Keypair.generate();
      try {
        localStorage.setItem(KEY, JSON.stringify(Array.from(this.kp.secretKey)));
      } catch {}
      this.emit("connect", this.kp.publicKey);
    } finally {
      this.connecting = false;
    }
  }

  async disconnect() {
    this.kp = null;
    this.emit("disconnect");
  }

  async signTransaction<T extends TransactionOrVersionedTransaction<this["supportedTransactionVersions"]>>(tx: T): Promise<T> {
    if (!this.kp) throw new Error("not connected");
    if (tx instanceof VersionedTransaction) tx.sign([this.kp]);
    else tx.partialSign(this.kp);
    return tx;
  }
}
