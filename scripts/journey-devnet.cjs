// End-to-end user journey against a live deployment (devnet by default).
//
//   RPC=<devnet rpc> USDC_MINT=<test mint> KEYPAIR=/path/to/funded-test-wallet.json node journey-devnet.cjs
//
// The wallet needs test USDC and a little SOL (the app's faucet gives both). Steps:
// open a seat, deposit, go long FEAR30 at market, check the position, close it, withdraw,
// then buy a little Crash cover on a live ladder strike and sell it back.
const fs = require("fs");
const path = require("path");
const anchor = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { getAssociatedTokenAddressSync, getAccount } = require("@solana/spl-token");
const { Connection, Keypair, PublicKey } = require("@solana/web3.js");

const RPC = process.env.RPC || "https://api.devnet.solana.com";
const USDC = new PublicKey(process.env.USDC_MINT);
const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const idlPath = [path.join(__dirname, "../target/idl/unsettled.json"), path.join(__dirname, "../app/src/lib/idl/unsettled.json")].find((p) => fs.existsSync(p));
const idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));
const programId = new PublicKey(idl.address);
const pda = (seeds) => PublicKey.findProgramAddressSync(seeds, programId)[0];
const perp = pda([Buffer.from("perp")]);
const index = pda([Buffer.from("index")]);
const vault = pda([Buffer.from("perp_vault")]);
const config = pda([Buffer.from("config")]);

let passed = 0, failed = 0;
const check = (name, ok, detail = "") => {
  ok ? passed++ : failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

async function main() {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.KEYPAIR_JSON || fs.readFileSync(process.env.KEYPAIR, "utf8"))));
  const connection = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(kp), { commitment: "confirmed" });
  const program = new anchor.Program(idl, provider);
  const ata = getAssociatedTokenAddressSync(USDC, kp.publicKey);
  const usdc = async () => Number((await getAccount(connection, ata)).amount);
  const accts = { owner: kp.publicKey, perp, index, vault, userCollateral: ata, tokenProgram: TOKEN };

  const start = await usdc();
  check("wallet has test USDC", start >= 120e6, `$${start / 1e6}`);

  // Seat
  let p = await program.account.perp.fetch(perp);
  let slot = p.traders.findIndex((t) => t.owner.equals(kp.publicKey));
  if (slot < 0) {
    await program.methods.registerTrader().accountsPartial({ owner: kp.publicKey, perp }).rpc();
    p = await program.account.perp.fetch(perp);
    slot = p.traders.findIndex((t) => t.owner.equals(kp.publicKey));
  }
  check("seat opened", slot >= 0, `slot ${slot}`);

  await program.methods.deposit(slot, new anchor.BN(100e6)).accountsPartial(accts).rpc();
  p = await program.account.perp.fetch(perp);
  check("deposited $100", p.traders[slot].collateral.toNumber() >= 100e6);

  // Long at market: an IOC buy priced through the best ask fills against the market maker.
  const idx = await program.account.fearIndex.fetch(index);
  const mark = idx.fear30EmaBps;
  const before = p.traders[slot].position.toNumber();
  await program.methods.placeOrder(slot, { bid: {} }, Math.round(mark * 1.05), new anchor.BN(200), true).accountsPartial({ owner: kp.publicKey, perp, index }).rpc();
  p = await program.account.perp.fetch(perp);
  const pos = p.traders[slot].position.toNumber() - before;
  check("long 200 contracts filled", pos > 0, `${pos} filled at FEAR30 ≈ ${(mark / 100).toFixed(2)}`);

  // Close
  const held = p.traders[slot].position.toNumber();
  if (held > 0) await program.methods.placeOrder(slot, { ask: {} }, Math.round(mark * 0.95), new anchor.BN(held), true).accountsPartial({ owner: kp.publicKey, perp, index }).rpc();
  p = await program.account.perp.fetch(perp);
  check("position closed", p.traders[slot].position.toNumber() === 0);

  // Withdraw what's left (equity after fees)
  const t = p.traders[slot];
  const equity = t.collateral.toNumber() + t.quote.toNumber();
  await program.methods.withdraw(slot, new anchor.BN(Math.floor(equity))).accountsPartial(accts).rpc();
  const after = await usdc();
  check("withdrew to wallet", after > start - 5e6, `wallet $${(after / 1e6).toFixed(2)}, round trip cost $${((start - after) / 1e6).toFixed(4)}`);

  // Crash cover: buy YES on the lowest live strike, then sell it back.
  const cfg = await program.account.config.fetch(config);
  const lad = await program.account.ladder.fetch(pda([Buffer.from("ladder"), Buffer.from(new Uint32Array([cfg.ladderCount - 1]).buffer)]));
  const market = lad.markets[0];
  const pm = PmAmmClient.fromProvider(provider, PM_AMM, USDC);
  const yesMint = PublicKey.findProgramAddressSync([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM)[0];
  const yesAta = getAssociatedTokenAddressSync(yesMint, kp.publicKey);
  await pm.send.swap(market, "usdcToYes", 5e6, 0);
  const yes = Number((await getAccount(connection, yesAta)).amount);
  check("bought $5 of Crash cover", yes > 0, `${(yes / 1e6).toFixed(2)} contracts, pays $1 each if SOL < $${(Number(lad.strikes[0]) / 1e6).toFixed(2)}`);
  await pm.send.swap(market, "yesToUsdc", yes, 0);
  check("sold the cover back", Number((await getAccount(connection, yesAta)).amount) === 0);

  console.log(`\n${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("FAIL ", e.message ?? e);
  process.exit(1);
});
