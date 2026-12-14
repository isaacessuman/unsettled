import { PublicKey } from "@solana/web3.js";
import idl from "./idl/unsettled.json";

export type Cluster = "surfnet" | "devnet" | "mainnet";

const envCluster = process.env.NEXT_PUBLIC_CLUSTER;
export const CLUSTER: Cluster = envCluster === "mainnet" ? "mainnet" : envCluster === "devnet" ? "devnet" : "surfnet";
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ??
  (CLUSTER === "surfnet" ? "http://127.0.0.1:8899" : CLUSTER === "devnet" ? "https://api.devnet.solana.com" : "https://api.mainnet-beta.solana.com");
/** Websocket endpoint for confirmations; needed when RPC_URL is the same-origin /api/rpc relay. */
export const RPC_WS_URL = process.env.NEXT_PUBLIC_RPC_WS_URL || undefined;
/** Local Surfpool mainnet fork (cheatcodes, demo wallet). */
export const IS_LOCAL = CLUSTER === "surfnet";
export const IS_DEVNET = CLUSTER === "devnet";
/** Test networks hand out test USDC: cheatcodes on the fork, our test mint on devnet. */
export const HAS_FAUCET = IS_LOCAL || IS_DEVNET;
export const NETWORK_LABEL = IS_LOCAL ? "Mainnet fork" : IS_DEVNET ? "Devnet" : "Mainnet";

export const PROGRAM_ID = new PublicKey(idl.address);
export const PM_AMM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/** Real USDC on mainnet and the fork; on devnet our own test mint (NEXT_PUBLIC_USDC_MINT). */
export const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT ?? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
export const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");

const pda = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const CONFIG_PDA = pda([Buffer.from("config")]);
export const INDEX_PDA = pda([Buffer.from("index")]);
export const PERP_PDA = pda([Buffer.from("perp")]);
export const VAULT_PDA = pda([Buffer.from("perp_vault")]);
export const WALLET_PDA = pda([Buffer.from("wallet")]);
export const ladderPda = (id: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(id);
  return pda([Buffer.from("ladder"), b]);
};

// Mirrors programs/unsettled/src/constants.rs
export const LOT_MICRO_PER_BP = 100; // one contract = $0.0001 per bp of FEAR30
export const BPS = 10_000;
export const MARK_BAND_BPS = 500;
export const ORDER_BAND_BPS = 5_000;
/** Program MIN_RESTING_QTY: smaller remainders never rest; an unfilled limit order this small is refused. */
export const MIN_RESTING_QTY = 100;
export const INDEX_STALE_SECS = 1_800;
export const FUNDING_PERIOD_SECS = 86_400;
export const FUNDING_SCALE = 1_000_000;
export const MAX_TRADERS = 48;

const explorer = (kind: "tx" | "address", id: string) =>
  IS_LOCAL
    ? `https://explorer.solana.com/${kind}/${id}?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`
    : IS_DEVNET
      ? `https://solscan.io/${kind === "tx" ? "tx" : "account"}/${id}?cluster=devnet`
      : `https://solscan.io/${kind === "tx" ? "tx" : "account"}/${id}`;
export const explorerTx = (sig: string) => explorer("tx", sig);
export const explorerAccount = (addr: string) => explorer("address", addr);
