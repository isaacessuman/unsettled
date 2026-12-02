//! FEAR30 perp through real instructions and a real SPL token vault.
use {
    anchor_lang::{
        prelude::{Clock, Pubkey},
        solana_program::{instruction::Instruction, system_program},
        AccountDeserialize, AccountSerialize, InstructionData, ToAccountMetas,
    },
    litesvm::LiteSVM,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
    unsettled::{constants::*, perp::OrderSide, state::FearIndex, RiskParams},
};

const TOKEN_PROGRAM: Pubkey = anchor_lang::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const USD: u64 = 1_000_000;
const NOW: i64 = 1_796_140_800;

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &unsettled::id()).0
}

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    mint: Pubkey,
    traders: Vec<(Keypair, Pubkey)>, // (owner, USDC token account)
}

fn set_time(svm: &mut LiteSVM, ts: i64) {
    let mut c: Clock = svm.get_sysvar();
    c.unix_timestamp = ts;
    c.slot += 10;
    svm.set_sysvar(&c);
    svm.expire_blockhash();
}

fn send(svm: &mut LiteSVM, ix: Instruction, signer: &Keypair) -> Result<(), String> {
    let msg = Message::new_with_blockhash(&[ix], Some(&signer.pubkey()), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[signer]).unwrap();
    let r = svm.send_transaction(tx).map(|_| ()).map_err(|e| format!("{:?}\n{}", e.err, e.meta.logs.join("\n")));
    svm.expire_blockhash();
    r
}

fn expect_err(r: Result<(), String>, needle: &str) {
    let e = r.expect_err(&format!("expected {needle}"));
    assert!(e.contains(needle), "expected `{needle}` in:\n{e}");
}

fn set_token_account(svm: &mut LiteSVM, key: Pubkey, mint: Pubkey, owner: Pubkey, amount: u64) {
    let mut d = vec![0u8; 165];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1;
    svm.set_account(key, solana_account::Account { lamports: 2_039_280, data: d, owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 })
        .unwrap();
}

fn token_balance(svm: &LiteSVM, key: Pubkey) -> u64 {
    u64::from_le_bytes(svm.get_account(&key).unwrap().data[64..72].try_into().unwrap())
}

/// Writes the FEAR30 index directly (the index itself is tested in test_ladder).
fn set_index(env: &mut Env, ema_bps: u32, updated_ts: i64, depth_micro: u64) {
    let key = pda(&[INDEX_SEED]);
    let acc = env.svm.get_account(&key).unwrap();
    let mut idx = FearIndex::try_deserialize(&mut acc.data.as_slice()).unwrap();
    idx.fear30_bps = ema_bps;
    idx.fear30_ema_bps = ema_bps;
    idx.updated_ts = updated_ts;
    idx.update_count += 1;
    idx.depth_micro = depth_micro;
    let mut data = Vec::new();
    idx.try_serialize(&mut data).unwrap();
    data.resize(acc.data.len(), 0);
    env.svm.set_account(key, solana_account::Account { data, ..acc }).unwrap();
}

fn params() -> RiskParams {
    RiskParams { im_bps: 3_334, mm_bps: 2_000, taker_fee_bps: 10, liq_fee_bps: 100, oi_depth_bps: 10_000, max_position: 500, max_open_interest: 10_000 }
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

fn setup(n: usize) -> Env {
    let mut svm = LiteSVM::new();
    svm.add_program(unsettled::id(), include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/unsettled.so"))).unwrap();
    set_time(&mut svm, NOW);
    let admin = Keypair::new();
    svm.airdrop(&admin.pubkey(), 10_000_000_000).unwrap();
    let program_data = set_upgrade_authority(&mut svm, admin.pubkey());
    let mint = Pubkey::new_unique();
    let mut data = vec![0u8; 82];
    data[0..4].copy_from_slice(&1u32.to_le_bytes());
    data[4..36].copy_from_slice(admin.pubkey().as_ref());
    data[44] = 6;
    data[45] = 1;
    svm.set_account(mint, solana_account::Account { lamports: 1_461_600, data, owner: TOKEN_PROGRAM, executable: false, rent_epoch: 0 }).unwrap();

    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::InitializeConfig { price_feed_id: [1; 32] }.data(),
        unsettled::accounts::InitializeConfig {
            admin: admin.pubkey(),
            config: pda(&[CONFIG_SEED]),
            index: pda(&[INDEX_SEED]),
            wallet: pda(&[WALLET_SEED]),
            collateral_mint: mint,
            program: unsettled::id(),
            program_data: Some(program_data),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, ix, &admin).unwrap();
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::InitPerp { params: params() }.data(),
        unsettled::accounts::InitPerp {
            admin: admin.pubkey(),
            config: pda(&[CONFIG_SEED]),
            perp: pda(&[PERP_SEED]),
            collateral_mint: mint,
            vault: pda(&[PERP_VAULT_SEED]),
            token_program: TOKEN_PROGRAM,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, ix, &admin).unwrap();

    let mut env = Env { svm, admin, mint, traders: vec![] };
    set_index(&mut env, 8_000, NOW, 1_000_000 * USD);
    for _ in 0..n {
        let owner = Keypair::new();
        env.svm.airdrop(&owner.pubkey(), 1_000_000_000).unwrap();
        let usdc = Pubkey::new_unique();
        set_token_account(&mut env.svm, usdc, mint, owner.pubkey(), 1_000 * USD);
        let ix = Instruction::new_with_bytes(
            unsettled::id(),
            &unsettled::instruction::RegisterTrader {}.data(),
            unsettled::accounts::RegisterTrader { owner: owner.pubkey(), perp: pda(&[PERP_SEED]) }.to_account_metas(None),
        );
        send(&mut env.svm, ix, &owner).unwrap();
        env.traders.push((owner, usdc));
    }
    env
}

fn move_ix(env: &Env, t: usize, amount: u64, deposit: bool) -> Instruction {
    let accounts = unsettled::accounts::MoveCollateral {
        owner: env.traders[t].0.pubkey(),
        perp: pda(&[PERP_SEED]),
        index: pda(&[INDEX_SEED]),
        vault: pda(&[PERP_VAULT_SEED]),
        user_collateral: env.traders[t].1,
        token_program: TOKEN_PROGRAM,
    }
    .to_account_metas(None);
    let data = if deposit {
        unsettled::instruction::Deposit { slot: t as u16, amount }.data()
    } else {
        unsettled::instruction::Withdraw { slot: t as u16, amount }.data()
    };
    Instruction::new_with_bytes(unsettled::id(), &data, accounts)
}

fn deposit(env: &mut Env, t: usize, usd: u64) {
    let ix = move_ix(env, t, usd * USD, true);
    let k = env.traders[t].0.insecure_clone();
    send(&mut env.svm, ix, &k).unwrap();
}

fn withdraw(env: &mut Env, t: usize, micro: u64) -> Result<(), String> {
    let ix = move_ix(env, t, micro, false);
    let k = env.traders[t].0.insecure_clone();
    send(&mut env.svm, ix, &k)
}

fn trade_accounts(_env: &Env, signer: Pubkey) -> Vec<anchor_lang::prelude::AccountMeta> {
    unsettled::accounts::Trade { owner: signer, perp: pda(&[PERP_SEED]), index: pda(&[INDEX_SEED]) }.to_account_metas(None)
}

fn order(env: &mut Env, t: usize, side: OrderSide, price_bps: u32, qty: u64, ioc: bool) -> Result<(), String> {
    let k = env.traders[t].0.insecure_clone();
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::PlaceOrder { slot: t as u16, side, price_bps, qty, ioc }.data(),
        trade_accounts(env, k.pubkey()),
    );
    send(&mut env.svm, ix, &k)
}

fn liquidate(env: &mut Env, target: usize, liquidator: usize) -> Result<(), String> {
    let k = env.traders[liquidator].0.insecure_clone();
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::Liquidate { target_slot: target as u16, liquidator_slot: liquidator as u16 }.data(),
        trade_accounts(env, k.pubkey()),
    );
    send(&mut env.svm, ix, &k)
}

fn perp(env: &Env) -> unsettled::state::Perp {
    let acc = env.svm.get_account(&pda(&[PERP_SEED])).unwrap();
    *bytemuck::from_bytes::<unsettled::state::Perp>(&acc.data[8..8 + core::mem::size_of::<unsettled::state::Perp>()])
}

/// The vault's real token balance must cover every claim on it.
fn assert_solvent(env: &Env) {
    let p = perp(env);
    let vault = token_balance(&env.svm, pda(&[PERP_VAULT_SEED])) as i128;
    let claims = p.claims();
    assert!(vault + p.bad_debt as i128 >= claims, "vault {vault} + bad debt {} < claims {claims}", p.bad_debt);
    assert!(vault + p.bad_debt as i128 - claims <= 1_000, "unexpected surplus");
}

#[test]
fn trade_profit_and_withdraw_through_the_vault() {
    let mut env = setup(2);
    deposit(&mut env, 0, 100);
    deposit(&mut env, 1, 100);
    assert_eq!(token_balance(&env.svm, pda(&[PERP_VAULT_SEED])), 200 * USD);

    // Trader 1 sells 100 contracts of FEAR30 at 80%; trader 0 lifts it.
    order(&mut env, 1, OrderSide::Ask, 8_000, 100, false).unwrap();
    order(&mut env, 0, OrderSide::Bid, 8_000, 100, true).unwrap();
    let p = perp(&env);
    assert_eq!((p.traders[0].position, p.traders[1].position, p.open_interest), (100, -100, 100));
    assert_solvent(&env);

    // Unrealised gains are not withdrawable.
    set_index(&mut env, 9_000, NOW, 1_000_000 * USD);
    // Collateral after the $0.08 fee is $99.92; with a long open, even that is not all free.
    expect_err(withdraw(&mut env, 0, 99_920_000), "WithdrawTooLarge");

    // Vol spikes to 90%: close and withdraw everything, profit included.
    order(&mut env, 1, OrderSide::Bid, 9_000, 100, false).unwrap();
    order(&mut env, 0, OrderSide::Ask, 9_000, 100, true).unwrap();
    let p = perp(&env);
    // +$10 (100 contracts × 1_000 bps × $0.0001) − taker fees $0.08 (open) and $0.09 (close).
    let expected = 100 * USD as i64 + 10 * USD as i64 - 80_000 - 90_000;
    assert_eq!(p.traders[0].collateral, expected);
    let before = token_balance(&env.svm, env.traders[0].1);
    withdraw(&mut env, 0, expected as u64).unwrap();
    assert_eq!(token_balance(&env.svm, env.traders[0].1) - before, expected as u64);
    assert_solvent(&env);
    println!("trader 0 netted ${:.2} on a 10-point FEAR30 move after fees", (expected - 100 * USD as i64) as f64 / 1e6);
}

#[test]
fn liquidation_on_chain_and_stale_index_reduce_only() {
    let mut env = setup(3);
    deposit(&mut env, 0, 100);
    deposit(&mut env, 1, 500);
    deposit(&mut env, 2, 500);
    order(&mut env, 1, OrderSide::Ask, 8_000, 350, false).unwrap();
    order(&mut env, 0, OrderSide::Bid, 8_000, 350, true).unwrap();

    // Someone else's position: only its owner can trade it.
    let k = env.traders[2].0.insecure_clone();
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::PlaceOrder { slot: 0, side: OrderSide::Ask, price_bps: 8_000, qty: 1, ioc: true }.data(),
        trade_accounts(&env, k.pubkey()),
    );
    expect_err(send(&mut env.svm, ix, &k), "Unauthorized");

    expect_err(liquidate(&mut env, 0, 2), "NotLiquidatable");
    set_index(&mut env, 6_000, NOW, 1_000_000 * USD); // FEAR30 EMA collapses to 60%
    liquidate(&mut env, 0, 2).unwrap();
    // Partial: just enough is taken to bring trader 0 back above initial margin.
    let p = perp(&env);
    let taken = p.traders[2].position;
    assert!(taken > 0 && taken < 350, "took {taken}");
    assert_eq!(p.traders[0].position, 350 - taken);
    expect_err(liquidate(&mut env, 0, 2), "NotLiquidatable");
    assert_solvent(&env);

    // Index goes stale: opening is blocked, closing still works with no oracle.
    set_time(&mut env.svm, NOW + INDEX_STALE_SECS + 1);
    expect_err(order(&mut env, 1, OrderSide::Ask, 6_000, 10, true), "ReduceOnly");
    order(&mut env, 2, OrderSide::Ask, 6_000, 10, false).unwrap_err(); // resting not allowed while stale
    expect_err(withdraw(&mut env, 2, 1), "IndexStale");
    set_time(&mut env.svm, NOW);
    order(&mut env, 1, OrderSide::Bid, 6_000, 100, false).unwrap(); // short rests a bid while live
    set_time(&mut env.svm, NOW + INDEX_STALE_SECS + 1);
    order(&mut env, 2, OrderSide::Ask, 6_000, 100, true).unwrap(); // long exits while stale
    assert_eq!(perp(&env).traders[2].position, taken - 100);
    assert_solvent(&env);
}

#[test]
fn admin_only_risk_params() {
    let mut env = setup(1);
    let mallory = env.traders[0].0.insecure_clone();
    let ix = |signer: Pubkey, p: RiskParams| {
        Instruction::new_with_bytes(
            unsettled::id(),
            &unsettled::instruction::SetRiskParams { params: p }.data(),
            unsettled::accounts::SetRiskParams { admin: signer, perp: pda(&[PERP_SEED]) }.to_account_metas(None),
        )
    };
    expect_err(send(&mut env.svm, ix(mallory.pubkey(), params()), &mallory), "Unauthorized");
    let bad = RiskParams { mm_bps: 4_000, ..params() };
    let admin = env.admin.insecure_clone();
    expect_err(send(&mut env.svm, ix(admin.pubkey(), bad), &admin), "InvalidRiskParams");
    // Lowering a cap applies at once.
    send(&mut env.svm, ix(admin.pubkey(), RiskParams { max_position: 12, ..params() }), &admin).unwrap();
    assert_eq!(perp(&env).max_position, 12);

    // Anything else waits a day, then anyone can apply it.
    let apply = || {
        Instruction::new_with_bytes(
            unsettled::id(),
            &unsettled::instruction::ApplyRiskParams {}.data(),
            unsettled::accounts::ApplyRiskParams { perp: pda(&[PERP_SEED]) }.to_account_metas(None),
        )
    };
    let tighter = RiskParams { im_bps: 5_000, max_position: 12, ..params() };
    send(&mut env.svm, ix(admin.pubkey(), tighter), &admin).unwrap();
    let p = perp(&env);
    assert_eq!((p.im_bps, p.pending_risk.active, p.pending_risk.im_bps), (3_334, 1, 5_000));
    expect_err(send(&mut env.svm, apply(), &mallory), "RiskChangeNotReady");
    set_time(&mut env.svm, NOW + RISK_TIMELOCK_SECS - 1);
    expect_err(send(&mut env.svm, apply(), &mallory), "RiskChangeNotReady");
    set_time(&mut env.svm, NOW + RISK_TIMELOCK_SECS);
    send(&mut env.svm, apply(), &mallory).unwrap();
    let p = perp(&env);
    assert_eq!((p.im_bps, p.pending_risk.active), (5_000, 0));
    // Raising a cap is queued too; sending the current values cancels the queue.
    send(&mut env.svm, ix(admin.pubkey(), RiskParams { im_bps: 5_000, max_position: 900, ..params() }), &admin).unwrap();
    assert_eq!((perp(&env).max_position, perp(&env).pending_risk.active), (12, 1));
    send(&mut env.svm, ix(admin.pubkey(), RiskParams { im_bps: 5_000, max_position: 12, ..params() }), &admin).unwrap();
    assert_eq!(perp(&env).pending_risk.active, 0);
    let _ = &env.mint;
}

#[test]
fn take_profit_fires_permissionlessly_on_chain() {
    let mut env = setup(3);
    deposit(&mut env, 0, 100);
    deposit(&mut env, 1, 100);
    deposit(&mut env, 2, 100);
    order(&mut env, 1, OrderSide::Ask, 8_000, 100, false).unwrap();
    order(&mut env, 0, OrderSide::Bid, 8_000, 100, true).unwrap();

    let set = |env: &mut Env, signer: usize, slot: u16, tp_bps: u32, sl_bps: u32| {
        let k = env.traders[signer].0.insecure_clone();
        let ix = Instruction::new_with_bytes(unsettled::id(), &unsettled::instruction::SetTriggers { slot, tp_bps, sl_bps }.data(), trade_accounts(env, k.pubkey()));
        send(&mut env.svm, ix, &k)
    };
    // Only the owner sets triggers; levels must make sense for a long.
    expect_err(set(&mut env, 2, 0, 9_000, 7_000), "Unauthorized");
    expect_err(set(&mut env, 0, 0, 7_000, 0), "InvalidTrigger");
    set(&mut env, 0, 0, 9_000, 7_000).unwrap();

    // A stranger with no account of its own pays the fee to fire it.
    let keeper = Keypair::new();
    env.svm.airdrop(&keeper.pubkey(), 1_000_000_000).unwrap();
    let fire = |env: &mut Env, keeper: &Keypair| {
        let accts = unsettled::accounts::CrankFunding { perp: pda(&[PERP_SEED]), index: pda(&[INDEX_SEED]) }.to_account_metas(None);
        let ix = Instruction::new_with_bytes(unsettled::id(), &unsettled::instruction::ExecuteTrigger { slot: 0 }.data(), accts);
        send(&mut env.svm, ix, keeper)
    };
    expect_err(fire(&mut env, &keeper), "NotTriggered");

    set_index(&mut env, 9_100, NOW, 1_000_000 * USD); // vol spikes past the take-profit
    order(&mut env, 2, OrderSide::Bid, 9_000, 100, false).unwrap();
    fire(&mut env, &keeper).unwrap();
    let p = perp(&env);
    assert_eq!(p.traders[0].position, 0);
    assert_eq!((p.traders[0].tp_bps, p.traders[0].sl_bps), (0, 0));
    // +$10 on 1,000 bps × 100 contracts, minus $0.08 + $0.09 taker fees.
    assert_eq!(p.traders[0].collateral, 100 * USD as i64 + 10 * USD as i64 - 170_000);
    assert_solvent(&env);
}

#[test]
fn admin_withdraws_perp_protocol_fees_and_nothing_more() {
    let mut env = setup(2);
    deposit(&mut env, 0, 100);
    deposit(&mut env, 1, 100);
    // One $80 trade: $0.08 taker fee, half insurance, half protocol.
    order(&mut env, 1, OrderSide::Ask, 8_000, 100, false).unwrap();
    order(&mut env, 0, OrderSide::Bid, 8_000, 100, true).unwrap();
    let p = perp(&env);
    assert_eq!((p.protocol_fees, p.insurance), (40_000, 40_000));

    let treasury = Pubkey::new_unique();
    set_token_account(&mut env.svm, treasury, env.mint, env.admin.pubkey(), 0);
    let ix = |signer: Pubkey, amount: u64| {
        Instruction::new_with_bytes(
            unsettled::id(),
            &unsettled::instruction::WithdrawProtocolFees { amount }.data(),
            unsettled::accounts::WithdrawProtocolFees {
                admin: signer,
                perp: pda(&[PERP_SEED]),
                vault: pda(&[PERP_VAULT_SEED]),
                destination: treasury,
                token_program: TOKEN_PROGRAM,
            }
            .to_account_metas(None),
        )
    };
    let admin = env.admin.insecure_clone();
    let mallory = env.traders[1].0.insecure_clone();

    // Only the admin, and never more than the protocol's share.
    expect_err(send(&mut env.svm, ix(mallory.pubkey(), 0), &mallory), "Unauthorized");
    expect_err(send(&mut env.svm, ix(admin.pubkey(), 40_001), &admin), "WithdrawTooLarge");

    // A vault short of what it owes keeps its fees.
    let vault = pda(&[PERP_VAULT_SEED]);
    let full = token_balance(&env.svm, vault);
    set_token_account(&mut env.svm, vault, env.mint, pda(&[PERP_SEED]), full - 1);
    expect_err(send(&mut env.svm, ix(admin.pubkey(), 1), &admin), "VaultShort");
    set_token_account(&mut env.svm, vault, env.mint, pda(&[PERP_SEED]), full);

    // Partial, then the rest; traders' money and insurance untouched.
    send(&mut env.svm, ix(admin.pubkey(), 15_000), &admin).unwrap();
    send(&mut env.svm, ix(admin.pubkey(), 0), &admin).unwrap();
    let p = perp(&env);
    assert_eq!(token_balance(&env.svm, treasury), 40_000);
    assert_eq!((p.protocol_fees, p.insurance), (0, 40_000));
    expect_err(send(&mut env.svm, ix(admin.pubkey(), 0), &admin), "WithdrawTooLarge");
    assert_solvent(&env);
    // Both traders can still take out everything that is theirs.
    order(&mut env, 1, OrderSide::Bid, 8_000, 100, false).unwrap();
    order(&mut env, 0, OrderSide::Ask, 8_000, 100, true).unwrap();
    for t in 0..2 {
        let c = perp(&env).traders[t].collateral as u64;
        withdraw(&mut env, t, c).unwrap();
    }
    assert_solvent(&env);
}

fn close_seat(env: &mut Env, caller: usize, slot: usize, dest: Pubkey) -> Result<(), String> {
    let k = env.traders[caller].0.insecure_clone();
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::CloseTrader { slot: slot as u16 }.data(),
        unsettled::accounts::CloseTrader {
            caller: k.pubkey(),
            perp: pda(&[PERP_SEED]),
            vault: pda(&[PERP_VAULT_SEED]),
            owner_collateral: dest,
            token_program: TOKEN_PROGRAM,
        }
        .to_account_metas(None),
    );
    send(&mut env.svm, ix, &k)
}

#[test]
fn seats_can_be_freed_and_small_orders_dont_rest() {
    let mut env = setup(3);
    deposit(&mut env, 0, 50);
    deposit(&mut env, 1, 5);

    // Below MIN_RESTING_QTY a limit order that fills nothing is refused; at it, it rests.
    expect_err(order(&mut env, 0, OrderSide::Bid, 7_000, MIN_RESTING_QTY - 1, false), "OrderTooSmall");
    assert_eq!(perp(&env).traders[0].open_bids, 0);
    order(&mut env, 0, OrderSide::Bid, 7_000, MIN_RESTING_QTY, false).unwrap();
    assert_eq!(perp(&env).traders[0].open_bids, MIN_RESTING_QTY);

    // A stranger can close an idle seat holding ≤ $10; the money goes to its owner, not the caller.
    let wrong = env.traders[2].1;
    expect_err(close_seat(&mut env, 2, 1, wrong), "AccountMismatch");
    let dest = env.traders[1].1;
    close_seat(&mut env, 2, 1, dest).unwrap();
    assert_eq!(token_balance(&env.svm, dest), 1_000 * USD);
    assert_eq!(perp(&env).traders[1].owner, Pubkey::default());

    // A seat with orders, or more than $10, is only the owner's to close.
    let dest0 = env.traders[0].1;
    expect_err(close_seat(&mut env, 2, 0, dest0), "SeatInUse");
    expect_err(close_seat(&mut env, 0, 0, dest0), "SeatInUse");
    let k = env.traders[0].0.insecure_clone();
    let ix = Instruction::new_with_bytes(
        unsettled::id(),
        &unsettled::instruction::CancelOrder { slot: 0, order_id: 0 }.data(),
        trade_accounts(&env, k.pubkey()),
    );
    send(&mut env.svm, ix, &k).unwrap();
    expect_err(close_seat(&mut env, 2, 0, dest0), "SeatInUse");
    // ...until it has gone a week without a fill: parking $10.01 doesn't hold a seat.
    set_time(&mut env.svm, NOW + SEAT_IDLE_SECS - 1);
    expect_err(close_seat(&mut env, 2, 0, dest0), "SeatInUse");
    set_time(&mut env.svm, NOW + SEAT_IDLE_SECS);
    close_seat(&mut env, 2, 0, dest0).unwrap();
    assert_eq!(token_balance(&env.svm, dest0), 1_000 * USD);

    // The owner can always close their own flat seat, whatever it holds.
    deposit(&mut env, 2, 20);
    let dest2 = env.traders[2].1;
    close_seat(&mut env, 2, 2, dest2).unwrap();
    assert_eq!(token_balance(&env.svm, dest2), 1_000 * USD);

    let p = perp(&env);
    assert_eq!(p.trader_count, 0);
    assert_solvent(&env);
}
