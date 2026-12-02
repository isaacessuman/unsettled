//! The FEAR30 perp engine: order matching, margin, funding and liquidation.
//!
//! Pure functions over the zero-copy `Perp` account so they are unit-testable
//! off-chain and the instructions stay thin.
//!
//! Accounting: each trader holds `collateral` and, while a position is open,
//! a `quote` balance (−Σ signed qty × price × LOT). Value of the position at
//! index price I is `position × I × LOT + quote`. Every fill moves exactly
//! the same amount of quote between two traders, so the book is zero-sum by
//! construction; `quote` folds into `collateral` whenever a position closes.
//!
//! Risk is always measured at the FEAR30 **EMA** (15-min half-life), never the
//! raw reading, so a short burst of ladder buying cannot trigger liquidations.
use anchor_lang::prelude::*;
use bytemuck::Zeroable;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{Order, Perp, Trader},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, AnchorSerialize, AnchorDeserialize)]
pub enum OrderSide {
    Bid,
    Ask,
}

/// Index inputs for one instruction.
#[derive(Clone, Copy, Debug)]
pub struct RiskCtx {
    /// FEAR30 EMA in bps.
    pub index_bps: i128,
    /// True when FEAR30 has not been updated recently: reduce-only mode.
    pub stale: bool,
    /// Ladder pool depth behind the index (micro-USDC).
    pub depth_micro: u64,
    pub now: i64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PlaceResult {
    pub filled: u64,
    pub rested: u64,
    pub order_id: u64,
    pub fee: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LiqResult {
    pub contracts: i64,
    pub fee: i64,
    pub insurance_used: i64,
    pub bad_debt: i64,
}

pub fn notional(qty: i128, price_bps: i128) -> i128 {
    qty * price_bps * LOT_MICRO_PER_BP
}

fn ceil_div(a: i128, b: i128) -> i128 {
    debug_assert!(b > 0);
    if a >= 0 {
        (a + b - 1) / b
    } else {
        -((-a) / b)
    }
}

fn to_i64(v: i128) -> Result<i64> {
    i64::try_from(v).map_err(|_| error!(ErrorCode::MathOverflow))
}

/// Long open interest allowed by ladder depth: notional ≤ depth × oi_depth_bps.
pub fn oi_cap(depth_micro: u64, index_bps: i128, oi_depth_bps: u32, hard_cap: u64) -> u64 {
    if index_bps <= 0 {
        return 0;
    }
    let by_depth = depth_micro as i128 * oi_depth_bps as i128 / BPS / (index_bps * LOT_MICRO_PER_BP);
    (by_depth.max(0) as u64).min(hard_cap)
}

/// Unit tests below were written with 1-lot books; the deployed program (and the
/// LiteSVM tests, which run it) use the real minimum.
#[cfg(not(test))]
const REST_MIN: u64 = MIN_RESTING_QTY;
#[cfg(test)]
const REST_MIN: u64 = 1;

/// Whether an unfilled remainder goes on the book.
pub fn rests(remaining: u64, ioc: bool, min: u64) -> bool {
    remaining > 0 && !ioc && remaining >= min
}

impl Perp {
    pub fn trader(&self, slot: u16) -> Result<&Trader> {
        let t = self.traders.get(slot as usize).ok_or(ErrorCode::InvalidTraderSlot)?;
        require!(t.owner != Pubkey::default(), ErrorCode::InvalidTraderSlot);
        Ok(t)
    }

    /// Mid of the book if both sides exist, else the index; clamped to index ± 5%.
    /// (Not the last trade: a 1-lot wash trade would set it for free.)
    pub fn mark_bps(&self, index_bps: i128) -> i128 {
        let best_bid = self.bids.iter().filter(|o| o.id != 0).map(|o| o.price_bps).max();
        let best_ask = self.asks.iter().filter(|o| o.id != 0).map(|o| o.price_bps).min();
        let raw = match (best_bid, best_ask) {
            (Some(b), Some(a)) => (b as i128 + a as i128) / 2,
            _ => index_bps,
        };
        let band = index_bps * MARK_BAND_BPS / BPS;
        raw.clamp(index_bps - band, index_bps + band)
    }

    /// Accrues funding since the last call. Longs pay shorts when mark > index.
    pub fn accrue_funding(&mut self, risk: &RiskCtx) {
        let dt = (risk.now - self.last_funding_ts).clamp(0, MAX_FUNDING_STEP_SECS) as i128;
        if !risk.stale && dt > 0 && self.last_funding_ts > 0 {
            let premium = self.mark_bps(risk.index_bps) - risk.index_bps;
            let delta = premium * LOT_MICRO_PER_BP * FUNDING_SCALE * dt / FUNDING_PERIOD_SECS;
            self.cum_funding = self.cum_funding.saturating_add(delta as i64);
        }
        self.last_funding_ts = risk.now;
    }

    /// Funding a trader owes (positive) or is owed (negative) but has not
    /// settled yet, in micro-USDC. Rounds in the vault's favour.
    pub fn pending_funding(&self, slot: usize) -> i128 {
        let t = &self.traders[slot];
        let owed = t.position as i128 * (self.cum_funding as i128 - t.funding_snapshot as i128);
        if owed > 0 {
            ceil_div(owed, FUNDING_SCALE)
        } else {
            -((-owed) / FUNDING_SCALE)
        }
    }

    /// Applies accrued funding to one trader.
    pub fn settle_funding(&mut self, slot: usize) {
        let micro = self.pending_funding(slot);
        let cum = self.cum_funding;
        let t = &mut self.traders[slot];
        t.collateral = t.collateral.saturating_sub(micro as i64);
        t.funding_snapshot = cum;
    }

    pub fn equity(&self, slot: usize, index_bps: i128) -> i128 {
        let t = &self.traders[slot];
        t.collateral as i128 + t.quote as i128 + notional(t.position as i128, index_bps)
    }

    /// Worst-case absolute position if every resting order filled.
    fn worst_position(t: &Trader) -> i128 {
        let p = t.position as i128;
        (p + t.open_bids as i128).abs().max((p - t.open_asks as i128).abs())
    }

    /// Loss a trader would book instantly if resting orders filled at their
    /// own (worse-than-index) prices.
    fn open_order_loss(&self, slot: usize, index_bps: i128) -> i128 {
        let s = slot as u16;
        let bids = self.bids.iter().filter(|o| o.id != 0 && o.trader == s);
        let asks = self.asks.iter().filter(|o| o.id != 0 && o.trader == s);
        bids.map(|o| notional(o.qty as i128, (o.price_bps as i128 - index_bps).max(0))).sum::<i128>()
            + asks.map(|o| notional(o.qty as i128, (index_bps - o.price_bps as i128).max(0))).sum::<i128>()
    }

    pub fn initial_margin(&self, slot: usize, index_bps: i128) -> i128 {
        let t = &self.traders[slot];
        ceil_div(notional(Self::worst_position(t), index_bps) * self.im_bps as i128, BPS) + self.open_order_loss(slot, index_bps)
    }

    pub fn maintenance_margin(&self, slot: usize, index_bps: i128) -> i128 {
        let t = &self.traders[slot];
        ceil_div(notional((t.position as i128).abs(), index_bps) * self.mm_bps as i128, BPS)
    }

    /// What the trader may withdraw: unrealised gains are not withdrawable
    /// until the position is closed.
    pub fn free_collateral(&self, slot: usize, index_bps: i128) -> i128 {
        let eq = self.equity(slot, index_bps);
        eq.min(self.traders[slot].collateral as i128) - self.initial_margin(slot, index_bps)
    }

    /// Would maker `m` still meet maintenance margin after a fill of `signed` (its own
    /// signed qty) at `px`? Resting orders are only margined when placed, so a stale order
    /// whose owner has since lost money must not fill into a deficit others would pay for.
    fn maker_can_fill(&self, m: usize, signed: i128, px: i128, ix: i128) -> bool {
        let pos = self.traders[m].position as i128 + signed;
        let eq = self.equity(m, ix) + notional(signed, ix - px);
        eq >= ceil_div(notional(pos.abs(), ix) * self.mm_bps as i128, BPS)
    }

    fn apply_trade(&mut self, slot: usize, signed_qty: i128, price_bps: i128) -> Result<()> {
        let t = &mut self.traders[slot];
        let old = t.position as i128;
        let new = old + signed_qty;
        t.position = to_i64(new)?;
        t.quote = to_i64(t.quote as i128 - notional(signed_qty, price_bps))?;
        if new == 0 {
            t.collateral = to_i64(t.collateral as i128 + t.quote as i128)?;
            t.quote = 0;
        }
        if new == 0 || (old != 0 && (new > 0) != (old > 0)) {
            // Triggers belong to the position they were set on.
            t.tp_bps = 0;
            t.sl_bps = 0;
        }
        let oi = self.open_interest as i128 + new.max(0) - old.max(0);
        self.open_interest = u64::try_from(oi).map_err(|_| error!(ErrorCode::MathOverflow))?;
        Ok(())
    }

    fn remove_order(&mut self, side: OrderSide, idx: usize) {
        let o = match side {
            OrderSide::Bid => &mut self.bids[idx],
            OrderSide::Ask => &mut self.asks[idx],
        };
        let (trader, qty) = (o.trader as usize, o.qty);
        *o = Order { id: 0, qty: 0, price_bps: 0, trader: 0, _pad: [0; 2] };
        let t = &mut self.traders[trader];
        match side {
            OrderSide::Bid => t.open_bids -= qty,
            OrderSide::Ask => t.open_asks -= qty,
        }
    }

    /// Best resting order on `side` that crosses `limit`: price, then time priority.
    fn best(&self, side: OrderSide, limit: u32) -> Option<usize> {
        let book = match side {
            OrderSide::Bid => &self.bids,
            OrderSide::Ask => &self.asks,
        };
        book.iter()
            .enumerate()
            .filter(|(_, o)| o.id != 0)
            .filter(|(_, o)| match side {
                OrderSide::Bid => o.price_bps >= limit,
                OrderSide::Ask => o.price_bps <= limit,
            })
            .min_by_key(|(_, o)| match side {
                OrderSide::Bid => (u32::MAX - o.price_bps, o.id),
                OrderSide::Ask => (o.price_bps, o.id),
            })
            .map(|(i, _)| i)
    }

    /// Places a limit order for `slot`: matches against resting orders at the
    /// maker's price, then rests any remainder unless `ioc`.
    pub fn place_order(&mut self, slot: u16, side: OrderSide, price_bps: u32, qty: u64, ioc: bool, risk: &RiskCtx) -> Result<PlaceResult> {
        let s = slot as usize;
        self.trader(slot)?;
        require!(qty > 0 && price_bps > 0, ErrorCode::InvalidOrder);
        let band = risk.index_bps * ORDER_BAND_BPS / BPS;
        require!(
            (price_bps as i128) >= risk.index_bps - band && (price_bps as i128) <= risk.index_bps + band,
            ErrorCode::PriceOutsideBand
        );
        self.accrue_funding(risk);
        self.settle_funding(s);

        let pos_before = self.traders[s].position as i128;
        let worst_before = Self::worst_position(&self.traders[s]);
        if risk.stale {
            // Oracle-free exit: closing is always possible, opening is not.
            let reduces = match side {
                OrderSide::Bid => pos_before < 0 && (qty as i128) <= -pos_before,
                OrderSide::Ask => pos_before > 0 && (qty as i128) <= pos_before,
            };
            require!(reduces && ioc, ErrorCode::ReduceOnly);
        }
        let oi_before = self.open_interest;
        let maker_side = match side {
            OrderSide::Bid => OrderSide::Ask,
            OrderSide::Ask => OrderSide::Bid,
        };
        let sign: i128 = if side == OrderSide::Bid { 1 } else { -1 };
        let mut remaining = qty;
        let mut out = PlaceResult::default();
        let mut fee_total: i128 = 0;

        for _ in 0..MAX_FILLS {
            if remaining == 0 {
                break;
            }
            let Some(i) = self.best(maker_side, price_bps) else { break };
            let maker = match maker_side {
                OrderSide::Bid => self.bids[i],
                OrderSide::Ask => self.asks[i],
            };
            if maker.trader == slot {
                // Self-trade prevention: the resting order is cancelled.
                self.remove_order(maker_side, i);
                continue;
            }
            let fill = remaining.min(maker.qty);
            let px = maker.price_bps as i128;
            let m = maker.trader as usize;
            self.settle_funding(m);
            if !self.maker_can_fill(m, -sign * fill as i128, px, risk.index_bps) {
                // Under-margined maker: its order is cancelled instead of filled.
                self.remove_order(maker_side, i);
                continue;
            }
            self.traders[m].last_active_ts = risk.now;
            self.apply_trade(s, sign * fill as i128, px)?;
            self.apply_trade(m, -sign * fill as i128, px)?;
            let book_order = match maker_side {
                OrderSide::Bid => &mut self.bids[i],
                OrderSide::Ask => &mut self.asks[i],
            };
            book_order.qty -= fill;
            // What's left of the maker order leaves the book if it's below the resting
            // minimum, so partial fills can't fill the book with dust.
            let left = book_order.qty;
            let emptied = left < REST_MIN;
            let released = fill + if emptied { left } else { 0 };
            match maker_side {
                OrderSide::Bid => self.traders[m].open_bids -= released,
                OrderSide::Ask => self.traders[m].open_asks -= released,
            }
            if emptied {
                *book_order = Order { id: 0, qty: 0, price_bps: 0, trader: 0, _pad: [0; 2] };
            }
            fee_total += ceil_div(notional(fill as i128, px) * self.taker_fee_bps as i128, BPS);
            self.last_trade_bps = maker.price_bps;
            remaining -= fill;
            out.filled += fill;
        }

        if out.filled > 0 {
            self.traders[s].last_active_ts = risk.now;
        }
        if fee_total > 0 {
            let t = &mut self.traders[s];
            t.collateral = to_i64(t.collateral as i128 - fee_total)?;
            let to_insurance = fee_total / 2;
            self.insurance = to_i64(self.insurance as i128 + to_insurance)?;
            self.protocol_fees = to_i64(self.protocol_fees as i128 + fee_total - to_insurance)?;
            out.fee = fee_total as i64;
        }

        // A limit order that fills nothing and is too small to rest is an error, not a no-op.
        require!(ioc || out.filled > 0 || remaining == 0 || remaining >= REST_MIN, ErrorCode::OrderTooSmall);
        // Remainders too small to rest are dropped, like an IOC (see MIN_RESTING_QTY).
        if rests(remaining, ioc, REST_MIN) {
            let book = match side {
                OrderSide::Bid => &mut self.bids,
                OrderSide::Ask => &mut self.asks,
            };
            let free = book.iter().position(|o| o.id == 0).ok_or(ErrorCode::BookFull)?;
            self.next_order_id += 1;
            let id = self.next_order_id;
            book[free] = Order { id, qty: remaining, price_bps, trader: slot, _pad: [0; 2] };
            match side {
                OrderSide::Bid => self.traders[s].open_bids += remaining,
                OrderSide::Ask => self.traders[s].open_asks += remaining,
            }
            out.rested = remaining;
            out.order_id = id;
        }

        if risk.stale {
            // Exiting without an oracle must not leave a deficit: a trader can't dump into a
            // far-off bid (say a colluder's) and hand the loss to insurance.
            require!(self.equity(s, risk.index_bps) >= 0, ErrorCode::InsufficientMargin);
        } else {
            let ix = risk.index_bps;
            let t = &self.traders[s];
            let worst = Self::worst_position(t);
            let pos_after = t.position as i128;
            // Over the cap is fine only if this order shrinks the worst case (e.g. after the cap was lowered).
            require!(worst <= self.max_position as i128 || worst < worst_before, ErrorCode::PositionTooLarge);
            // An order that only shrinks the position (no flip, no extra worst-case exposure)
            // needs non-negative equity, not initial margin, so an account near maintenance
            // can still cut its risk instead of waiting to be liquidated.
            let reducing = worst <= worst_before
                && pos_after.abs() < pos_before.abs()
                && (pos_after == 0 || (pos_after > 0) == (pos_before > 0));
            let need = if reducing { self.open_order_loss(s, ix) } else { self.initial_margin(s, ix) };
            require!(self.equity(s, ix) >= need, ErrorCode::InsufficientMargin);
            if self.open_interest > oi_before {
                let cap = oi_cap(risk.depth_micro, risk.index_bps, self.oi_depth_bps, self.max_open_interest);
                require!(self.open_interest <= cap, ErrorCode::OpenInterestCap);
            }
        }
        Ok(out)
    }

    /// Sets take-profit / stop-loss levels (FEAR30 EMA, bps; 0 = off) for the open position.
    pub fn set_triggers(&mut self, slot: u16, tp_bps: u32, sl_bps: u32, risk: &RiskCtx) -> Result<()> {
        self.trader(slot)?;
        let t = &mut self.traders[slot as usize];
        require!(t.position != 0, ErrorCode::NoPosition);
        let long = t.position > 0;
        let (tp, sl, ix) = (tp_bps as i128, sl_bps as i128, risk.index_bps);
        require!(tp_bps == 0 || (if long { tp > ix } else { tp < ix }), ErrorCode::InvalidTrigger);
        require!(sl_bps == 0 || (if long { sl < ix } else { sl > ix }), ErrorCode::InvalidTrigger);
        t.tp_bps = tp_bps;
        t.sl_bps = sl_bps;
        Ok(())
    }

    /// True when the EMA has reached the position's take-profit or stop-loss.
    pub fn triggered(&self, slot: usize, index_bps: i128) -> bool {
        let t = &self.traders[slot];
        let (tp, sl) = (t.tp_bps as i128, t.sl_bps as i128);
        match t.position {
            p if p > 0 => (tp > 0 && index_bps >= tp) || (sl > 0 && index_bps <= sl),
            p if p < 0 => (tp > 0 && index_bps <= tp) || (sl > 0 && index_bps >= sl),
            _ => false,
        }
    }

    /// Permissionless: closes a triggered position with an IOC against the book,
    /// accepting up to `TRIGGER_SLIPPAGE_BPS` from the index. A partial fill
    /// keeps the triggers for the rest.
    pub fn execute_trigger(&mut self, slot: u16, risk: &RiskCtx) -> Result<PlaceResult> {
        require!(!risk.stale, ErrorCode::IndexStale);
        self.trader(slot)?;
        let s = slot as usize;
        let pos = self.traders[s].position as i128;
        require!(pos != 0 && self.triggered(s, risk.index_bps), ErrorCode::NotTriggered);
        let ix = risk.index_bps;
        let slip = (ix * TRIGGER_SLIPPAGE_BPS / BPS).min(ix * ORDER_BAND_BPS / BPS - 1);
        let (side, px) = if pos > 0 { (OrderSide::Ask, ix - slip) } else { (OrderSide::Bid, ix + slip) };
        let r = self.place_order(slot, side, px as u32, pos.unsigned_abs() as u64, true, risk)?;
        require!(r.filled > 0, ErrorCode::NoLiquidity);
        Ok(r)
    }

    pub fn cancel_order(&mut self, slot: u16, order_id: u64) -> Result<()> {
        if let Some(i) = self.bids.iter().position(|o| o.id == order_id && o.id != 0 && o.trader == slot) {
            self.remove_order(OrderSide::Bid, i);
            return Ok(());
        }
        if let Some(i) = self.asks.iter().position(|o| o.id == order_id && o.id != 0 && o.trader == slot) {
            self.remove_order(OrderSide::Ask, i);
            return Ok(());
        }
        err!(ErrorCode::OrderNotFound)
    }

    pub fn cancel_all(&mut self, slot: u16) {
        for i in 0..MAX_ORDERS {
            if self.bids[i].id != 0 && self.bids[i].trader == slot {
                self.remove_order(OrderSide::Bid, i);
            }
            if self.asks[i].id != 0 && self.asks[i].trader == slot {
                self.remove_order(OrderSide::Ask, i);
            }
        }
    }

    /// Takeover liquidation at the index EMA. The liquidator takes just enough of the
    /// position to bring the account back to initial margin (all of it if what would
    /// remain is under `LIQ_MIN_REMAINING_MICRO` or no partial amount suffices) and earns
    /// half the liquidation fee on that part; the other half goes to insurance. A negative
    /// balance left after a full takeover is covered by insurance, then bad debt.
    pub fn liquidate(&mut self, target: u16, liquidator: u16, risk: &RiskCtx) -> Result<LiqResult> {
        require!(!risk.stale, ErrorCode::IndexStale);
        require!(target != liquidator, ErrorCode::InvalidTraderSlot);
        self.trader(target)?;
        self.trader(liquidator)?;
        let (ti, li) = (target as usize, liquidator as usize);
        self.accrue_funding(risk);
        self.settle_funding(ti);
        self.settle_funding(li);
        let pos = self.traders[ti].position as i128;
        // A flat account left with a negative balance (a maker filled while underwater, or
        // funding) is written off against insurance, then bad debt, so claims stay honest.
        if pos == 0 {
            let c = self.traders[ti].collateral + self.traders[ti].quote;
            require!(c < 0, ErrorCode::NotLiquidatable);
            self.cancel_all(target);
            let deficit = -c;
            let insurance_used = deficit.min(self.insurance.max(0));
            self.insurance -= insurance_used;
            let bad = deficit - insurance_used;
            self.bad_debt += bad;
            // The seat is freed too: its owner doesn't keep a seat whose debt others paid.
            self.traders[ti] = Trader::zeroed();
            self.trader_count = self.trader_count.saturating_sub(1);
            return Ok(LiqResult { contracts: 0, fee: 0, insurance_used, bad_debt: bad });
        }
        require!(self.equity(ti, risk.index_bps) < self.maintenance_margin(ti, risk.index_bps), ErrorCode::NotLiquidatable);

        self.cancel_all(target);
        let ix = risk.index_bps;
        let size = pos.abs();
        let (liq_bps, im_bps) = (self.liq_fee_bps as i128, self.im_bps as i128);
        let fee_for = |q: i128| ceil_div(notional(q, ix) * liq_bps, BPS);
        let im_for = |q: i128| ceil_div(notional(q, ix) * im_bps, BPS);
        // Trading at the index doesn't change equity, only the fee does; IM shrinks with
        // the position. Since liq_fee < mm < im, the condition is monotonic in q.
        let eq = self.equity(ti, ix);
        let restores = |q: i128| eq - fee_for(q) >= im_for(size - q);
        let mut q = size;
        if eq > 0 && restores(size) {
            let (mut lo, mut hi) = (1i128, size);
            while lo < hi {
                let mid = (lo + hi) / 2;
                if restores(mid) {
                    hi = mid;
                } else {
                    lo = mid + 1;
                }
            }
            if notional(size - lo, ix) >= LIQ_MIN_REMAINING_MICRO {
                q = lo;
            }
        }
        let signed = pos.signum() * q;
        self.apply_trade(ti, -signed, ix)?;
        self.apply_trade(li, signed, ix)?;
        self.traders[ti].last_active_ts = risk.now;
        self.traders[li].last_active_ts = risk.now;
        let full = q == size;

        // The account pays the fee from what it still has. The liquidator always earns half
        // the full fee (from insurance if the account is short), so underwater accounts still
        // get liquidated before they sink further.
        let full_fee = fee_for(q);
        let can_pay = if full { self.traders[ti].collateral as i128 } else { self.equity(ti, ix) };
        let fee = full_fee.min(can_pay.max(0));
        self.traders[ti].collateral = to_i64(self.traders[ti].collateral as i128 - fee)?;
        self.insurance = to_i64(self.insurance as i128 + fee)?;
        let to_liquidator = (full_fee / 2).min((self.insurance as i128).max(0));
        self.insurance = to_i64(self.insurance as i128 - to_liquidator)?;
        self.traders[li].collateral = to_i64(self.traders[li].collateral as i128 + to_liquidator)?;

        let mut insurance_used = 0i64;
        let mut bad = 0i64;
        let c = self.traders[ti].collateral;
        if full && c < 0 {
            let deficit = -c;
            insurance_used = deficit.min(self.insurance.max(0));
            self.insurance -= insurance_used;
            bad = deficit - insurance_used;
            self.bad_debt += bad;
            self.traders[ti].collateral = 0;
        }

        // No position cap for the liquidator: lowering max_position (even to 0) must never
        // freeze liquidations. Initial margin still bounds what a liquidator can take on.
        require!(self.equity(li, risk.index_bps) >= self.initial_margin(li, risk.index_bps), ErrorCode::InsufficientMargin);
        Ok(LiqResult { contracts: signed as i64, fee: fee as i64, insurance_used, bad_debt: bad })
    }

    /// Everything the vault owes: trader balances (with open-trade quote and
    /// unsettled funding), insurance and protocol fees.
    /// Invariant: vault + bad_debt ≥ claims.
    pub fn claims(&self) -> i128 {
        (0..MAX_TRADERS)
            .map(|i| {
                let t = &self.traders[i];
                t.collateral as i128 + t.quote as i128 - self.pending_funding(i)
            })
            .sum::<i128>()
            + self.insurance as i128
            + self.protocol_fees as i128
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytemuck::Zeroable;

    const I: i128 = 8_000; // FEAR30 EMA = 80.00%

    fn risk(now: i64) -> RiskCtx {
        RiskCtx { index_bps: I, stale: false, depth_micro: 1_000_000 * 1_000_000, now }
    }

    fn perp(n: usize) -> Box<Perp> {
        let mut p: Box<Perp> = Box::new(Perp::zeroed());
        p.im_bps = 3_334;
        p.mm_bps = 2_000;
        p.taker_fee_bps = 10;
        p.liq_fee_bps = 100;
        p.oi_depth_bps = 10_000;
        p.max_position = 1_000;
        p.max_open_interest = 10_000;
        for i in 0..n {
            p.traders[i].owner = Pubkey::new_unique();
            p.traders[i].collateral = 100_000_000; // $100
        }
        p.trader_count = n as u16;
        p
    }

    /// Runs `f` like a transaction: state is rolled back if it fails.
    fn tx<T>(p: &mut Perp, f: impl FnOnce(&mut Perp) -> Result<T>) -> Result<T> {
        let snapshot = *p;
        let r = f(p);
        if r.is_err() {
            *p = snapshot;
        }
        r
    }

    fn check_invariants(p: &Perp, deposits: i128) {
        assert_eq!(p.traders.iter().map(|t| t.position as i128).sum::<i128>(), 0, "positions net to zero");
        assert_eq!(p.open_interest as i128, p.traders.iter().map(|t| (t.position as i128).max(0)).sum::<i128>());
        for (i, t) in p.traders.iter().enumerate() {
            let b: u64 = p.bids.iter().filter(|o| o.id != 0 && o.trader as usize == i).map(|o| o.qty).sum();
            let a: u64 = p.asks.iter().filter(|o| o.id != 0 && o.trader as usize == i).map(|o| o.qty).sum();
            assert_eq!((t.open_bids, t.open_asks), (b, a), "open order totals for {i}");
            if t.position == 0 {
                assert_eq!(t.quote, 0);
                assert_eq!((t.tp_bps, t.sl_bps), (0, 0), "triggers cleared when flat");
            }
        }
        // Funding rounds in the vault's favour, so claims never exceed deposits + bad debt.
        assert!(p.claims() <= deposits + p.bad_debt as i128, "claims {} > deposits {}", p.claims(), deposits);
    }

    #[test]
    fn take_profit_and_stop_loss() {
        let mut p = perp(3);
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 10, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 10, true, &risk(2))).unwrap();
        // Long 10: TP must be above the index, SL below.
        assert!(tx(&mut p, |p| p.set_triggers(0, 7_900, 0, &risk(3))).is_err());
        assert!(tx(&mut p, |p| p.set_triggers(0, 0, 8_100, &risk(3))).is_err());
        assert!(tx(&mut p, |p| p.set_triggers(2, 8_500, 0, &risk(3))).is_err(), "no position");
        tx(&mut p, |p| p.set_triggers(0, 8_500, 7_500, &risk(3))).unwrap();
        assert!(!p.triggered(0, I));
        assert!(tx(&mut p, |p| p.execute_trigger(0, &risk(4))).is_err(), "not reached");

        // Index falls to the stop: anyone can close it against resting bids.
        let low = RiskCtx { index_bps: 7_400, ..risk(5) };
        tx(&mut p, |p| p.place_order(2, OrderSide::Bid, 7_300, 4, false, &low)).unwrap();
        tx(&mut p, |p| p.place_order(2, OrderSide::Bid, 6_000, 50, false, &low)).unwrap();
        let r = tx(&mut p, |p| p.execute_trigger(0, &low)).unwrap();
        assert_eq!(r.filled, 4, "only liquidity within 5% of the index");
        assert_eq!(p.traders[0].position, 6);
        assert_eq!((p.traders[0].tp_bps, p.traders[0].sl_bps), (8_500, 7_500), "partial fill keeps triggers");
        tx(&mut p, |p| p.place_order(2, OrderSide::Bid, 7_200, 10, false, &low)).unwrap();
        tx(&mut p, |p| p.execute_trigger(0, &low)).unwrap();
        assert_eq!(p.traders[0].position, 0);
        assert_eq!((p.traders[0].tp_bps, p.traders[0].sl_bps), (0, 0), "cleared when flat");
        assert!(tx(&mut p, |p| p.execute_trigger(0, &low)).is_err());
    }

    #[test]
    fn triggers_clear_when_position_flips() {
        let mut p = perp(2);
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 30, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 10, true, &risk(2))).unwrap();
        tx(&mut p, |p| p.set_triggers(0, 9_000, 7_000, &risk(3))).unwrap();
        tx(&mut p, |p| p.place_order(1, OrderSide::Bid, 8_000, 30, false, &risk(4))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Ask, 8_000, 25, true, &risk(5))).unwrap();
        assert_eq!(p.traders[0].position, -15);
        assert_eq!((p.traders[0].tp_bps, p.traders[0].sl_bps), (0, 0));
    }

    #[test]
    fn match_at_maker_price_with_priority() {
        let mut p = perp(4);
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_100, 5, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(2, OrderSide::Ask, 8_050, 5, false, &risk(2))).unwrap();
        tx(&mut p, |p| p.place_order(3, OrderSide::Ask, 8_050, 5, false, &risk(3))).unwrap();
        let r = tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_100, 12, false, &risk(4))).unwrap();
        assert_eq!(r.filled, 12);
        // Best price first, then time priority: trader 2 (5) → trader 3 (5) → trader 1 (2).
        assert_eq!(p.traders[2].position, -5);
        assert_eq!(p.traders[3].position, -5);
        assert_eq!(p.traders[1].position, -2);
        assert_eq!(p.traders[0].position, 12);
        assert_eq!(p.traders[1].open_asks, 3);
        assert_eq!(p.last_trade_bps, 8_100);
        assert_eq!(p.open_interest, 12);
        let cost = notional(10, 8_050) + notional(2, 8_100);
        assert_eq!(p.traders[0].quote as i128, -cost);
        assert_eq!(r.fee as i128, ceil_div(notional(10, 8_050) * 10, BPS) + ceil_div(notional(2, 8_100) * 10, BPS));
        check_invariants(&p, 400_000_000);
    }

    #[test]
    fn closing_folds_pnl_into_collateral() {
        let mut p = perp(2);
        p.taker_fee_bps = 0;
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 10, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 10, false, &risk(1))).unwrap();
        // Vol rises to 90%: the long closes at 9_000 against trader 1's bid.
        let r9 = RiskCtx { index_bps: 9_000, ..risk(1) };
        tx(&mut p, |p| p.place_order(1, OrderSide::Bid, 9_000, 10, false, &r9)).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Ask, 9_000, 10, false, &r9)).unwrap();
        let gain = notional(10, 1_000); // $10
        assert_eq!(p.traders[0].collateral as i128, 100_000_000 + gain);
        assert_eq!(p.traders[1].collateral as i128, 100_000_000 - gain);
        assert_eq!((p.traders[0].quote, p.traders[1].quote, p.open_interest), (0, 0, 0));
        check_invariants(&p, 200_000_000);
    }

    #[test]
    fn enforces_leverage_position_cap_band_and_self_trade() {
        let mut p = perp(3);
        // $100 at 3x ≈ $300 notional ≈ 374 contracts at 80%.
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 900, false, &risk(1))).unwrap_err();
        p.traders[1].collateral = 1_000_000_000;
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 900, false, &risk(1))).unwrap();
        let e = tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 400, true, &risk(2))).unwrap_err();
        assert_eq!(e, ErrorCode::InsufficientMargin.into());
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 350, true, &risk(2))).unwrap();
        p.max_position = 100;
        let e = tx(&mut p, |p| p.place_order(2, OrderSide::Bid, 8_000, 101, true, &risk(3))).unwrap_err();
        assert_eq!(e, ErrorCode::PositionTooLarge.into());
        let e = tx(&mut p, |p| p.place_order(2, OrderSide::Bid, 13_000, 1, false, &risk(3))).unwrap_err();
        assert_eq!(e, ErrorCode::PriceOutsideBand.into());
        // Self-trade: trader 1 bidding into its own ask cancels the ask instead.
        p.max_position = 1_000;
        let before = p.traders[1].open_asks;
        tx(&mut p, |p| p.place_order(1, OrderSide::Bid, 8_000, 1, true, &risk(4))).unwrap();
        assert_eq!(p.traders[1].open_asks, 0);
        assert!(before > 0);
        check_invariants(&p, 1_200_000_000);
    }

    #[test]
    fn funding_flows_from_longs_to_shorts_when_mark_above_index() {
        let mut p = perp(3);
        p.taker_fee_bps = 0;
        p.last_funding_ts = 1;
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_800, 10, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_800, 10, false, &risk(1))).unwrap();
        // Book empty: the mark is the index (a last trade is free to fake), so no funding.
        p.accrue_funding(&risk(1_801));
        assert_eq!(p.cum_funding, 0);
        // Quotes around 8_800 → mid 8_800, clamped to index + 5% = 8_400, for one hour.
        tx(&mut p, |p| p.place_order(2, OrderSide::Bid, 8_750, 5, false, &risk(1_801))).unwrap();
        tx(&mut p, |p| p.place_order(2, OrderSide::Ask, 8_850, 5, false, &risk(1_801))).unwrap();
        p.accrue_funding(&risk(5_401));
        p.settle_funding(0);
        p.settle_funding(1);
        let hourly = notional(10, 400) / 24; // gap closes over a day
        assert!((100_000_000 - p.traders[0].collateral as i128 - hourly).abs() <= 1);
        assert!((p.traders[1].collateral as i128 - 100_000_000 - hourly).abs() <= 1);
        check_invariants(&p, 300_000_000);
    }

    #[test]
    fn liquidation_takeover_and_insurance() {
        let mut p = perp(3);
        p.taker_fee_bps = 0;
        p.insurance = 1_000_000;
        p.traders[2].collateral = 1_000_000_000;
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 300, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 300, false, &risk(1))).unwrap();
        // Healthy at 80%: not liquidatable.
        assert_eq!(tx(&mut p, |p| p.liquidate(0, 2, &risk(1))).unwrap_err(), ErrorCode::NotLiquidatable.into());
        // FEAR30 EMA drops to 50%: the long has lost 300 × 3000 × 100 = $90 of $100.
        let r = RiskCtx { index_bps: 5_000, ..risk(1) }; // same second: no funding accrues
        assert!(p.equity(0, 5_000) < p.maintenance_margin(0, 5_000));
        let out = tx(&mut p, |p| p.liquidate(0, 2, &r)).unwrap();
        assert_eq!(out.contracts, 300);
        assert_eq!(p.traders[0].position, 0);
        assert_eq!(p.traders[2].position, 300);
        assert_eq!(p.traders[0].collateral as i128, 100_000_000 - notional(300, 3_000) - out.fee as i128);
        assert_eq!(out.bad_debt, 0);
        check_invariants(&p, 1_200_000_000 + 1_000_000);

        // A gap through zero equity: insurance pays, then bad debt is recorded.
        let mut p = perp(3);
        p.taker_fee_bps = 0;
        p.insurance = 1_000_000;
        p.traders[2].collateral = 1_000_000_000;
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 300, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 300, false, &risk(1))).unwrap();
        let r = RiskCtx { index_bps: 4_000, ..risk(1) };
        let liq_before = p.traders[2].collateral;
        let out = tx(&mut p, |p| p.liquidate(0, 2, &r)).unwrap();
        assert_eq!(p.traders[0].collateral, 0);
        // The account can't pay its fee, so insurance pays the liquidator half the full fee
        // (1% of $120 notional = $1.20 → $0.60) and the rest of insurance covers the deficit.
        assert_eq!(out.fee, 0);
        assert_eq!(p.traders[2].collateral - liq_before, 600_000);
        assert_eq!(out.insurance_used, 400_000);
        assert!(out.bad_debt > 0);
        assert_eq!(p.insurance, 0);
        check_invariants(&p, 1_200_000_000 + 1_000_000);
    }

    #[test]
    fn partial_liquidation_restores_initial_margin() {
        let mut p = perp(3);
        p.taker_fee_bps = 0;
        p.max_position = 2_000;
        p.traders[0].collateral = 300_000_000;
        p.traders[1].collateral = 1_000_000_000;
        p.traders[2].collateral = 1_000_000_000;
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 1_000, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 1_000, true, &risk(1))).unwrap();
        // EMA 60%: equity $100 < MM $120 on $600 notional.
        let r = RiskCtx { index_bps: 6_000, ..risk(1) };
        assert!(p.equity(0, 6_000) < p.maintenance_margin(0, 6_000));
        let out = tx(&mut p, |p| p.liquidate(0, 2, &r)).unwrap();
        // Just enough is taken to restore IM: 100 − 0.006q ≥ 0.20004(1000 − q) → q = 516.
        assert_eq!(out.contracts, 516);
        assert_eq!((p.traders[0].position, p.traders[2].position), (484, 516));
        assert!(p.equity(0, 6_000) >= p.initial_margin(0, 6_000));
        assert_eq!(out.bad_debt, 0);
        assert_eq!(tx(&mut p, |p| p.liquidate(0, 2, &r)).unwrap_err(), ErrorCode::NotLiquidatable.into());
        check_invariants(&p, 2_300_000_000);
    }

    #[test]
    fn reducing_orders_need_only_non_negative_equity() {
        let mut p = perp(3);
        p.taker_fee_bps = 0;
        p.traders[1].collateral = 1_000_000_000;
        p.traders[2].collateral = 1_000_000_000;
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 300, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 300, true, &risk(1))).unwrap();
        // EMA 68%: equity $64, IM $68.02, MM $40.80: below IM but not liquidatable.
        let r = RiskCtx { index_bps: 6_800, ..risk(2) };
        assert!(p.equity(0, 6_800) < p.initial_margin(0, 6_800));
        tx(&mut p, |p| p.place_order(2, OrderSide::Ask, 6_800, 200, false, &r)).unwrap();
        assert_eq!(tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 6_800, 10, true, &r)).unwrap_err(), ErrorCode::InsufficientMargin.into());
        p.cancel_all(2);
        tx(&mut p, |p| p.place_order(1, OrderSide::Bid, 6_800, 200, false, &r)).unwrap();
        // Selling 10 still leaves it under IM ($65.75 > $64), but it cuts risk, so it's allowed.
        tx(&mut p, |p| p.place_order(0, OrderSide::Ask, 6_800, 10, true, &r)).unwrap();
        assert_eq!(p.traders[0].position, 290);
        assert!(p.equity(0, 6_800) < p.initial_margin(0, 6_800));
        check_invariants(&p, 2_100_000_000);
    }

    #[test]
    fn stale_index_is_reduce_only() {
        let mut p = perp(2);
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 10, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 10, false, &risk(1))).unwrap();
        let stale = RiskCtx { stale: true, ..risk(10_000) };
        assert_eq!(tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 1, true, &stale)).unwrap_err(), ErrorCode::ReduceOnly.into());
        assert_eq!(tx(&mut p, |p| p.place_order(0, OrderSide::Ask, 8_000, 5, false, &stale)).unwrap_err(), ErrorCode::ReduceOnly.into());
        assert_eq!(tx(&mut p, |p| p.liquidate(0, 1, &stale)).unwrap_err(), ErrorCode::IndexStale.into());
        // Closing works with no oracle: trader 1 rests a bid while live, trader 0 hits it while stale.
        tx(&mut p, |p| p.place_order(1, OrderSide::Bid, 8_000, 10, false, &risk(2))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Ask, 8_000, 10, true, &stale)).unwrap();
        assert_eq!(p.traders[0].position, 0);
    }

    #[test]
    fn stale_exit_cannot_leave_a_deficit() {
        let mut p = perp(3);
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 300, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 300, true, &risk(1))).unwrap();
        // A colluder's bid at the bottom of the band, then the index goes stale.
        tx(&mut p, |p| p.place_order(2, OrderSide::Bid, 4_100, 300, false, &risk(2))).unwrap();
        let stale = RiskCtx { stale: true, ..risk(10_000) };
        // Selling 300 at 41 books a $117 loss on $100 of collateral: refused.
        assert_eq!(tx(&mut p, |p| p.place_order(0, OrderSide::Ask, 4_100, 300, true, &stale)).unwrap_err(), ErrorCode::InsufficientMargin.into());
        // A smaller exit that stays solvent still works.
        tx(&mut p, |p| p.place_order(0, OrderSide::Ask, 4_100, 100, true, &stale)).unwrap();
        assert_eq!(p.traders[0].position, 200);
        assert!(p.equity(0, 8_000) >= 0);
    }

    #[test]
    fn under_margined_maker_orders_are_cancelled_not_filled() {
        let mut p = perp(2);
        // Trader 1 bids 300 at 80 while that is affordable.
        tx(&mut p, |p| p.place_order(1, OrderSide::Bid, 8_000, 300, false, &risk(1))).unwrap();
        // FEAR30 falls to 50: filling that bid now would leave trader 1 with $10 against $30 maintenance.
        let r = RiskCtx { index_bps: 5_000, ..risk(2) };
        let out = tx(&mut p, |p| p.place_order(0, OrderSide::Ask, 7_500, 300, true, &r)).unwrap();
        assert_eq!(out.filled, 0);
        assert_eq!(p.traders[1].open_bids, 0);
        assert!(p.bids.iter().all(|o| o.id == 0));
        assert_eq!((p.traders[0].position, p.traders[1].position), (0, 0));
    }

    #[test]
    fn lowering_max_position_does_not_freeze_liquidations() {
        let mut p = perp(3);
        p.taker_fee_bps = 0;
        p.max_position = 2_000;
        p.traders[0].collateral = 300_000_000;
        p.traders[1].collateral = 1_000_000_000;
        p.traders[2].collateral = 1_000_000_000;
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 1_000, false, &risk(1))).unwrap();
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 1_000, true, &risk(1))).unwrap();
        p.max_position = 0;
        let r = RiskCtx { index_bps: 6_000, ..risk(1) };
        let out = tx(&mut p, |p| p.liquidate(0, 2, &r)).unwrap();
        assert!(out.contracts > 0);
        check_invariants(&p, 2_300_000_000);
    }

    #[test]
    fn open_interest_capped_by_ladder_depth() {
        let mut p = perp(2);
        // $40 of ladder depth at 100% of depth → $40 / $0.80 = 50 contracts.
        let r = RiskCtx { depth_micro: 40_000_000, ..risk(1) };
        assert_eq!(oi_cap(r.depth_micro, I, p.oi_depth_bps, p.max_open_interest), 50);
        tx(&mut p, |p| p.place_order(1, OrderSide::Ask, 8_000, 60, false, &r)).unwrap();
        assert_eq!(tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 51, true, &r)).unwrap_err(), ErrorCode::OpenInterestCap.into());
        tx(&mut p, |p| p.place_order(0, OrderSide::Bid, 8_000, 50, true, &r)).unwrap();
        assert_eq!(p.open_interest, 50);
    }

    #[test]
    fn small_remainders_do_not_rest() {
        assert!(!rests(MIN_RESTING_QTY - 1, false, MIN_RESTING_QTY));
        assert!(rests(MIN_RESTING_QTY, false, MIN_RESTING_QTY));
        assert!(!rests(MIN_RESTING_QTY, true, MIN_RESTING_QTY), "IOC never rests");
        assert!(!rests(0, false, MIN_RESTING_QTY));
    }

    #[test]
    fn flat_negative_balance_is_written_off() {
        let mut p = perp(3);
        p.insurance = 3_000_000;
        p.traders[0].collateral = -5_000_000; // e.g. a maker fill closed a position at a loss beyond its collateral
        let out = tx(&mut p, |p| p.liquidate(0, 1, &risk(1))).unwrap();
        assert_eq!((out.contracts, out.insurance_used, out.bad_debt), (0, 3_000_000, 2_000_000));
        assert_eq!((p.traders[0].collateral, p.insurance, p.bad_debt), (0, 0, 2_000_000));
        assert_eq!(p.traders[0].owner, Pubkey::default());
        // A flat account with money in it is not touchable.
        assert_eq!(tx(&mut p, |p| p.liquidate(1, 2, &risk(1))).unwrap_err(), ErrorCode::NotLiquidatable.into());
    }

    /// Tiny deterministic RNG so the fuzz run is reproducible.
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn range(&mut self, lo: i128, hi: i128) -> i128 {
            lo + (self.next() % (hi - lo + 1) as u64) as i128
        }
    }

    /// Roster-style invariant test: thousands of random orders, cancels,
    /// index moves, time jumps, liquidations and deposits. After every step:
    /// positions net to zero, OI and open-order totals are consistent, and
    /// the vault (deposits) + recorded bad debt always covers every claim.
    #[test]
    fn invariants_hold_under_random_trading() {
        let mut total_liqs = 0;
        for seed in 1..=20u64 {
            let n = 8;
            let mut p = perp(n);
            p.max_position = 400;
            p.last_funding_ts = 1;
            let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
            let mut deposits: i128 = 100_000_000 * n as i128;
            let mut index: i128 = 8_000;
            let mut now = 1i64;
            let (mut fills, mut liqs, mut rejects, mut trig) = (0u64, 0u64, 0u64, 0u64);
            for _ in 0..1_500 {
                let r = RiskCtx { index_bps: index, stale: false, depth_micro: 1_000_000_000_000, now };
                match rng.range(0, 99) {
                    0..=59 => {
                        let t = rng.range(0, n as i128 - 1) as u16;
                        let side = if rng.next() % 2 == 0 { OrderSide::Bid } else { OrderSide::Ask };
                        let px = (index + rng.range(-800, 800)) as u32;
                        let qty = rng.range(1, 60) as u64;
                        let ioc = rng.next() % 3 == 0;
                        match tx(&mut p, |p| p.place_order(t, side, px, qty, ioc, &r)) {
                            Ok(o) => fills += o.filled,
                            Err(_) => rejects += 1,
                        }
                    }
                    65..=69 => {
                        // Set random TP/SL levels, then fire every trigger the index has reached.
                        let t = rng.range(0, n as i128 - 1) as u16;
                        let (tp, sl) = (rng.range(0, 30_000) as u32, rng.range(0, 30_000) as u32);
                        let _ = tx(&mut p, |p| p.set_triggers(t, tp, sl, &r));
                        for i in 0..n as u16 {
                            if p.triggered(i as usize, index) && tx(&mut p, |p| p.execute_trigger(i, &r)).is_ok() {
                                trig += 1;
                            }
                        }
                    }
                    60..=64 => {
                        let t = rng.range(0, n as i128 - 1) as u16;
                        let ids: Vec<u64> = p.bids.iter().chain(p.asks.iter()).filter(|o| o.id != 0 && o.trader == t).map(|o| o.id).collect();
                        if let Some(&id) = ids.first() {
                            tx(&mut p, |p| p.cancel_order(t, id)).unwrap();
                        }
                    }
                    70..=84 => index = (index + rng.range(-1_200, 1_200)).clamp(2_000, 30_000),
                    85..=92 => now += rng.range(1, 7_200) as i64,
                    93..=97 => {
                        // Weakest account vs. the best-funded liquidator.
                        let health = |p: &Perp, i: usize| p.equity(i, index) - p.maintenance_margin(i, index);
                        let a = (0..n).min_by_key(|&i| health(&p, i)).unwrap() as u16;
                        let b = (0..n).filter(|&i| i as u16 != a).max_by_key(|&i| p.free_collateral(i, index)).unwrap() as u16;
                        if tx(&mut p, |p| p.liquidate(a, b, &r)).is_ok() {
                            liqs += 1;
                        }
                    }
                    _ => {
                        let t = rng.range(0, n as i128 - 1) as usize;
                        let amt = rng.range(1, 50) * 1_000_000;
                        p.traders[t].collateral += amt as i64;
                        deposits += amt;
                    }
                }
                check_invariants(&p, deposits);
            }
            // Settle everyone's funding: what remains is rounding dust in the vault's favour.
            for i in 0..n {
                p.settle_funding(i);
            }
            let dust = deposits + p.bad_debt as i128 - p.claims();
            assert!((0..=3_000).contains(&dust), "seed {seed}: dust {dust}");
            assert!(fills > 0 && rejects > 0, "seed {seed}: fuzz exercised nothing");
            total_liqs += liqs;
            if seed == 1 {
                println!("seed 1: {fills} contracts filled, {liqs} liquidations, {trig} triggers fired, {rejects} rejected, OI {}, insurance {}, bad debt {}, dust {dust}", p.open_interest, p.insurance, p.bad_debt);
            }
        }
        println!("liquidations across 20 seeds: {total_liqs}");
        assert!(total_liqs > 0, "fuzz never liquidated anyone");
    }
}
