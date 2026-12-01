// Demo world on a Surfpool mainnet fork, then a keeper loop.
//
// Seeds: config, two pm-AMM ladders (14d + 45d) with real USDC liquidity,
// the FEAR30 index, the perp, and a market maker quoting around the index.
// Then every TICK seconds it drifts the forked Pyth price a little, cranks
// FEAR30 and funding, re-quotes the market maker and sometimes trades, so the
// app has a live, moving market to show.
//
//   KEYPAIR=/path/to/localnet-only.json node demo-surfnet.cjs          # seed + keep
//   KEYPAIR=... node demo-surfnet.cjs --seed-only
//   KEYPAIR=... node demo-surfnet.cjs --keep-only
//
// Localnet only: uses Surfpool cheatcodes and a throwaway keypair.
const fs = require("fs");
const path = require("path");
const anchor = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const { getOrCreateAssociatedTokenAccount, getAssociatedTokenAddressSync } = require("@solana/spl-token");
const { Connection, Keypair, PublicKey, SystemProgram, ComputeBudgetProgram, LAMPORTS_PER_SOL, Transaction } = require("@solana/web3.js");

const RPC = process.env.RPC || "http://127.0.0.1:8899";
const TICK = Number(process.env.TICK || 15);
const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MPL = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const RENT = new PublicKey("SysvarRent111111111111111111111111111111111");
const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const YEAR = 365 * 86400;
const LP_PER_STRIKE = 1000;

const idl = JSON.parse(fs.readFileSync(path.join(__dirname, "../target/idl/unsettled.json"), "utf8"));
const programId = new PublicKey(idl.address);
const pda = (seeds, prog = programId) => PublicKey.findProgramAddressSync(seeds, prog)[0];
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const pct = (bps) => `${(bps / 100).toFixed(2)}%`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const config = pda([Buffer.from("config")]);
const index = pda([Buffer.from("index")]);
const wallet = pda([Buffer.from("wallet")]);
const perp = pda([Buffer.from("perp")]);
const vault = pda([Buffer.from("perp_vault")]);

async function main() {
  const args = new Set(process.argv.slice(2));
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.KEYPAIR, "utf8"))));
  const connection = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(kp), { commitment: "confirmed" });
  const program = new anchor.Program(idl, provider);
  const pm = PmAmmClient.fromProvider(provider, PM_AMM, USDC);
  const cu = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
  const now = async () => connection.getBlockTime(await connection.getSlot());

  if ((await connection.getBalance(kp.publicKey)) < 20 * LAMPORTS_PER_SOL) {
    await connection.confirmTransaction(await connection.requestAirdrop(kp.publicKey, 100 * LAMPORTS_PER_SOL));
  }
  await rpc("surfnet_setTokenAccount", [kp.publicKey.toBase58(), USDC.toBase58(), { amount: 200_000 * 1e6 }]);
  const usdcAta = (await getOrCreateAssociatedTokenAccount(connection, kp, USDC, kp.publicKey)).address;

  // The fork's Pyth account is frozen; we own its price from here on.
  const pythAcc = await connection.getAccountInfo(PYTH_SOL_USD);
  const expo = pythAcc.data.readInt32LE(89);
  let spotMicro = Number(pythAcc.data.readBigInt64LE(73)) * 10 ** (expo + 6);
  const writePyth = async () => {
    const d = Buffer.from(pythAcc.data);
    d.writeBigInt64LE(BigInt(Math.round(spotMicro * 10 ** (-expo - 6))), 73);
    d.writeBigUInt64LE(BigInt(Math.round(spotMicro * 10 ** (-expo - 6) / 2000)), 81);
    d.writeBigInt64LE(BigInt(await now()), 93);
    await rpc("surfnet_setAccount", [PYTH_SOL_USD.toBase58(), { data: d.toString("hex"), lamports: pythAcc.lamports, owner: pythAcc.owner.toBase58(), executable: false }]);
  };
  console.log(`SOL/USD start: $${(spotMicro / 1e6).toFixed(2)}`);

  const ladders = [];
  const loadLadders = async () => {
    const cfg = await program.account.config.fetch(config);
    ladders.length = 0;
    for (let i = 0; i < cfg.ladderCount; i++) ladders.push(pda([Buffer.from("ladder"), u32(i)]));
  };

  const crank = async () => {
    await writePyth();
    const remaining = [];
    const live = [];
    const t = await now();
    for (const l of ladders) {
      const lad = await program.account.ladder.fetch(l);
      if (lad.expiryTs.toNumber() - t < 3600) continue;
      live.push(l);
    }
    for (const l of live.slice(-2)) {
      remaining.push({ pubkey: l, isSigner: false, isWritable: false });
      const lad = await program.account.ladder.fetch(l);
      for (let i = 0; i < lad.strikeCount; i++) if (lad.createdMask & (1 << i)) remaining.push({ pubkey: lad.markets[i], isSigner: false, isWritable: false });
    }
    await program.methods.updateIndex(Math.min(live.length, 2))
      .accountsPartial({ config, index, priceUpdate: PYTH_SOL_USD })
      .remainingAccounts(remaining).preInstructions([cu]).rpc();
    await program.methods.crankFunding().accountsPartial({ perp, index }).rpc();
    return program.account.fearIndex.fetch(index);
  };

  // ------------------------------------------------------------------ seed --
  if (!args.has("--keep-only")) {
    if (!(await connection.getAccountInfo(config))) {
      await program.methods.initializeConfig([...pythAcc.data.subarray(41, 73)])
        .accountsPartial({ admin: kp.publicKey, config, index, wallet, collateralMint: USDC, systemProgram: SystemProgram.programId })
        .rpc();
    }
    await provider.sendAndConfirm(new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: wallet, lamports: 1 * LAMPORTS_PER_SOL })));

    const t0 = await now();
    const seeded = (await program.account.config.fetch(config)).ladderCount > 0;
    for (const [days, sigma] of seeded ? [] : [[14, 0.72], [45, 0.84]]) {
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
        await pm.send.depositLiquidity(market, LP_PER_STRIKE);
      }
      console.log(`ladder #${cfg.ladderCount}: ${days}d, ${strikes.length} strikes, opened at ${sigma * 100}% vol, $${LP_PER_STRIKE} LP each`);
    }
    await loadLadders();

    if (!(await connection.getAccountInfo(perp))) {
      const params = { imBps: 3334, mmBps: 2000, takerFeeBps: 10, liqFeeBps: 100, oiDepthBps: 20_000, maxPosition: new anchor.BN(20_000), maxOpenInterest: new anchor.BN(100_000) };
      await program.methods.initPerp(params)
        .accountsPartial({ admin: kp.publicKey, config, perp, collateralMint: USDC, vault, tokenProgram: TOKEN, systemProgram: SystemProgram.programId })
        .rpc();
      console.log("perp initialised");
    }
    const idx = await crank();
    console.log(`FEAR30 = ${pct(idx.fear30Bps)} (smoothed ${pct(idx.fear30EmaBps)}), depth $${(idx.depthMicro.toNumber() / 1e6).toFixed(0)}`);
  }
  await loadLadders();

  // --------------------------------------------------------- market maker --
  const slotOf = async (owner) => {
    const p = await program.account.perp.fetch(perp);
    return p.traders.findIndex((t) => t.owner.equals(owner));
  };
  let mm = await slotOf(kp.publicKey);
  if (mm < 0) {
    await program.methods.registerTrader().accountsPartial({ owner: kp.publicKey, perp }).rpc();
    mm = await slotOf(kp.publicKey);
    await program.methods.deposit(mm, new anchor.BN(50_000 * 1e6))
      .accountsPartial({ owner: kp.publicKey, perp, index, vault, userCollateral: usdcAta, tokenProgram: TOKEN }).rpc();
    console.log(`market maker in slot ${mm} with $50,000`);
  }

  // A second, smaller "flow" trader so the tape has prints.
  const flow = Keypair.fromSeed(require("crypto").createHash("sha256").update(Buffer.from(kp.secretKey)).update("unsettled-demo-flow").digest());
  const flowProgram = new anchor.Program(idl, new anchor.AnchorProvider(connection, new anchor.Wallet(flow), { commitment: "confirmed" }));
  let fs_ = await slotOf(flow.publicKey);
  if (fs_ < 0) {
    await connection.confirmTransaction(await connection.requestAirdrop(flow.publicKey, 10 * LAMPORTS_PER_SOL));
    await rpc("surfnet_setTokenAccount", [flow.publicKey.toBase58(), USDC.toBase58(), { amount: 20_000 * 1e6 }]);
    const flowAta = getAssociatedTokenAddressSync(USDC, flow.publicKey);
    await flowProgram.methods.registerTrader().accountsPartial({ owner: flow.publicKey, perp }).rpc();
    fs_ = await slotOf(flow.publicKey);
    await flowProgram.methods.deposit(fs_, new anchor.BN(10_000 * 1e6))
      .accountsPartial({ owner: flow.publicKey, perp, index, vault, userCollateral: flowAta, tokenProgram: TOKEN }).rpc();
  }

  const quote = async (centre) => {
    const ixs = [await program.methods.cancelOrder(mm, new anchor.BN(0)).accountsPartial({ owner: kp.publicKey, perp, index }).instruction()];
    // Five levels each side, tighter and thicker near the centre.
    for (let i = 1; i <= 5; i++) {
      const step = Math.max(10, Math.round(centre * 0.004 * i));
      const qty = new anchor.BN(Math.round(2000 / i + Math.random() * 300));
      ixs.push(await program.methods.placeOrder(mm, { bid: {} }, centre - step, qty, false).accountsPartial({ owner: kp.publicKey, perp, index }).instruction());
      ixs.push(await program.methods.placeOrder(mm, { ask: {} }, centre + step, qty, false).accountsPartial({ owner: kp.publicKey, perp, index }).instruction());
    }
    await provider.sendAndConfirm(new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs));
  };

  if (args.has("--seed-only")) {
    const idx = await crank();
    await quote(idx.fear30EmaBps);
    console.log("seeded; book quoted around", pct(idx.fear30EmaBps));
    return;
  }

  // ---------------------------------------------------------------- keep ---
  // Ladder pools are only re-priced by trades and nobody arbitrages them on a fork,
  // so keep SOL near where the newest ladder was struck (spot = lowest strike / 0.8).
  const newest = await program.account.ladder.fetch(ladders.at(-1));
  const homeSpot = Number(newest.strikes[0]) / 0.8;
  console.log(`keeper running every ${TICK}s around SOL $${(homeSpot / 1e6).toFixed(2)} (Ctrl-C to stop)`);
  for (;;) {
    try {
      // Gentle mean-reverting walk with occasional jolts so FEAR30 has something to read.
      const jolt = Math.random() < 0.06 ? (Math.random() - 0.5) * 0.03 : 0;
      const pull = 0.12 * Math.log(homeSpot / spotMicro);
      spotMicro *= Math.exp((Math.random() - 0.5) * 0.004 + jolt + pull);
      const idx = await crank();
      await quote(idx.fear30EmaBps);
      if (Math.random() < 0.6) {
        const side = Math.random() < 0.5 ? { bid: {} } : { ask: {} };
        const px = side.bid ? Math.round(idx.fear30EmaBps * 1.05) : Math.round(idx.fear30EmaBps * 0.95);
        await flowProgram.methods.placeOrder(fs_, side, px, new anchor.BN(20 + Math.floor(Math.random() * 80)), true)
          .accountsPartial({ owner: flow.publicKey, perp, index }).rpc().catch(() => {});
      }
      console.log(`${new Date().toISOString().slice(11, 19)}  SOL $${(spotMicro / 1e6).toFixed(2)}  FEAR30 ${pct(idx.fear30Bps)}  ema ${pct(idx.fear30EmaBps)}`);
    } catch (e) {
      console.error("tick failed:", e.message ?? e);
    }
    await sleep(TICK * 1000);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
