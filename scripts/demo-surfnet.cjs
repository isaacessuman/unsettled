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
//   KEYPAIR=... node demo-surfnet.cjs --roll 6     # "The Roll": a ladder that expires in 6 min
//
// The keeper also fires take-profit / stop-loss triggers, liquidates accounts
// below maintenance margin, and settles expired ladders from Pyth if nobody
// has pressed "Resolve" within a minute of expiry.
//
// Two modes, picked from RPC:
// - Surfpool fork (localhost): cheatcodes fund wallets and the keeper simulates SOL's price.
// - Devnet (RPC=https://api.devnet.solana.com USDC_MINT=<our test mint>): real Pyth prices,
//   the admin key is the test mint's authority, and the keeper keeps the ladder pools priced
//   at Volmex SVIV as SOL moves (nobody else arbitrages them on devnet). Test funds only.
const fs = require("fs");
const path = require("path");
const anchor = require("@anchor-lang/core");
const { PmAmmClient, PROTOCOL_DAO } = require("@pm-amm/sdk");
const { getOrCreateAssociatedTokenAccount, getAssociatedTokenAddressSync, getAccount, mintTo } = require("@solana/spl-token");
const { Connection, Keypair, PublicKey, SystemProgram, ComputeBudgetProgram, LAMPORTS_PER_SOL, Transaction } = require("@solana/web3.js");
const { settleWithHermes } = require("./hermes-settle.cjs");

const RPC = process.env.RPC || "http://127.0.0.1:8899";
const IS_FORK = /127\.0\.0\.1|localhost/.test(RPC);
const TICK = Number(process.env.TICK || (IS_FORK ? 15 : 30));
const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const ACCRUE = Buffer.from([23, 76, 128, 149, 229, 247, 72, 228]); // pm-AMM accrue()
const MPL = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const USDC = new PublicKey(process.env.USDC_MINT || "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const RENT = new PublicKey("SysvarRent111111111111111111111111111111111");
const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
const UPGRADEABLE_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
// "hermes": post the exact expiry price from Hermes (mainnet). "push": the push feed account,
// which on the fork carries the keeper's simulated price (accepted up to 60 s after expiry).
const SETTLE = process.env.SETTLE || (IS_FORK || !process.env.PYTH_API_KEY ? "push" : "hermes");
const YEAR = 365 * 86400;
const LP_PER_STRIKE = 1000;

// target/ is the local build; the app's synced copy is used where target/ isn't shipped (Railway).
const idlPath = [path.join(__dirname, "../target/idl/unsettled.json"), path.join(__dirname, "../app/src/lib/idl/unsettled.json")].find((p) => fs.existsSync(p));
const idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));
const programId = new PublicKey(idl.address);
const pda = (seeds, prog = programId) => PublicKey.findProgramAddressSync(seeds, prog)[0];
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const pct = (bps) => `${(bps / 100).toFixed(2)}%`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rpc(method, params) {
  // Surfpool fetches missing accounts from mainnet; public RPCs rate-limit, so back off on 429.
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const j = await r.json();
    if (!j.error) return j.result;
    if (attempt < 6 && /429|Too Many/i.test(JSON.stringify(j.error))) {
      await new Promise((res) => setTimeout(res, 2_000 * 2 ** attempt));
      continue;
    }
    throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  }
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
  // KEYPAIR is a file path (local); KEYPAIR_JSON is the key itself (a hosted secret, e.g. on Railway).
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.KEYPAIR_JSON || fs.readFileSync(process.env.KEYPAIR, "utf8"))));
  const connection = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(kp), { commitment: "confirmed" });
  const program = new anchor.Program(idl, provider);
  const pm = PmAmmClient.fromProvider(provider, PM_AMM, USDC);
  const cu = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
  // Cluster time from the Clock sysvar (unix_timestamp at byte 32): works on the fork (time travel
  // included) and on devnet, where getBlockTime on the newest slot often isn't available yet.
  const CLOCK = new PublicKey("SysvarC1ock11111111111111111111111111111111");
  const now = async () => Number((await connection.getAccountInfo(CLOCK)).data.readBigInt64LE(32));

  /** Tops `owner`'s USDC up to `micro`: a cheatcode on the fork, a mint from our test mint on devnet. */
  const fund = async (owner, micro) => {
    if (IS_FORK) return rpc("surfnet_setTokenAccount", [owner.toBase58(), USDC.toBase58(), { amount: micro }]);
    const ata = (await getOrCreateAssociatedTokenAccount(connection, kp, USDC, owner)).address;
    const have = Number((await getAccount(connection, ata)).amount);
    // MINT_AUTHORITY: the 1-of-2 multisig (admin + faucet key) that owns the devnet test mint.
    if (have < micro) await mintTo(connection, kp, USDC, ata, process.env.MINT_AUTHORITY ? new PublicKey(process.env.MINT_AUTHORITY) : kp, micro - have, process.env.MINT_AUTHORITY ? [kp] : []);
  };
  const bal = await connection.getBalance(kp.publicKey);
  if (IS_FORK && bal < 20 * LAMPORTS_PER_SOL) {
    await connection.confirmTransaction(await connection.requestAirdrop(kp.publicKey, 100 * LAMPORTS_PER_SOL));
  }
  if (!IS_FORK) console.log(`admin ${kp.publicKey.toBase58()} has ${(bal / LAMPORTS_PER_SOL).toFixed(3)} SOL`);
  await fund(kp.publicKey, 200_000 * 1e6);
  const usdcAta = (await getOrCreateAssociatedTokenAccount(connection, kp, USDC, kp.publicKey)).address;
  // Protocol revenue: pm-AMM pays ladder creator fees to the wallet PDA's USDC account (swept by admin).
  await getOrCreateAssociatedTokenAccount(connection, kp, USDC, wallet, true);

  // The fork's Pyth account is frozen, so there we own its price. On devnet it is the live push feed.
  let pythAcc = await connection.getAccountInfo(PYTH_SOL_USD);
  const expo = pythAcc.data.readInt32LE(89);
  let spotMicro = Number(pythAcc.data.readBigInt64LE(73)) * 10 ** (expo + 6);
  const writePyth = async () => {
    if (!IS_FORK) {
      pythAcc = await connection.getAccountInfo(PYTH_SOL_USD);
      spotMicro = Number(pythAcc.data.readBigInt64LE(73)) * 10 ** (expo + 6);
      return;
    }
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
      // The index ignores ladders inside a day of expiry (MIN_SECS_TO_EXPIRY).
      if (lad.expiryTs.toNumber() - t < 86_400) continue;
      live.push(l);
    }
    for (const l of live.slice(-2)) {
      remaining.push({ pubkey: l, isSigner: false, isWritable: false });
      const lad = await program.account.ladder.fetch(l);
      for (let i = 0; i < lad.strikeCount; i++) if (lad.createdMask & (1 << i)) remaining.push({ pubkey: lad.markets[i], isSigner: false, isWritable: false });
    }
    // Bring each pool's time decay up to date first, so the index prices what the pool holds now.
    const markets = remaining.filter((r) => !ladders.some((l) => l.equals(r.pubkey))).map((r) => r.pubkey);
    for (let i = 0; i < markets.length; i += 2) { // ~500k CU each
      const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units: 1_200_000 }), ...markets.slice(i, i + 2).map((m) => new anchor.web3.TransactionInstruction({
        programId: PM_AMM, keys: [{ pubkey: m, isSigner: false, isWritable: true }], data: ACCRUE,
      })));
      await provider.sendAndConfirm(tx).catch((e) => console.warn("accrue skipped:", e.message.slice(0, 120)));
    }
    await program.methods.updateIndex(Math.min(live.length, 2))
      .accountsPartial({ config, index, priceUpdate: PYTH_SOL_USD })
      .remainingAccounts(remaining).preInstructions([cu]).rpc();
    await program.methods.crankFunding().accountsPartial({ perp, index }).rpc();
    return program.account.fearIndex.fetch(index);
  };

  /** Creates a ladder of "SOL below spot x f at expiry" markets priced at `sigma`, with `lp` USDC each. */
  const makeLadder = async (expiry, sigma, fractions, lp, label) => {
    const t0 = await now();
    const tau = (expiry - t0) / YEAR;
    const strikes = fractions.map((f) => Math.round((spotMicro * f) / 10_000) * 10_000);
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
      const bps = Math.min(9_900, Math.max(100, Math.round(fairPrice(sigma, strikes[i], spotMicro, tau) * 10_000)));
      await program.methods.createLadderMarket(i, new anchor.BN(marketId), bps)
        .accountsPartial({
          admin: kp.publicKey, config, ladder, wallet, market, collateralMint: USDC, yesMint, noMint,
          vault: pda([Buffer.from("vault"), market.toBuffer()], PM_AMM), yesMetadata: meta(yesMint), noMetadata: meta(noMint),
          tokenMetadataProgram: MPL, rent: RENT, tokenProgram: TOKEN, pmAmmProgram: PM_AMM, systemProgram: SystemProgram.programId,
        })
        .preInstructions([cu]).rpc();
      await pm.send.depositLiquidity(market, lp);
    }
    console.log(`ladder #${cfg.ladderCount}: ${label}, ${strikes.length} strikes, opened at ${sigma * 100}% vol, $${lp} LP each`);
    return ladder;
  };

  /** Settles every created, unresolved strike of an expired ladder (see SETTLE). */
  const resolveLadder = async (l) => {
    const lad = await program.account.ladder.fetch(l);
    if (SETTLE === "hermes" && !lad.settled) {
      try {
        const cfg = await program.account.config.fetch(config);
        const t = await settleWithHermes({ connection, kp, program, ladderAccount: l, ladder: lad, feedId: cfg.priceFeedId, config, wallet, pmAmm: PM_AMM });
        console.log(`ladder ${l.toBase58().slice(0, 6)} settled from Hermes at publish time ${t} (expiry ${lad.expiryTs})`);
        return;
      } catch (e) {
        // Fall back to the push feed (accepted up to 60 s after expiry) so a ladder never waits on Hermes.
        console.warn("Hermes settle failed, trying the push feed:", e.message.slice(0, 160));
      }
    }
    // Push feed: the price must be published inside [expiry, expiry + 60 s], or, after the 24 h
    // fallback, within the last 60 s. Stamp it right before each resolve, never earlier in the tick.
    const expiry = lad.expiryTs.toNumber();
    for (let i = 0; i < lad.strikeCount; i++) {
      if (!(lad.createdMask & (1 << i)) || lad.resolvedMask & (1 << i)) continue;
      for (let attempt = 0; ; attempt++) {
        const t = await now();
        if (t < expiry) throw new Error("ladder not expired yet");
        if (t > expiry + 58 && t - expiry < 86_400) throw new Error("missed the 60 s push window; the 24 h fallback will settle it");
        await writePyth();
        try {
          await program.methods.resolveLadderMarket(i)
            .accountsPartial({ config, ladder: l, wallet, market: lad.markets[i], priceUpdate: PYTH_SOL_USD, pmAmmProgram: PM_AMM })
            .rpc();
          break;
        } catch (e) {
          if (attempt >= 2) throw e;
        }
      }
    }
  };

  if (args.has("--roll")) {
    const mins = Math.max(5.5, Number(process.argv[process.argv.indexOf("--roll") + 1]) || 6);
    await writePyth();
    const l = await makeLadder((await now()) + Math.round(mins * 60), 0.8, [0.97, 0.99, 1.01, 1.03], 200, `The Roll, ${mins} min`);
    console.log(`The Roll: ladder ${l.toBase58()} expires in ${mins} min. Open /fear30 and press Resolve after expiry.`);
    return;
  }

  // ------------------------------------------------------------------ seed --
  if (!args.has("--keep-only")) {
    if (!(await connection.getAccountInfo(config))) {
      await program.methods.initializeConfig([...pythAcc.data.subarray(41, 73)])
        .accountsPartial({
          admin: kp.publicKey, config, index, wallet, collateralMint: USDC, program: programId,
          programData: pda([programId.toBuffer()], UPGRADEABLE_LOADER), systemProgram: SystemProgram.programId,
        })
        .rpc();
    }
    // The wallet PDA pays rent for the pm-AMM markets it creates.
    if ((await connection.getBalance(wallet)) < (IS_FORK ? 1 : 0.3) * LAMPORTS_PER_SOL) {
      await provider.sendAndConfirm(new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: wallet, lamports: (IS_FORK ? 1 : 0.3) * LAMPORTS_PER_SOL })));
    }
    // Swaps pay half their fee to the PREDICT DAO's account for the collateral mint; make sure it exists.
    await getOrCreateAssociatedTokenAccount(connection, kp, USDC, PROTOCOL_DAO, true);

    const t0 = await now();
    const seeded = (await program.account.config.fetch(config)).ladderCount > 0;
    for (const [days, sigma] of seeded ? [] : [[14, 0.72], [45, 0.84]]) {
      await makeLadder(t0 + days * 86400, sigma, [0.8, 0.85, 0.9, 0.95], LP_PER_STRIKE, `${days}d`);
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
    if (IS_FORK) await connection.confirmTransaction(await connection.requestAirdrop(flow.publicKey, 10 * LAMPORTS_PER_SOL));
    else await provider.sendAndConfirm(new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: flow.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL })));
    await fund(flow.publicKey, 20_000 * 1e6);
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

  /** Fires TP/SL triggers and liquidates accounts below maintenance margin (index = EMA). */
  const enforce = async (ema) => {
    const p = await program.account.perp.fetch(perp);
    for (let s = 0; s < p.traders.length; s++) {
      const t = p.traders[s];
      const pos = t.position.toNumber();
      if (!pos || s === mm) continue;
      const tp = t.tpBps, sl = t.slBps;
      const hit = pos > 0 ? (tp && ema >= tp) || (sl && ema <= sl) : (tp && ema <= tp) || (sl && ema >= sl);
      if (hit) {
        await program.methods.executeTrigger(s).accountsPartial({ perp, index }).rpc()
          .then(() => console.log(`fired TP/SL trigger for slot ${s}`))
          .catch((e) => console.error(`trigger ${s}:`, e.message));
        continue;
      }
      const equity = t.collateral.toNumber() + t.quote.toNumber() + pos * ema * 100;
      const maint = Math.abs(pos) * ema * 100 * p.mmBps / 10_000;
      if (equity < maint) {
        await program.methods.liquidate(s, mm).accountsPartial({ owner: kp.publicKey, perp, index }).rpc()
          .then(() => console.log(`liquidated slot ${s} (${pos} contracts)`))
          .catch((e) => console.error(`liquidate ${s}:`, e.message));
      }
    }
  };

  // ------------------------------------------------ ladder pools (devnet) --
  // Pools only re-price when someone trades. On the fork the keeper holds SOL near the strikes;
  // on devnet SOL really moves, so the keeper trades each pool back toward its fair price at
  // Volmex SVIV (the options market's SOL implied vol). FEAR30 on devnet therefore tracks SVIV.
  let sviv = 0.7, svivAt = 0;
  const targetVol = async () => {
    if (Date.now() - svivAt > 15 * 60_000) {
      try {
        const to = Math.floor(Date.now() / 1000);
        const j = await (await fetch(`https://rest-v1.volmex.finance/public/iv/history?symbol=SVIV&resolution=60&from=${to - 86_400}&to=${to}`)).json();
        const c = (j.c || []).filter(Number.isFinite);
        if (c.length) sviv = c.at(-1) / 100;
      } catch {}
      svivAt = Date.now();
    }
    return sviv;
  };
  const poolPrice = async (market, t) => {
    const d = (await connection.getAccountInfo(market)).data;
    const u128 = (o) => Number(d.readBigUInt64LE(o)) + Number(d.readBigUInt64LE(o + 8)) * 2 ** 64;
    const rem = Number(d.readBigInt64LE(184)) - Math.max(t, Number(d.readBigInt64LE(240)));
    if (rem <= 0 || d[312]) return null;
    return cdf((u128(224) - u128(208)) / (u128(192) * Math.sqrt(Number(d.readBigInt64LE(184)) - Number(d.readBigInt64LE(240)))));
  };
  const rebalance = async () => {
    const sigma = await targetVol();
    const t = await now();
    for (const l of ladders) {
      const lad = await program.account.ladder.fetch(l);
      const tau = (lad.expiryTs.toNumber() - t) / YEAR;
      if (tau <= 86_400 / YEAR) continue;
      for (let i = 0; i < lad.strikeCount; i++) {
        if (!(lad.createdMask & (1 << i)) || lad.resolvedMask & (1 << i)) continue;
        const market = lad.markets[i];
        const target = fairPrice(sigma, Number(lad.strikes[i]), spotMicro, tau);
        // Secant steps: try $20, see how far the price moved, then size the next trade to the gap.
        let size = 20, moves = 0;
        for (let step = 0; step < 4; step++) {
          const p = await poolPrice(market, t);
          if (p === null || Math.abs(p - target) < 0.004) break;
          const dir = p < target ? "usdcToYes" : "usdcToNo";
          await pm.send.swap(market, dir, Math.round(size * 1e6), 0).catch((e) => console.warn("rebalance swap:", e.message.slice(0, 100)));
          const p2 = await poolPrice(market, t);
          if (p2 === null) break;
          const moved = Math.abs(p2 - p);
          size = Math.min(300, Math.max(5, moved > 1e-5 ? (size * Math.abs(target - p2)) / moved : size * 2));
          moves++;
        }
        if (moves) console.log(`  pool ${market.toBase58().slice(0, 6)} K=$${(Number(lad.strikes[i]) / 1e6).toFixed(2)} → ${(target * 100).toFixed(1)}% (SVIV ${(sigma * 100).toFixed(1)}%)`);
      }
    }
    await fund(kp.publicKey, 200_000 * 1e6);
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
  const newest = await program.account.ladder.fetch(ladders[0]); // seed ladders are struck at 0.8 × spot
  const homeSpot = Number(newest.strikes[0]) / 0.8;
  console.log(IS_FORK ? `keeper running every ${TICK}s around SOL $${(homeSpot / 1e6).toFixed(2)} (Ctrl-C to stop)` : `keeper running every ${TICK}s on live Pyth (Ctrl-C to stop)`);
  for (let tick = 0; ; tick++) {
    try {
      if (IS_FORK) {
        // Gentle mean-reverting walk with occasional jolts so FEAR30 has something to read.
        const jolt = Math.random() < 0.06 ? (Math.random() - 0.5) * 0.03 : 0;
        const pull = 0.12 * Math.log(homeSpot / spotMicro);
        spotMicro *= Math.exp((Math.random() - 0.5) * 0.004 + jolt + pull);
      }
      await loadLadders();
      if (!IS_FORK && tick % Number(process.env.REBALANCE_EVERY || 6) === 0) {
        await writePyth();
        await rebalance().catch((e) => console.error("rebalance:", e.message));
      }
      const idx = await crank();
      await quote(idx.fear30EmaBps);
      await enforce(idx.fear30EmaBps);
      // Risk changes are timelocked; applying them is permissionless, so the keeper does it once due.
      const pr = (await program.account.perp.fetch(perp)).pendingRisk;
      if (pr.active === 1 && (await now()) >= pr.effectiveTs.toNumber()) {
        await program.methods.applyRiskParams().accountsPartial({ perp }).rpc()
          .then(() => console.log("applied queued risk params")).catch((e) => console.error("apply risk:", e.message));
      }
      for (const l of ladders) {
        const lad = await program.account.ladder.fetch(l);
        const t = await now();
        const open = lad.createdMask & ~lad.resolvedMask;
        const since = t - lad.expiryTs.toNumber();
        // Push feed: the program accepts its price up to 60 s after expiry; leave the first 15 s to
        // anyone pressing Resolve in the app. Hermes: the exact expiry price can be posted any time.
        // After FALLBACK_AFTER_SECS (24 h) a fresh push price (last 60 s) is accepted, so a missed ladder still settles.
        const due = (SETTLE === "hermes" ? since >= 5 : since >= 15 && since <= 55) || since >= 86_400;
        if (open && due) {
          await resolveLadder(l).then(() => console.log(`settled ladder ${l.toBase58().slice(0, 6)} from Pyth`)).catch((e) => console.error("resolve:", e.message));
        }
      }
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
