// End-to-end run on a Surfpool mainnet fork (./surfnet.sh must be running).
// Uses the REAL mainnet pm-AMM program, REAL USDC mint and the REAL Pyth
// SOL/USD price account. Only the clock and that price account are moved by
// cheatcodes, because Pyth does not update inside a fork.
//
//   KEYPAIR=/path/to/localnet-only.json node e2e-surfnet.cjs
const fs = require("fs");
const path = require("path");
const anchor = require("@anchor-lang/core");
const { Connection, Keypair, PublicKey, SystemProgram, ComputeBudgetProgram, LAMPORTS_PER_SOL, Transaction } = require("@solana/web3.js");

const RPC = process.env.RPC || "http://127.0.0.1:8899";
const PM_AMM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const MPL = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const TOKEN = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const RENT = new PublicKey("SysvarRent111111111111111111111111111111111");
const PYTH_SOL_USD = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");

const idl = JSON.parse(fs.readFileSync(path.join(__dirname, "../target/idl/unsettled.json"), "utf8"));
const programId = new PublicKey(idl.address);
const pda = (seeds, prog = programId) => PublicKey.findProgramAddressSync(seeds, prog)[0];
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const usd = (micro) => `$${(Number(micro) / 1e6).toFixed(2)}`;

async function rpc(method, params) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

// PriceUpdateV2: [40]=verification(1=Full), feed@41, price@73, conf@81, expo@89, publish_time@93
function readPyth(data) {
  return { feed: data.subarray(41, 73), price: data.readBigInt64LE(73), expo: data.readInt32LE(89), publishTime: Number(data.readBigInt64LE(93)) };
}

function marketName(data) {
  // Market.name is a 64-byte zero-padded field at offset 315.
  const raw = data.subarray(315, 379);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? 64 : end).toString("utf8");
}

async function main() {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.KEYPAIR, "utf8"))));
  const connection = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(kp), { commitment: "confirmed" });
  const program = new anchor.Program(idl, provider);
  const cu = ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });

  if ((await connection.getBalance(kp.publicKey)) < 5 * LAMPORTS_PER_SOL) {
    await connection.confirmTransaction(await connection.requestAirdrop(kp.publicKey, 20 * LAMPORTS_PER_SOL));
  }

  // 1. Live mainnet SOL/USD from the forked Pyth account.
  const pythAcc = await connection.getAccountInfo(PYTH_SOL_USD);
  const live = readPyth(pythAcc.data);
  const spotMicro = Number(live.price) * 10 ** (live.expo + 6);
  console.log(`live SOL/USD (forked Pyth): ${usd(spotMicro)}`);

  // 2. Config (idempotent across reruns on the same surfnet).
  const config = pda([Buffer.from("config")]);
  const wallet = pda([Buffer.from("wallet")]);
  if (!(await connection.getAccountInfo(config))) {
    await program.methods.initializeConfig([...live.feed])
      .accountsPartial({ admin: kp.publicKey, config, wallet, collateralMint: USDC, program: programId,
        programData: PublicKey.findProgramAddressSync([programId.toBuffer()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0],
        systemProgram: SystemProgram.programId })
      .rpc();
    console.log("config initialised; market authority PDA:", wallet.toBase58());
  }
  await provider.sendAndConfirm(new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: wallet, lamports: 0.5 * LAMPORTS_PER_SOL })));

  // 3. Ladder around spot: 80/90/100/110% strikes, expiring in 10 minutes.
  const slot = await connection.getSlot();
  const now = await connection.getBlockTime(slot);
  const expiry = now + 600;
  const strikes = [0.8, 0.9, 1.0, 1.1].map((f) => new anchor.BN(Math.round((spotMicro * f) / 10_000) * 10_000));
  const cfg = await program.account.config.fetch(config);
  const ladder = pda([Buffer.from("ladder"), u32(cfg.ladderCount)]);
  await program.methods.createLadder(new anchor.BN(expiry), strikes)
    .accountsPartial({ admin: kp.publicKey, config, ladder, systemProgram: SystemProgram.programId })
    .rpc();
  console.log(`ladder #${cfg.ladderCount} expiring ${new Date(expiry * 1000).toISOString()}`);

  // 4. One pm-AMM market per strike, created by CPI with the PDA as authority.
  const before = await connection.getBalance(wallet);
  for (let i = 0; i < strikes.length; i++) {
    const marketId = Math.floor(Math.random() * 2 ** 48);
    const market = pda([Buffer.from("market"), u64(marketId)], PM_AMM);
    const yesMint = pda([Buffer.from("yes_mint"), market.toBuffer()], PM_AMM);
    const noMint = pda([Buffer.from("no_mint"), market.toBuffer()], PM_AMM);
    const meta = (m) => pda([Buffer.from("metadata"), MPL.toBuffer(), m.toBuffer()], MPL);
    await program.methods.createLadderMarket(i, new anchor.BN(marketId), 2000)
      .accountsPartial({
        admin: kp.publicKey, config, ladder, wallet, market, collateralMint: USDC, yesMint, noMint,
        vault: pda([Buffer.from("vault"), market.toBuffer()], PM_AMM),
        yesMetadata: meta(yesMint), noMetadata: meta(noMint), tokenMetadataProgram: MPL, rent: RENT,
        tokenProgram: TOKEN, pmAmmProgram: PM_AMM, systemProgram: SystemProgram.programId,
      })
      .preInstructions([cu])
      .rpc();
    console.log(`  market ${i}: "${marketName((await connection.getAccountInfo(market)).data)}"  ${market.toBase58()}`);
  }
  const perMarket = (before - (await connection.getBalance(wallet))) / strikes.length / LAMPORTS_PER_SOL;
  console.log(`rent paid by PDA per market: ${perMarket.toFixed(5)} SOL`);

  // 5. Jump past expiry and publish a settlement price on the real Pyth account.
  const settleMicro = Math.round(spotMicro * 0.95);
  await rpc("surfnet_timeTravel", [{ absoluteTimestamp: (expiry + 60) * 1000 }]);
  const d = Buffer.from(pythAcc.data);
  d.writeBigInt64LE(BigInt(Math.round(settleMicro * 10 ** (-live.expo - 6))), 73);
  d.writeBigUInt64LE(1000n, 81);
  d.writeBigInt64LE(BigInt(expiry + 20), 93);
  await rpc("surfnet_setAccount", [PYTH_SOL_USD.toBase58(), { data: d.toString("hex"), lamports: pythAcc.lamports, owner: pythAcc.owner.toBase58(), executable: false }]);
  console.log(`time-travelled to expiry+60s; Pyth now says ${usd(settleMicro)} (published expiry+20s)`);

  // 6. Resolve permissionlessly with a brand-new keeper key.
  const keeper = Keypair.generate();
  await connection.confirmTransaction(await connection.requestAirdrop(keeper.publicKey, LAMPORTS_PER_SOL));
  const keeperProgram = new anchor.Program(idl, new anchor.AnchorProvider(connection, new anchor.Wallet(keeper), { commitment: "confirmed" }));
  const l = await program.account.ladder.fetch(ladder);
  for (let i = 0; i < l.strikeCount; i++) {
    await keeperProgram.methods.resolveLadderMarket(i)
      .accountsPartial({ config, ladder, wallet, market: l.markets[i], priceUpdate: PYTH_SOL_USD, pmAmmProgram: PM_AMM })
      .rpc();
    const m = (await connection.getAccountInfo(l.markets[i])).data;
    console.log(`  strike ${usd(l.strikes[i])}: resolved=${m[312] === 1} winner=${m[313] === 1 ? "YES (below)" : "NO (not below)"}`);
  }
  const after = await program.account.ladder.fetch(ladder);
  console.log(`ladder settled at ${usd(after.settlePrice)}; resolved mask ${after.resolvedMask.toString(2)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
