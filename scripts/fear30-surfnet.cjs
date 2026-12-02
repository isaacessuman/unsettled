// FEAR30 on a Surfpool mainnet fork with real USDC liquidity and a real trade.
// Needs ./surfnet.sh running with a FRESH deploy of the program.
//
//   KEYPAIR=/path/to/localnet-only.json node fear30-surfnet.cjs
const fs = require("fs");
const path = require("path");
const anchor = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { Connection, Keypair, PublicKey, SystemProgram, ComputeBudgetProgram, LAMPORTS_PER_SOL, Transaction, AccountMeta } = require("@solana/web3.js");

const RPC = process.env.RPC || "http://127.0.0.1:8899";
const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MPL = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const RENT = new PublicKey("SysvarRent111111111111111111111111111111111");
const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const YEAR = 365 * 86400;

const idl = JSON.parse(fs.readFileSync(path.join(__dirname, "../target/idl/unsettled.json"), "utf8"));
const programId = new PublicKey(idl.address);
const pda = (seeds, prog = programId) => PublicKey.findProgramAddressSync(seeds, prog)[0];
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const pct = (bps) => `${(bps / 100).toFixed(2)}%`;

async function rpc(method, params) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

function cdf(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return 0.5 * (1 + Math.sign(z) * erf);
}
const fairPrice = (sigma, k, s, tau) => { const v = sigma * Math.sqrt(tau); return cdf((Math.log(k / s) + v * v / 2) / v); };

async function main() {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.KEYPAIR, "utf8"))));
  const connection = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(kp), { commitment: "confirmed" });
  const program = new anchor.Program(idl, provider);
  const pm = PmAmmClient.fromProvider(provider, PM_AMM, USDC);
  const cu = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
  const now = async () => connection.getBlockTime(await connection.getSlot());

  // Real USDC for the LP and the trader, via cheatcode.
  await rpc("surfnet_setTokenAccount", [kp.publicKey.toBase58(), USDC.toBase58(), { amount: 50_000 * 1e6 }]);

  // Live SOL/USD from the forked Pyth account; keep it fresh as the clock moves.
  const pythAcc = await connection.getAccountInfo(PYTH_SOL_USD);
  const expo = pythAcc.data.readInt32LE(89);
  const spotMicro = Number(pythAcc.data.readBigInt64LE(73)) * 10 ** (expo + 6);
  const refreshPyth = async () => {
    const d = Buffer.from(pythAcc.data);
    d.writeBigInt64LE(BigInt(await now()), 93);
    await rpc("surfnet_setAccount", [PYTH_SOL_USD.toBase58(), { data: d.toString("hex"), lamports: pythAcc.lamports, owner: pythAcc.owner.toBase58(), executable: false }]);
  };
  console.log(`live SOL/USD (forked Pyth): $${(spotMicro / 1e6).toFixed(2)}`);

  const config = pda([Buffer.from("config")]);
  const index = pda([Buffer.from("index")]);
  const wallet = pda([Buffer.from("wallet")]);
  if (!(await connection.getAccountInfo(config))) {
    await program.methods.initializeConfig([...pythAcc.data.subarray(41, 73)])
      .accountsPartial({ admin: kp.publicKey, config, index, wallet, collateralMint: USDC, program: programId,
        programData: PublicKey.findProgramAddressSync([programId.toBuffer()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0],
        systemProgram: SystemProgram.programId })
      .rpc();
  }
  await provider.sendAndConfirm(new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: wallet, lamports: 1 * LAMPORTS_PER_SOL })));

  // Two ladders bracketing 30 days, opened at 70% and 85% vol, $300 LP per strike.
  const t0 = await now();
  const ladders = [];
  for (const [days, sigma] of [[14, 0.7], [45, 0.85]]) {
    const expiry = t0 + days * 86400;
    const tau = (expiry - t0) / YEAR;
    const strikes = [0.8, 0.85, 0.9, 0.95].map((f) => Math.round((spotMicro * f) / 10_000) * 10_000);
    const cfg = await program.account.config.fetch(config);
    const ladder = pda([Buffer.from("ladder"), u32(cfg.ladderCount)]);
    await program.methods.createLadder(new anchor.BN(expiry), strikes.map((k) => new anchor.BN(k)))
      .accountsPartial({ admin: kp.publicKey, config, ladder, systemProgram: SystemProgram.programId }).rpc();
    for (let i = 0; i < strikes.length; i++) {
      const marketId = Math.floor(Math.random() * 2 ** 48);
      const market = pda([Buffer.from("market"), u64(marketId)], PM_AMM);
      const yesMint = pda([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM);
      const noMint = pda([Buffer.from("no_mint"), market.toBuffer()], PM_AMM);
      const meta = (m) => pda([Buffer.from("metadata"), MPL.toBuffer(), m.toBuffer()], MPL);
      const bps = Math.max(100, Math.round(fairPrice(sigma, strikes[i], spotMicro, tau) * 10_000));
      await program.methods.createLadderMarket(i, new anchor.BN(marketId), bps)
        .accountsPartial({
          admin: kp.publicKey, config, ladder, wallet, market, collateralMint: USDC, yesMint, noMint,
          vault: pda([Buffer.from("vault"), market.toBuffer()], PM_AMM), yesMetadata: meta(yesMint), noMetadata: meta(noMint),
          tokenMetadataProgram: MPL, rent: RENT, tokenProgram: TOKEN, pmAmmProgram: PM_AMM, systemProgram: SystemProgram.programId,
        })
        .preInstructions([cu]).rpc();
      await pm.send.depositLiquidity(market, 300);
    }
    console.log(`ladder #${cfg.ladderCount}: ${days}d, strikes ${strikes.map((k) => "$" + (k / 1e6).toFixed(2)).join(" / ")}, opened at ${sigma * 100}% vol, $300 LP each`);
    ladders.push(ladder);
  }

  const crank = async () => {
    await refreshPyth();
    const remaining = [];
    for (const l of ladders) {
      remaining.push({ pubkey: l, isSigner: false, isWritable: false });
      const lad = await program.account.ladder.fetch(l);
      for (let i = 0; i < lad.strikeCount; i++) if (lad.createdMask & (1 << i)) remaining.push({ pubkey: lad.markets[i], isSigner: false, isWritable: false });
    }
    const sig = await program.methods.updateIndex(ladders.length)
      .accountsPartial({ config, index, priceUpdate: PYTH_SOL_USD })
      .remainingAccounts(remaining).preInstructions([cu]).rpc();
    const tx = await connection.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
    const idx = await program.account.fearIndex.fetch(index);
    return { idx, cu: tx.meta.computeUnitsConsumed };
  };

  let { idx, cu: used } = await crank();
  console.log(`FEAR30 = ${pct(idx.fear30Bps)} (14d ${pct(idx.ladderVolBps[0])}, 45d ${pct(idx.ladderVolBps[1])}), ${idx.strikesUsed} strikes, ${used} CU`);

  // A trader buys $100 of crash protection on each 45-day strike.
  const far = await program.account.ladder.fetch(ladders[1]);
  for (let i = 0; i < far.strikeCount; i++) await pm.send.swap(far.markets[i], "usdcToYes", 100 * 1e6, 1);
  ({ idx } = await crank());
  console.log(`after $400 of crash-protection buys: FEAR30 = ${pct(idx.fear30Bps)} (smoothed ${pct(idx.fear30EmaBps)})`);
}

main().catch((e) => { console.error(e); process.exit(1); });
