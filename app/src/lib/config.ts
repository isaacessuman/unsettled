import { PublicKey } from "@solana/web3.js";
import idl from "./idl/unsettled.json";

export type Cluster = "surfnet" | "mainnet";

export const CLUSTER: Cluster = process.env.NEXT_PUBLIC_CLUSTER === "mainnet" ? "mainnet" : "surfnet";
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ?? (CLUSTER === "surfnet" ? "http://127.0.0.1:8899" : "https://api.mainnet-beta.solana.com");
export const IS_LOCAL = CLUSTER === "surfnet";

export const PROGRAM_ID = new PublicKey(idl.address);
export const PM_AMM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const USDC_MINT = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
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

export const explorerTx = (sig: string) =>
  IS_LOCAL
    ? `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`
    : `https://solscan.io/tx/${sig}`;
export const explorerAccount = (addr: string) =>
  IS_LOCAL
    ? `https://explorer.solana.com/address/${addr}?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`
    : `https://solscan.io/account/${addr}`;
