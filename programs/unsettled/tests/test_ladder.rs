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
    send_cu(svm, ixs, payer, signers).map(|_| ())
}

fn send_cu(svm: &mut LiteSVM, ixs: &[Instruction], payer: &Keypair, signers: &[&Keypair]) -> Result<u64, String> {
    let mut all = vec![Instruction {
        program_id: COMPUTE_BUDGET,
        accounts: vec![],
        data: [vec![2u8], 1_400_000u32.to_le_bytes().to_vec()].concat(),
    }];
    all.extend_from_slice(ixs);
    let msg = Message::new_with_blockhash(&all, Some(&payer.pubkey()), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
    let res = svm.send_transaction(tx).map(|m| m.compute_units_consumed).map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")));
    svm.expire_blockhash();
    res
}

fn expect_err<T: std::fmt::Debug>(res: Result<T, String>, needle: &str) {
    let e = res.expect_err(&format!("expected failure containing {needle}"));
    assert!(e.contains(needle), "expected `{needle}` in:\n{e}");
}

/// LiteSVM deploys with the upgradeable loader; make `authority` the upgrade authority
/// (only it may call initialize_config) and return the ProgramData address.
fn set_upgrade_authority(svm: &mut LiteSVM, authority: Pubkey) -> Pubkey {
    let loader = anchor_lang::pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
    let pd = Pubkey::find_program_address(&[unsettled::id().as_ref()], &loader).0;
    let mut acc = svm.get_account(&pd).expect("program data");
    acc.data[12] = 1;
    acc.data[13..45].copy_from_slice(authority.as_ref());
    svm.set_account(pd, acc).unwrap();
    pd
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
    let program_data = set_upgrade_authority(&mut svm, admin.pubkey());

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
            index: pda(&[INDEX_SEED], &unsettled::id()),
            wallet,
            collateral_mint: mint,
            program: unsettled::id(),
            program_data: Some(program_data),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    // Only the upgrade authority can create the config: nobody can front-run the deploy.
    let mallory = Keypair::new();
    svm.airdrop(&mallory.pubkey(), 1_000_000_000).unwrap();
    let mut stolen = ix.clone();
    stolen.accounts[0].pubkey = mallory.pubkey();
    expect_err(send(&mut svm, &[stolen.clone()], &mallory, &[&mallory]), "NotUpgradeAuthority");
    stolen.accounts.iter_mut().find(|m| m.pubkey == program_data).unwrap().pubkey = unsettled::id(); // omit ProgramData
    expect_err(send(&mut svm, &[stolen], &mallory, &[&mallory]), "NotUpgradeAuthority");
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
    create_market_ix_priced(env, signer, ladder, index, market_id, 2_000)
}

fn create_market_ix_priced(env: &Env, signer: Pubkey, ladder: Pubkey, index: u8, market_id: u64, price_bps: u16) -> Instruction {
    let market = pm_amm::market_pda(market_id);
    let yes_mint = pda(&[b"yes_mint", market.as_ref()], &PM_AMM_ID);
    let no_mint = pda(&[b"no_mint", market.as_ref()], &PM_AMM_ID);
    let meta = |m: &Pubkey| pda(&[b"metadata", MPL_TOKEN_METADATA_ID.as_ref(), m.as_ref()], &MPL_TOKEN_METADATA_ID);
    Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::CreateLadderMarket { strike_index: index, market_id, initial_price_bps: price_bps }.data(),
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
    set_price_at(svm, Pubkey::new_unique(), owner, feed, verified, price_usd_e8, conf, publish_time)
}

/// The sponsored push feed account for SOL/USD (shard 0).
fn push_feed() -> Pubkey {
    Pubkey::find_program_address(&[&0u16.to_le_bytes(), &SOL_USD_FEED], &PYTH_PUSH_ORACLE_ID).0
}

#[allow(clippy::too_many_arguments)]
fn set_price_at(svm: &mut LiteSVM, key: Pubkey, owner: Pubkey, feed: [u8; 32], verified: bool, price_usd_e8: i64, conf: u64, publish_time: i64) -> Pubkey {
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
    let good = set_price(&mut env.svm, PYTH_RECEIVER_ID, SOL_USD_FEED, true, 61_25_000_000, 3_000_000, expiry + 1);

    expect_err(resolve(&mut env, ladder, 0, good), "NotExpired");

    // A Hermes price for the expiry second can be posted and used long after expiry.
    set_time(&mut env.svm, expiry + 3_600);
    resolve(&mut env, ladder, 0, good).unwrap();

    // Later strikes reuse the stored price, whatever account is passed.
    let other = set_price(&mut env.svm, PYTH_RECEIVER_ID, SOL_USD_FEED, true, 10_00_000_000, 1, expiry + 2);
    resolve(&mut env, ladder, 1, other).unwrap();
    resolve(&mut env, ladder, 2, good).unwrap();

    let l = read_ladder(&env, ladder);
    assert!(l.settled);
    assert_eq!(l.settle_price, 61_250_000);
    assert_eq!(l.settle_publish_time, expiry + 1);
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
        // A posted (Hermes) price must be from the first 2 s, so a resolver can't pick among prices.
        (set_price(&mut env.svm, r, f, true, 60_00_000_000, 1, expiry + 3), "PriceOutsideWindow"),
        // The push feed account gets 60 s, not more.
        (set_price_at(&mut env.svm, push_feed(), r, f, true, 60_00_000_000, 1, expiry + 61), "PriceOutsideWindow"),
        (set_price(&mut env.svm, r, f, true, 60_00_000_000, 2_00_000_000, expiry + 1), "PriceTooUncertain"),
        (set_price(&mut env.svm, r, f, true, 0, 0, expiry + 1), "InvalidPrice"),
    ];
    for (acc, err) in cases {
        expect_err(resolve(&mut env, ladder, 0, acc), err);
    }
    assert!(!read_ladder(&env, ladder).settled);
}

#[test]
fn push_feed_settles_within_a_minute() {
    let mut env = setup();
    let expiry = NOW + DAY;
    let ladder = build_ladder(&mut env, 0, expiry, &[60]);
    set_time(&mut env.svm, expiry + 45);
    let push = set_price_at(&mut env.svm, push_feed(), PYTH_RECEIVER_ID, SOL_USD_FEED, true, 61_00_000_000, 1, expiry + 40);
    resolve(&mut env, ladder, 0, push).unwrap();
    let l = read_ladder(&env, ladder);
    assert_eq!((l.settle_price, l.settle_publish_time), (61_000_000, expiry + 40));
    assert_eq!(market_data(&env, l.markets[0])[MARKET_WINNING_SIDE], NO, "$61 ≥ $60 → NO");
}

#[test]
fn fallback_after_a_day_takes_only_a_fresh_push_price() {
    let mut env = setup();
    let expiry = NOW + DAY;
    let ladder = build_ladder(&mut env, 0, expiry, &[60]);
    let at = expiry + FALLBACK_AFTER_SECS;

    // A posted (Hermes) update from long after expiry is never accepted: a late settler
    // must not be able to pick any price from the past day.
    let posted_late = set_price(&mut env.svm, PYTH_RECEIVER_ID, SOL_USD_FEED, true, 59_00_000_000, 1, expiry + 1_800);
    set_time(&mut env.svm, at);
    expect_err(resolve(&mut env, ladder, 0, posted_late), "PriceOutsideWindow");

    // Before the fallback the push feed's late price is rejected, and after it an old one still is.
    let stale_push = set_price_at(&mut env.svm, push_feed(), PYTH_RECEIVER_ID, SOL_USD_FEED, true, 59_00_000_000, 1, at - 120);
    set_time(&mut env.svm, at - 1);
    expect_err(resolve(&mut env, ladder, 0, stale_push), "PriceOutsideWindow");
    set_time(&mut env.svm, at);
    expect_err(resolve(&mut env, ladder, 0, stale_push), "PriceOutsideWindow");

    // The push feed's current price settles it.
    let fresh = set_price_at(&mut env.svm, push_feed(), PYTH_RECEIVER_ID, SOL_USD_FEED, true, 59_00_000_000, 1, at - 10);
    resolve(&mut env, ladder, 0, fresh).unwrap();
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

/// Writes an initialized SPL token account holding `amount`.
fn set_token_account(svm: &mut LiteSVM, key: Pubkey, mint: Pubkey, owner: Pubkey, amount: u64) {
    let mut d = vec![0u8; 165];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1; // AccountState::Initialized
    svm.set_account(key, solana_account::Account { lamports: 2_039_280, data: d, owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 })
        .unwrap();
}

fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    let ata_program = anchor_lang::pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
    pda(&[owner.as_ref(), TOKEN_PROGRAM.as_ref(), mint.as_ref()], &ata_program)
}

fn deposit_ix(env: &Env, signer: Pubkey, market: Pubkey, amount: u64) -> Instruction {
    Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![
            AccountMeta::new(signer, true),
            AccountMeta::new(market, false),
            AccountMeta::new_readonly(env.mint, false),
            AccountMeta::new(pda(&[b"vault", market.as_ref()], &PM_AMM_ID), false),
            AccountMeta::new(ata(&signer, &env.mint), false),
            AccountMeta::new(pda(&[b"lp", market.as_ref(), signer.as_ref()], &PM_AMM_ID), false),
            AccountMeta::new_readonly(system_program::ID, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM, false),
        ],
        data: [vec![245, 99, 59, 25, 151, 71, 233, 249], amount.to_le_bytes().to_vec()].concat(),
    }
}

fn u128_at(d: &[u8], o: usize) -> u128 {
    u128::from_le_bytes(d[o..o + 16].try_into().unwrap())
}

#[test]
#[ignore]
fn probe_pm_amm_state() {
    let mut env = setup();
    let expiry = NOW + 30 * DAY;
    let ladder = build_ladder(&mut env, 0, expiry, &[60]);
    let market = read_ladder(&env, ladder).markets[0];
    let lp = Keypair::new();
    env.svm.airdrop(&lp.pubkey(), 1_000_000_000).unwrap();
    set_token_account(&mut env.svm, ata(&lp.pubkey(), &env.mint), env.mint, lp.pubkey(), 1_000 * USD);
    for (label, t, amt) in [("deposit 100", NOW, 100 * USD), ("deposit 300 @+10d", NOW + 10 * DAY, 300 * USD)] {
        set_time(&mut env.svm, t);
        let ix = deposit_ix(&env, lp.pubkey(), market, amt);
        send(&mut env.svm, &[ix], &lp, &[&lp]).unwrap();
        let d = market_data(&env, market);
        println!(
            "{label}: start_ts={} end_ts={} l_zero={} reserve_yes={} reserve_no={} last_accrual={} total_lp={} init_bps={}",
            i64::from_le_bytes(d[176..184].try_into().unwrap()),
            i64::from_le_bytes(d[184..192].try_into().unwrap()),
            u128_at(&d, 192), u128_at(&d, 208), u128_at(&d, 224),
            i64::from_le_bytes(d[240..248].try_into().unwrap()),
            u128_at(&d, 296),
            u16::from_le_bytes(d[379..381].try_into().unwrap()),
        );
    }
}

// ---------------------------------------------------------------- FEAR30 ----

use unsettled::fear;

const PROTOCOL_DAO: Pubkey = anchor_lang::pubkey!("4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph");

/// Builds a ladder whose markets open at the fair price for `sigma`, then
/// seeds each with `lp_usd` of liquidity from `lp`.
fn build_priced_ladder(env: &mut Env, id: u32, expiry: i64, spot_usd: f64, strikes_usd: &[u64], sigma: f64, lp: &Keypair, lp_usd: u64) -> Pubkey {
    let ladder = create_ladder(env, id, expiry, strikes_usd.iter().map(|k| k * USD).collect()).unwrap();
    let now: Clock = env.svm.get_sysvar();
    let tau = (expiry - now.unix_timestamp) as f64 / fear::YEAR_SECS;
    for (i, &k) in strikes_usd.iter().enumerate() {
        let p = fear::cdf(fear::fair_d(sigma, k as f64, spot_usd, tau));
        let bps = (p * 10_000.0).round() as u16;
        let market_id = 7_000_000 + id as u64 * 100 + i as u64;
        let ix = create_market_ix_priced(env, env.admin.pubkey(), ladder, i as u8, market_id, bps);
        let admin = env.admin.insecure_clone();
        send(&mut env.svm, &[ix], &admin, &[&admin]).unwrap();
        let ix = deposit_ix(env, lp.pubkey(), pm_amm::market_pda(market_id), lp_usd * USD);
        send(&mut env.svm, &[ix], lp, &[lp]).unwrap();
    }
    ladder
}

fn update_index_ix(env: &Env, ladders: &[Pubkey], price_update: Pubkey) -> Instruction {
    let mut metas = unsettled::accounts::UpdateIndex {
        config: env.config,
        index: pda(&[INDEX_SEED], &unsettled::id()),
        price_update,
    }
    .to_account_metas(None);
    for l in ladders {
        metas.push(AccountMeta::new_readonly(*l, false));
        let lad = read_ladder(env, *l);
        for i in 0..lad.strike_count as usize {
            if lad.created_mask & (1 << i) != 0 {
                metas.push(AccountMeta::new_readonly(lad.markets[i], false));
            }
        }
    }
    Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::UpdateIndex { ladder_count: ladders.len() as u8 }.data(),
        metas,
    )
}

fn read_index(env: &Env) -> unsettled::state::FearIndex {
    let acc = env.svm.get_account(&pda(&[INDEX_SEED], &unsettled::id())).unwrap();
    unsettled::state::FearIndex::try_deserialize(&mut acc.data.as_slice()).unwrap()
}

fn crank(env: &mut Env, ladders: &[Pubkey], price_update: Pubkey) -> Result<u64, String> {
    let ix = update_index_ix(env, ladders, price_update);
    let keeper = Keypair::new();
    env.svm.airdrop(&keeper.pubkey(), 100_000_000).unwrap();
    send_cu(&mut env.svm, &[ix], &keeper, &[&keeper])
}

fn buy_yes_ix(env: &Env, buyer: Pubkey, market: Pubkey, usd: u64) -> Instruction {
    let yes_mint = pda(&[b"yes_mint", market.as_ref()], &PM_AMM_ID);
    let no_mint = pda(&[b"no_mint", market.as_ref()], &PM_AMM_ID);
    Instruction {
        program_id: PM_AMM_ID,
        accounts: vec![
            AccountMeta::new(buyer, true),
            AccountMeta::new(market, false),
            AccountMeta::new_readonly(env.mint, false),
            AccountMeta::new(yes_mint, false),
            AccountMeta::new(no_mint, false),
            AccountMeta::new(pda(&[b"vault", market.as_ref()], &PM_AMM_ID), false),
            AccountMeta::new(ata(&buyer, &env.mint), false),
            AccountMeta::new(ata(&buyer, &yes_mint), false),
            AccountMeta::new(ata(&buyer, &no_mint), false),
            AccountMeta::new(ata(&PROTOCOL_DAO, &env.mint), false),
            AccountMeta::new(ata(&env.wallet, &env.mint), false),
            AccountMeta::new_readonly(TOKEN_PROGRAM, false),
        ],
        // SwapDirection::UsdcToYes = 0, amount_in, min_output = 1
        data: [vec![248, 198, 158, 145, 225, 117, 135, 200, 0], (usd * USD).to_le_bytes().to_vec(), 1u64.to_le_bytes().to_vec()].concat(),
    }
}

struct VolSetup {
    env: Env,
    near: Pubkey,
    far: Pubkey,
    spot: Pubkey,
}

/// Spot $100; 14-day ladder priced at 60% vol, 45-day ladder at 90% vol.
fn vol_setup() -> VolSetup {
    let mut env = setup();
    let lp = Keypair::new();
    env.svm.airdrop(&lp.pubkey(), 1_000_000_000).unwrap();
    set_token_account(&mut env.svm, ata(&lp.pubkey(), &env.mint), env.mint, lp.pubkey(), 100_000 * USD);
    let strikes = [80, 85, 90, 95];
    let near = build_priced_ladder(&mut env, 0, NOW + 14 * DAY, 100.0, &strikes, 0.60, &lp, 500);
    let far = build_priced_ladder(&mut env, 1, NOW + 45 * DAY, 100.0, &strikes, 0.90, &lp, 500);
    let spot = set_price(&mut env.svm, PYTH_RECEIVER_ID, SOL_USD_FEED, true, 100_00_000_000, 5_000_000, NOW);
    VolSetup { env, near, far, spot }
}

#[test]
fn fear30_recovers_the_vol_the_ladders_were_priced_at() {
    let VolSetup { mut env, near, far, spot } = vol_setup();

    // One ladder: FEAR30 is that ladder's vol.
    crank(&mut env, &[near], spot).unwrap();
    let idx = read_index(&env);
    println!("near only: {} bps from {} strikes", idx.fear30_bps, idx.strikes_used);
    assert_eq!(idx.strikes_used, 4);
    assert!((idx.fear30_bps as i64 - 6_000).abs() <= 120, "near {}", idx.fear30_bps);

    // Two ladders: interpolate total variance to 30 days.
    let cu = crank(&mut env, &[near, far], spot).unwrap();
    let idx = read_index(&env);
    let w30 = 0.36 * 14.0 + (0.81 * 45.0 - 0.36 * 14.0) * (16.0 / 31.0);
    let expect = ((w30 / 30.0) as f64).sqrt() * 10_000.0;
    println!("near+far: {} bps (expected {:.0}), ladder vols {:?}, {} CU", idx.fear30_bps, expect, idx.ladder_vol_bps, cu);
    assert!((idx.fear30_bps as f64 - expect).abs() <= 150.0, "{} vs {expect}", idx.fear30_bps);
    assert!((idx.ladder_vol_bps[1] as i64 - 9_000).abs() <= 150);
    assert_eq!(idx.spot_micro, 100 * USD);
    assert!(cu < 200_000, "update_index used {cu} CU");
}

#[test]
fn fear30_rises_when_traders_buy_crash_protection() {
    let VolSetup { mut env, near, far, spot } = vol_setup();
    crank(&mut env, &[near, far], spot).unwrap();
    let before = read_index(&env);

    // A trader buys $150 of YES on every far strike ("SOL below $K" = crash protection).
    let trader = Keypair::new();
    env.svm.airdrop(&trader.pubkey(), 1_000_000_000).unwrap();
    set_token_account(&mut env.svm, ata(&trader.pubkey(), &env.mint), env.mint, trader.pubkey(), 10_000 * USD);
    set_token_account(&mut env.svm, ata(&PROTOCOL_DAO, &env.mint), env.mint, PROTOCOL_DAO, 0);
    set_token_account(&mut env.svm, ata(&env.wallet, &env.mint), env.mint, env.wallet, 0);
    let l = read_ladder(&env, far);
    for i in 0..l.strike_count as usize {
        let m = l.markets[i];
        let yes = pda(&[b"yes_mint", m.as_ref()], &PM_AMM_ID);
        let no = pda(&[b"no_mint", m.as_ref()], &PM_AMM_ID);
        set_token_account(&mut env.svm, ata(&trader.pubkey(), &yes), yes, trader.pubkey(), 0);
        set_token_account(&mut env.svm, ata(&trader.pubkey(), &no), no, trader.pubkey(), 0);
        let ix = buy_yes_ix(&env, trader.pubkey(), m, 150);
        send(&mut env.svm, &[ix], &trader, &[&trader]).unwrap();
    }

    set_time(&mut env.svm, NOW + 30);
    let spot2 = set_price(&mut env.svm, PYTH_RECEIVER_ID, SOL_USD_FEED, true, 100_00_000_000, 5_000_000, NOW + 25);
    crank(&mut env, &[near, far], spot2).unwrap();
    let after = read_index(&env);
    println!("FEAR30 {} → {} bps; EMA {} → {}", before.fear30_bps, after.fear30_bps, before.fear30_ema_bps, after.fear30_ema_bps);
    assert!(after.fear30_bps > before.fear30_bps + 200, "fear should jump");
    // The EMA moves only a little in 30 s: one trade can't yank what funding uses.
    assert!(after.fear30_ema_bps > before.fear30_ema_bps);
    assert!(after.fear30_ema_bps < before.fear30_ema_bps + (after.fear30_bps - before.fear30_bps) / 10);
    // The program's wallet earned the creator half of the 2% fee.
    let fee = env.svm.get_account(&ata(&env.wallet, &env.mint)).unwrap();
    let earned = u64::from_le_bytes(fee.data[64..72].try_into().unwrap());
    println!("creator fees earned by protocol wallet: ${:.2}", earned as f64 / 1e6);
    assert!(earned > 0);
}

#[test]
fn fear30_rejects_stale_spot_and_wrong_accounts() {
    let VolSetup { mut env, near, far, spot } = vol_setup();
    set_time(&mut env.svm, NOW + MAX_SPOT_AGE_SECS + 1);
    expect_err(crank(&mut env, &[near], spot), "StaleSpot");

    set_time(&mut env.svm, NOW);
    let wrong_feed = set_price(&mut env.svm, PYTH_RECEIVER_ID, [3; 32], true, 100_00_000_000, 1, NOW);
    expect_err(crank(&mut env, &[near], wrong_feed), "WrongPriceFeed");

    // Markets passed in the wrong order.
    let mut ix = update_index_ix(&env, &[near], spot);
    ix.accounts.swap(4, 5);
    let k = Keypair::new();
    env.svm.airdrop(&k.pubkey(), 100_000_000).unwrap();
    expect_err(send(&mut env.svm, &[ix], &k, &[&k]), "AccountMismatch");

    // A market from another ladder smuggled in.
    let mut ix = update_index_ix(&env, &[near], spot);
    ix.accounts[4].pubkey = read_ladder(&env, far).markets[0];
    expect_err(send(&mut env.svm, &[ix], &k, &[&k]), "AccountMismatch");

    // Trailing extra account.
    let mut ix = update_index_ix(&env, &[near], spot);
    ix.accounts.push(AccountMeta::new_readonly(far, false));
    expect_err(send(&mut env.svm, &[ix], &k, &[&k]), "BadIndexAccounts");
}

#[test]
#[ignore]
fn probe_min_initial_price() {
    let mut env = setup();
    let ladder = create_ladder(&mut env, 0, NOW + DAY, vec![60 * USD]).unwrap();
    for (n, bps) in [1u16, 10, 49, 50, 99, 100, 101, 9_900, 9_901, 9_999].iter().enumerate() {
        let ix = create_market_ix_priced(&env, env.admin.pubkey(), ladder, 0, 5_000 + n as u64, *bps);
        let admin = env.admin.insecure_clone();
        let r = send(&mut env.svm, &[ix], &admin, &[&admin]);
        println!("initial_price_bps {bps}: {}", if r.is_ok() { "ok" } else { "rejected" });
        if r.is_ok() {
            break;
        }
    }
}

fn sweep_ix(env: &Env, admin: Pubkey, fee_account: Pubkey, destination: Pubkey, amount: u64) -> Instruction {
    Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::SweepFees { amount }.data(),
        unsettled::accounts::SweepFees {
            admin,
            config: env.config,
            wallet: env.wallet,
            fee_account,
            destination,
            token_program: TOKEN_PROGRAM,
        }
        .to_account_metas(None),
    )
}

fn token_amount(env: &Env, key: Pubkey) -> u64 {
    let d = env.svm.get_account(&key).unwrap().data;
    u64::from_le_bytes(d[64..72].try_into().unwrap())
}

#[test]
fn admin_sweeps_ladder_creator_fees_and_nobody_else_can() {
    let mut env = setup();
    // Creator fees paid by pm-AMM into the wallet PDA's USDC account.
    let fees = ata(&env.wallet, &env.mint);
    set_token_account(&mut env.svm, fees, env.mint, env.wallet, 12 * USD);
    let treasury = Pubkey::new_unique();
    set_token_account(&mut env.svm, treasury, env.mint, env.admin.pubkey(), 0);

    // A stranger can't move it, even to their own account.
    let thief = Keypair::new();
    env.svm.airdrop(&thief.pubkey(), 100_000_000).unwrap();
    let theirs = Pubkey::new_unique();
    set_token_account(&mut env.svm, theirs, env.mint, thief.pubkey(), 0);
    let ix = sweep_ix(&env, thief.pubkey(), fees, theirs, 0);
    expect_err(send(&mut env.svm, &[ix], &thief, &[&thief]), "Unauthorized");

    // Can't sweep more than is there.
    let admin = env.admin.insecure_clone();
    let ix = sweep_ix(&env, admin.pubkey(), fees, treasury, 13 * USD);
    assert!(send(&mut env.svm, &[ix], &admin, &[&admin]).is_err());

    // Partial, then everything.
    let ix = sweep_ix(&env, admin.pubkey(), fees, treasury, 2 * USD);
    send(&mut env.svm, &[ix], &admin, &[&admin]).unwrap();
    assert_eq!(token_amount(&env, treasury), 2 * USD);
    env.svm.expire_blockhash();
    let ix = sweep_ix(&env, admin.pubkey(), fees, treasury, 0);
    send(&mut env.svm, &[ix], &admin, &[&admin]).unwrap();
    assert_eq!(token_amount(&env, treasury), 12 * USD);
    assert_eq!(token_amount(&env, fees), 0);
    assert_eq!(token_amount(&env, theirs), 0);
}
