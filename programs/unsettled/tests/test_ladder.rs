//! End-to-end ladder tests against the real mainnet pm-AMM and Metaplex
//! programs (dumped into tests/fixtures), with clock warps for expiry.
use {
    anchor_lang::{
        prelude::{Clock, Pubkey},
        solana_program::{
            instruction::{AccountMeta, Instruction},
            system_program,
        },
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    litesvm::LiteSVM,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
    unsettled::{constants::*, pm_amm, pyth::PRICE_UPDATE_V2_DISCRIMINATOR, state::Ladder},
};

const TOKEN_PROGRAM: Pubkey = anchor_lang::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const RENT_SYSVAR: Pubkey = anchor_lang::pubkey!("SysvarRent111111111111111111111111111111111");
const COMPUTE_BUDGET: Pubkey = anchor_lang::pubkey!("ComputeBudget111111111111111111111111111111");
const SOL_USD_FEED: [u8; 32] = [
    0xef, 0x0d, 0x8b, 0x6f, 0xda, 0x2c, 0xeb, 0xa4, 0x1d, 0xa1, 0x5d, 0x40, 0x95, 0xd1, 0xda, 0x39, 0x2a, 0x0d,
    0x2f, 0x8e, 0xd0, 0xc6, 0xc7, 0xbc, 0x0f, 0x4c, 0xfa, 0xc8, 0xc2, 0x80, 0xb5, 0x6d,
];
const USD: u64 = 1_000_000;
const NOW: i64 = 1_796_140_800; // 2026-12-01 00:00 UTC
const DAY: i64 = 86_400;

// Offsets into pm-AMM's Market account (Borsh layout from the IDL).
const MARKET_AUTHORITY: usize = 8;
const MARKET_END_TS: usize = 184;
const MARKET_RESOLVED: usize = 312;
const MARKET_WINNING_SIDE: usize = 313; // pm-AMM stores 1 = YES, 2 = NO
const YES: u8 = 1;
const NO: u8 = 2;

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    mint: Pubkey,
    config: Pubkey,
    wallet: Pubkey,
}

fn pda(seeds: &[&[u8]], program: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(seeds, program).0
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut c: Clock = svm.get_sysvar();
    c.unix_timestamp = ts;
    c.slot += 10;
    svm.set_sysvar(&c);
    svm.expire_blockhash();
}

fn send(svm: &mut LiteSVM, ixs: &[Instruction], payer: &Keypair, signers: &[&Keypair]) -> Result<(), String> {
    let mut all = vec![Instruction {
        program_id: COMPUTE_BUDGET,
        accounts: vec![],
        data: [vec![2u8], 1_400_000u32.to_le_bytes().to_vec()].concat(),
    }];
    all.extend_from_slice(ixs);
    let msg = Message::new_with_blockhash(&all, Some(&payer.pubkey()), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
    let res = svm.send_transaction(tx).map(|_| ()).map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")));
    svm.expire_blockhash();
    res
}

fn expect_err<T: std::fmt::Debug>(res: Result<T, String>, needle: &str) {
    let e = res.expect_err(&format!("expected failure containing {needle}"));
    assert!(e.contains(needle), "expected `{needle}` in:\n{e}");
}

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    let fixtures = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/fixtures");
    svm.add_program(unsettled::id(), include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/unsettled.so")))
        .unwrap();
    svm.add_program_from_file(PM_AMM_ID, format!("{fixtures}/pm_amm.so")).unwrap();
    svm.add_program_from_file(MPL_TOKEN_METADATA_ID, format!("{fixtures}/mpl_token_metadata.so")).unwrap();
    set_time(&mut svm, NOW);

    let admin = Keypair::new();
    svm.airdrop(&admin.pubkey(), 10_000_000_000).unwrap();

    // A 6-decimal USDC stand-in.
    let mint = Pubkey::new_unique();
    let mut data = vec![0u8; 82];
    data[0..4].copy_from_slice(&1u32.to_le_bytes());
    data[4..36].copy_from_slice(admin.pubkey().as_ref());
    data[44] = 6;
    data[45] = 1;
    svm.set_account(
        mint,
        solana_account::Account { lamports: 1_461_600, data, owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 },
    )
    .unwrap();

    let config = pda(&[CONFIG_SEED], &unsettled::id());
    let wallet = pda(&[WALLET_SEED], &unsettled::id());
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::InitializeConfig { price_feed_id: SOL_USD_FEED }.data(),
        unsettled::accounts::InitializeConfig {
            admin: admin.pubkey(),
            config,
            wallet,
            collateral_mint: mint,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, &[ix], &admin, &[&admin]).unwrap();
    // The wallet PDA pays rent for the markets it creates.
    svm.airdrop(&wallet, 2_000_000_000).unwrap();
    Env { svm, admin, mint, config, wallet }
}

fn create_ladder(env: &mut Env, id: u32, expiry_ts: i64, strikes: Vec<u64>) -> Result<Pubkey, String> {
    let ladder = pda(&[LADDER_SEED, &id.to_le_bytes()], &unsettled::id());
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::CreateLadder { expiry_ts, strikes }.data(),
        unsettled::accounts::CreateLadder {
            admin: env.admin.pubkey(),
            config: env.config,
            ladder,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    let admin = env.admin.insecure_clone();
    send(&mut env.svm, &[ix], &admin, &[&admin]).map(|_| ladder)
}

fn create_market_ix(env: &Env, signer: Pubkey, ladder: Pubkey, index: u8, market_id: u64) -> Instruction {
    let market = pm_amm::market_pda(market_id);
    let yes_mint = pda(&[b"yes_mint", market.as_ref()], &PM_AMM_ID);
    let no_mint = pda(&[b"no_mint", market.as_ref()], &PM_AMM_ID);
    let meta = |m: &Pubkey| pda(&[b"metadata", MPL_TOKEN_METADATA_ID.as_ref(), m.as_ref()], &MPL_TOKEN_METADATA_ID);
    Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::CreateLadderMarket { strike_index: index, market_id, initial_price_bps: 2_000 }.data(),
        unsettled::accounts::CreateLadderMarket {
            admin: signer,
            config: env.config,
            ladder,
            wallet: env.wallet,
            market,
            collateral_mint: env.mint,
            yes_mint,
            no_mint,
            vault: pda(&[b"vault", market.as_ref()], &PM_AMM_ID),
            yes_metadata: meta(&yes_mint),
            no_metadata: meta(&no_mint),
            token_metadata_program: MPL_TOKEN_METADATA_ID,
            rent: RENT_SYSVAR,
            token_program: TOKEN_PROGRAM,
            pm_amm_program: PM_AMM_ID,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    )
}

/// Writes a PriceUpdateV2 account with the given values.
fn set_price(svm: &mut LiteSVM, owner: Pubkey, feed: [u8; 32], verified: bool, price_usd_e8: i64, conf: u64, publish_time: i64) -> Pubkey {
    let key = Pubkey::new_unique();
    let mut d = PRICE_UPDATE_V2_DISCRIMINATOR.to_vec();
    d.extend_from_slice(&[7u8; 32]); // write authority
    if verified { d.push(1) } else { d.extend_from_slice(&[0, 5]) }
    d.extend_from_slice(&feed);
    d.extend_from_slice(&price_usd_e8.to_le_bytes());
    d.extend_from_slice(&conf.to_le_bytes());
    d.extend_from_slice(&(-8i32).to_le_bytes());
    d.extend_from_slice(&publish_time.to_le_bytes());
    d.extend_from_slice(&(publish_time - 1).to_le_bytes());
    d.extend_from_slice(&price_usd_e8.to_le_bytes());
    d.extend_from_slice(&conf.to_le_bytes());
    d.extend_from_slice(&0u64.to_le_bytes());
    svm.set_account(key, solana_account::Account { lamports: 2_000_000, data: d, owner, executable: false, rent_epoch: 0 })
        .unwrap();
    key
}

fn resolve(env: &mut Env, ladder: Pubkey, index: u8, price_update: Pubkey) -> Result<(), String> {
    let l = read_ladder(env, ladder);
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::ResolveLadderMarket { strike_index: index }.data(),
        unsettled::accounts::ResolveLadderMarket {
            config: env.config,
            ladder,
            wallet: env.wallet,
            market: l.markets[index as usize],
            price_update,
            pm_amm_program: PM_AMM_ID,
        }
        .to_account_metas(None),
    );
    // Anyone can resolve: use a fresh, unprivileged payer.
    let keeper = Keypair::new();
    env.svm.airdrop(&keeper.pubkey(), 100_000_000).unwrap();
    send(&mut env.svm, &[ix], &keeper, &[&keeper])
}

fn read_ladder(env: &Env, ladder: Pubkey) -> Ladder {
    let acc = env.svm.get_account(&ladder).unwrap();
    Ladder::try_deserialize(&mut acc.data.as_slice()).unwrap()
}

fn market_data(env: &Env, market: Pubkey) -> Vec<u8> {
    env.svm.get_account(&market).unwrap().data
}

fn build_ladder(env: &mut Env, id: u32, expiry: i64, strikes_usd: &[u64]) -> Pubkey {
    let ladder = create_ladder(env, id, expiry, strikes_usd.iter().map(|k| k * USD).collect()).unwrap();
    for i in 0..strikes_usd.len() as u8 {
        let ix = create_market_ix(env, env.admin.pubkey(), ladder, i, 9_000_000 + id as u64 * 100 + i as u64);
        let admin = env.admin.insecure_clone();
        send(&mut env.svm, &[ix], &admin, &[&admin]).unwrap();
    }
    ladder
}

#[test]
fn creates_ladder_markets_owned_by_program_wallet() {
    let mut env = setup();
    let expiry = NOW + 30 * DAY;
    let ladder = build_ladder(&mut env, 0, expiry, &[55, 60, 65]);
    let l = read_ladder(&env, ladder);
    assert_eq!(l.created_mask, 0b111);
    for i in 0..3 {
        let acc = env.svm.get_account(&l.markets[i]).unwrap();
        assert_eq!(acc.owner, PM_AMM_ID);
        let d = &acc.data;
        assert_eq!(&d[MARKET_AUTHORITY..MARKET_AUTHORITY + 32], env.wallet.as_ref(), "market authority is our PDA");
        assert_eq!(i64::from_le_bytes(d[MARKET_END_TS..MARKET_END_TS + 8].try_into().unwrap()), expiry);
        assert_eq!(d[MARKET_RESOLVED], 0);
    }
    // The wallet stays a plain system account (no data) after paying rent.
    let w = env.svm.get_account(&env.wallet).unwrap();
    assert_eq!(w.owner, system_program::ID);
    assert!(w.data.is_empty());
}

#[test]
fn rejects_bad_ladders_and_non_admin() {
    let mut env = setup();
    expect_err(create_ladder(&mut env, 0, NOW + 60, vec![60 * USD]), "InvalidExpiry");
    expect_err(create_ladder(&mut env, 0, NOW + DAY, vec![70 * USD, 60 * USD]), "InvalidStrikes");
    expect_err(create_ladder(&mut env, 0, NOW + DAY, vec![]), "InvalidStrikes");
    expect_err(create_ladder(&mut env, 0, NOW + DAY, (1..=9).map(|k| k * USD).collect()), "InvalidStrikes");

    let ladder = create_ladder(&mut env, 0, NOW + DAY, vec![60 * USD]).unwrap();
    let mallory = Keypair::new();
    env.svm.airdrop(&mallory.pubkey(), 1_000_000_000).unwrap();
    let ix = create_market_ix(&env, mallory.pubkey(), ladder, 0, 77);
    expect_err(send(&mut env.svm, &[ix], &mallory, &[&mallory]), "Unauthorized");

    let ix = create_market_ix(&env, env.admin.pubkey(), ladder, 1, 77);
    let admin = env.admin.insecure_clone();
    expect_err(send(&mut env.svm, &[ix], &admin, &[&admin]), "InvalidStrikeIndex");
}

#[test]
fn resolves_every_strike_on_one_pyth_price() {
    let mut env = setup();
    let expiry = NOW + 30 * DAY;
    let ladder = build_ladder(&mut env, 0, expiry, &[55, 60, 65]);
    let good = set_price(&mut env.svm, PYTH_RECEIVER_ID, SOL_USD_FEED, true, 61_25_000_000, 3_000_000, expiry + 30);

    expect_err(resolve(&mut env, ladder, 0, good), "NotExpired");

    set_time(&mut env.svm, expiry + 60);
    resolve(&mut env, ladder, 0, good).unwrap();

    // Later strikes reuse the stored price, whatever account is passed.
    let other = set_price(&mut env.svm, PYTH_RECEIVER_ID, SOL_USD_FEED, true, 10_00_000_000, 1, expiry + 31);
    resolve(&mut env, ladder, 1, other).unwrap();
    resolve(&mut env, ladder, 2, good).unwrap();

    let l = read_ladder(&env, ladder);
    assert!(l.settled);
    assert_eq!(l.settle_price, 61_250_000);
    assert_eq!(l.settle_publish_time, expiry + 30);
    assert_eq!(l.resolved_mask, 0b111);
    // $61.25 is below $65 → YES; not below $55 or $60 → NO.
    let expected = [NO, NO, YES];
    for i in 0..3 {
        let d = market_data(&env, l.markets[i]);
        assert_eq!(d[MARKET_RESOLVED], 1, "strike {i} resolved");
        assert_eq!(d[MARKET_WINNING_SIDE], expected[i], "strike {i} side");
    }
    expect_err(resolve(&mut env, ladder, 1, good), "AlreadyResolved");
}

#[test]
fn rejects_bad_price_updates() {
    let mut env = setup();
    let expiry = NOW + DAY;
    let ladder = build_ladder(&mut env, 0, expiry, &[60]);
    set_time(&mut env.svm, expiry + 200);

    let r = PYTH_RECEIVER_ID;
    let f = SOL_USD_FEED;
    let cases = [
        (set_price(&mut env.svm, Pubkey::new_unique(), f, true, 60_00_000_000, 1, expiry + 5), "InvalidPriceAccount"),
        (set_price(&mut env.svm, r, [9; 32], true, 60_00_000_000, 1, expiry + 5), "WrongPriceFeed"),
        (set_price(&mut env.svm, r, f, false, 60_00_000_000, 1, expiry + 5), "PriceNotFullyVerified"),
        (set_price(&mut env.svm, r, f, true, 60_00_000_000, 1, expiry - 1), "PriceOutsideWindow"),
        (set_price(&mut env.svm, r, f, true, 60_00_000_000, 1, expiry + 121), "PriceOutsideWindow"),
        (set_price(&mut env.svm, r, f, true, 60_00_000_000, 2_00_000_000, expiry + 5), "PriceTooUncertain"),
        (set_price(&mut env.svm, r, f, true, 0, 0, expiry + 5), "InvalidPrice"),
    ];
    for (acc, err) in cases {
        expect_err(resolve(&mut env, ladder, 0, acc), err);
    }
    assert!(!read_ladder(&env, ladder).settled);
}

#[test]
fn fallback_accepts_late_price_after_an_hour() {
    let mut env = setup();
    let expiry = NOW + DAY;
    let ladder = build_ladder(&mut env, 0, expiry, &[60]);
    let late = set_price(&mut env.svm, PYTH_RECEIVER_ID, SOL_USD_FEED, true, 59_00_000_000, 1, expiry + 1_800);

    set_time(&mut env.svm, expiry + 1_900);
    expect_err(resolve(&mut env, ladder, 0, late), "PriceOutsideWindow");

    set_time(&mut env.svm, expiry + FALLBACK_AFTER_SECS);
    resolve(&mut env, ladder, 0, late).unwrap();
    let l = read_ladder(&env, ladder);
    assert_eq!(l.settle_price, 59_000_000);
    assert_eq!(market_data(&env, l.markets[0])[MARKET_WINNING_SIDE], YES, "$59 < $60 → YES");
}

#[test]
fn pm_amm_rejects_direct_resolution_by_anyone_else() {
    // The point of the PDA authority: nobody, including our admin, can call
    // pm-AMM resolve_market directly on a ladder market.
    let mut env = setup();
    let expiry = NOW + DAY;
    let ladder = build_ladder(&mut env, 0, expiry, &[60]);
    set_time(&mut env.svm, expiry + 10);
    let market = read_ladder(&env, ladder).markets[0];
    let ix = Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![AccountMeta::new_readonly(env.admin.pubkey(), true), AccountMeta::new(market, false)],
        data: [vec![155, 23, 80, 173, 46, 74, 23, 239], vec![0]].concat(),
    };
    let admin = env.admin.insecure_clone();
    assert!(send(&mut env.svm, &[ix], &admin, &[&admin]).is_err());
    assert_eq!(market_data(&env, market)[MARKET_RESOLVED], 0);
}
