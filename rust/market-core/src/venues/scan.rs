//! Pricing for relative value and opportunity scans.
//!
//! These functions reproduce `typescriptVenueMath` in
//! `server/compute/venueMath.ts` bit for bit, so keep the order of every
//! floating-point operation. Batches arrive as flat numbers and NaN stands for
//! an unavailable value in both directions. TypeScript decides which rows are
//! fresh, and derives every risk flag and classification from the results.

use super::book::{Fill, Multiplier, Side, Size, fill, floor_zero};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BatchError {
    /// Lengths or indexes do not match the header.
    Layout,
    /// The hedge size overflowed. The reference throws as well.
    BaseQuantity,
}

struct Reader<'a> {
    rest: &'a [f64],
}

impl<'a> Reader<'a> {
    fn take(&mut self, len: usize) -> Result<&'a [f64], BatchError> {
        let (taken, rest) = self.rest.split_at_checked(len).ok_or(BatchError::Layout)?;
        self.rest = rest;
        Ok(taken)
    }

    fn row<const N: usize>(&mut self) -> Result<[f64; N], BatchError> {
        self.take(N)?.try_into().map_err(|_| BatchError::Layout)
    }

    fn rows<const N: usize>(&mut self, count: usize) -> Result<&'a [[f64; N]], BatchError> {
        Ok(self
            .take(count.checked_mul(N).ok_or(BatchError::Layout)?)?
            .as_chunks()
            .0)
    }

    fn finish(self) -> Result<(), BatchError> {
        if self.rest.is_empty() {
            Ok(())
        } else {
            Err(BatchError::Layout)
        }
    }
}

/// `as` saturates, so a count that makes no sense fails the length checks.
fn count(value: f64) -> usize {
    value as usize
}

fn known(value: f64) -> Option<f64> {
    (!value.is_nan()).then_some(value)
}

fn encode(value: Option<f64>) -> f64 {
    value.unwrap_or(f64::NAN)
}

fn pct(numerator: f64, denominator: f64) -> Option<f64> {
    (denominator > 0.0).then(|| numerator / denominator * 100.0)
}

pub const PAIR_WIDTH: usize = 13;
/// Values per cross row, followed by [`TIER_WIDTH`] per notional tier.
pub const CROSS_WIDTH: usize = 11;
pub const TIER_WIDTH: usize = 19;

/// Input: `computed at, max quote age, max funding time skew, feed count,
/// market count, pair count`, then the rows destructured below.
/// Output: mid and usability per feed, fair value per market, then
/// [`PAIR_WIDTH`] values per pair.
pub fn relative(input: &[f64], out: &mut Vec<f64>) -> Result<(), BatchError> {
    let mut input = Reader { rest: input };
    let [now, max_age, max_skew, feeds, markets, pairs] = input.row()?;
    let feeds = input.rows::<9>(count(feeds))?;
    let pairs = input.rows::<2>(count(pairs))?;
    input.finish()?;
    out.clear();

    // Markets are numbered by first use, so there are never more than feeds.
    if count(markets) > feeds.len() {
        return Err(BatchError::Layout);
    }
    let mut members = vec![Vec::new(); count(markets)];
    let mut mids = Vec::with_capacity(feeds.len());
    for &[bid, ask, observed_at, identified, connected, market, ..] in feeds {
        let quoted = identified == 1.0 && observed_at.is_finite() && observed_at > 0.0;
        let mid = (quoted && bid > 0.0 && ask >= bid && (bid + ask).is_finite())
            .then(|| (bid + ask) / 2.0);
        let age = now - observed_at;
        let usable = mid.is_some() && age >= 0.0 && age <= max_age && connected == 1.0;
        let members = members.get_mut(count(market)).ok_or(BatchError::Layout)?;
        if let Some(mid) = mid.filter(|_| usable) {
            members.push(mid);
        }
        mids.push(mid);
        out.extend([encode(mid), f64::from(u8::from(usable))]);
    }
    let fair: Vec<Option<f64>> = members.iter_mut().map(|mids| median(mids)).collect();
    out.extend(fair.iter().copied().map(encode));

    for &[a, b] in pairs {
        let (a, b) = (count(a), count(b));
        let (Some(left), Some(right)) = (feeds.get(a), feeds.get(b)) else {
            return Err(BatchError::Layout);
        };
        let &[bid_a, ask_a, _, _, _, market_a, rate_a, interval_a, next_a] = left;
        let &[bid_b, ask_b, _, _, _, market_b, rate_b, interval_b, next_b] = right;
        let comparable = market_a == market_b;
        let start = out.len();
        let fair = if comparable {
            fair[count(market_a)]
        } else {
            None
        };
        let (mid_a, mid_b) = (mids[a], mids[b]);
        let to_fair =
            |mid: Option<f64>| mid.zip(fair).and_then(|(mid, fair)| pct(mid - fair, fair));
        let spread = |ask: f64, bid: f64| {
            let raw = bid - ask; // NaN when either side is missing.
            [raw, encode(pct(raw, ask))]
        };
        let mismatch = funding_mismatch([interval_a, next_a], [interval_b, next_b], max_skew);
        let annualized = |rate: f64, interval: f64| {
            (interval > 0.0)
                .then(|| rate * (24.0 / interval) * 365.0 * 100.0)
                .and_then(known)
        };
        let (annual_a, annual_b) = (
            annualized(rate_a, interval_a),
            annualized(rate_b, interval_b),
        );
        let aligned = comparable && mismatch == Some(false);
        let difference =
            |a: Option<f64>, b: Option<f64>| a.zip(b).filter(|_| aligned).map(|(a, b)| b - a);
        let mids = mid_a.zip(mid_b);
        out.extend([
            encode(mids.map(|(a, b)| b - a)),
            encode(mids.and_then(|(a, b)| pct(b - a, (a + b) / 2.0))),
            encode(to_fair(mid_a)),
            encode(to_fair(mid_b)),
        ]);
        out.extend(spread(ask_a, bid_b));
        out.extend(spread(ask_b, bid_a));
        out.extend([
            encode(difference(known(rate_a), known(rate_b))),
            encode(annual_a),
            encode(annual_b),
            encode(difference(annual_a, annual_b)),
            encode(mismatch.map(|value| f64::from(u8::from(value)))),
        ]);
        debug_assert_eq!(out.len() - start, PAIR_WIDTH);
    }
    Ok(())
}

fn median(values: &mut [f64]) -> Option<f64> {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    match values.len() {
        0 => None,
        len if len % 2 == 1 => Some(values[middle]),
        _ => Some((values[middle - 1] + values[middle]) / 2.0),
    }
}

/// `None` when either schedule is unknown.
fn funding_mismatch(
    [interval_a, next_a]: [f64; 2],
    [interval_b, next_b]: [f64; 2],
    max_skew: f64,
) -> Option<bool> {
    let valid = |interval: f64| interval.is_finite() && interval > 0.0;
    if !valid(interval_a) || !valid(interval_b) {
        return None;
    }
    if interval_a != interval_b {
        return Some(true);
    }
    (next_a.is_finite() && next_b.is_finite()).then(|| (next_a - next_b).abs() > max_skew)
}

struct Context<'a> {
    now: f64,
    holding_minutes: f64,
    notionals: &'a [f64],
    /// Index of the decision notional, if it is one of the tiers.
    target: Option<usize>,
}

struct Book {
    bids: Side,
    asks: Side,
}

/// The leg that is bought or sold at entry, with its fee and funding schedule.
struct Leg<'a> {
    book: &'a Book,
    fee_pct: Option<f64>,
    rate: Option<f64>,
    interval_hours: Option<f64>,
    next_funding_at: Option<f64>,
}

/// Input: a header of `now, holding minutes, target tier, tier count, book count,
/// cross count, funding count, basis count`, the tier notionals, the books, then
/// the rows destructured below. Output: cross rows, 3 values per funding row and
/// 2 per basis row.
pub fn scan(input: &[f64], out: &mut Vec<f64>) -> Result<(), BatchError> {
    let mut input = Reader { rest: input };
    let [
        now,
        holding_minutes,
        target,
        tiers,
        books,
        crosses,
        fundings,
        bases,
    ] = input.row()?;
    let notionals = input.take(count(tiers))?;
    let context = Context {
        now,
        holding_minutes,
        notionals,
        target: (target >= 0.0)
            .then(|| count(target))
            .filter(|&target| target < notionals.len()),
    };
    // Every book is normalized once and shared by all pairs and tiers.
    let mut parsed = Vec::new();
    for _ in 0..count(books) {
        let [multiplier, unit, bids, asks] = input.row()?;
        let multiplier = Multiplier::from_code(multiplier, unit);
        let mut side = |levels: f64, ascending| {
            let rows = input.rows::<3>(count(levels))?;
            Ok(Side::new(rows.as_flattened(), multiplier, ascending))
        };
        parsed.push(Book {
            bids: side(bids, false)?,
            asks: side(asks, true)?,
        });
    }
    out.clear();
    for &[
        buy,
        sell,
        buy_fee,
        sell_fee,
        gross,
        fresh,
        r_buy,
        i_buy,
        n_buy,
        r_sell,
        i_sell,
        n_sell,
    ] in input.rows::<12>(count(crosses))?
    {
        let leg = |book: f64, fee, rate, interval, next| {
            Ok(Leg {
                book: parsed.get(count(book)).ok_or(BatchError::Layout)?,
                fee_pct: known(fee),
                rate: known(rate),
                interval_hours: known(interval),
                next_funding_at: known(next),
            })
        };
        let buy = leg(buy, buy_fee, r_buy, i_buy, n_buy)?;
        let sell = leg(sell, sell_fee, r_sell, i_sell, n_sell)?;
        cross(&context, &buy, &sell, known(gross), fresh == 1.0, out)?;
    }
    for &[differential, annualized] in input.rows::<2>(count(fundings))? {
        // Positive differentials pay the holder who is long the first venue.
        let long = if differential > 0.0 {
            1.0
        } else if differential < 0.0 {
            2.0
        } else {
            0.0
        };
        out.extend([long, differential.abs(), annualized.abs()]);
    }
    for &[bid, ask, contributes, fair] in input.rows::<4>(count(bases))? {
        let mid = if contributes == 1.0 {
            known((bid + ask) / 2.0)
        } else {
            None
        };
        out.extend([
            encode(mid),
            encode(mid.and_then(|mid| pct(mid - fair, fair))),
        ]);
    }
    input.finish()
}

fn cross(
    context: &Context,
    buy: &Leg,
    sell: &Leg,
    gross_edge_pct: Option<f64>,
    fresh: bool,
    out: &mut Vec<f64>,
) -> Result<(), BatchError> {
    let start = out.len();
    out.extend([f64::NAN; CROSS_WIDTH]);
    let mut target = None;
    for (index, &notional) in context.notionals.iter().enumerate() {
        let entry = fill(&buy.book.asks, Size::Notional(notional), true);
        // The hedge sells exactly the quantity the first leg bought.
        let hedge = fill_base(&sell.book.bids, entry.base, false)?;
        for leg in [&entry, &hedge] {
            out.extend([
                leg.notional,
                leg.base,
                encode(leg.vwap),
                encode(leg.top),
                encode(leg.slippage_pct),
                leg.capacity_notional,
                leg.capacity_base,
                f64::from(u8::from(leg.sufficient)),
                leg.levels as f64,
            ]);
        }
        out.push(encode(
            entry
                .slippage_pct
                .zip(hedge.slippage_pct)
                .map(|(buy, sell)| buy + sell),
        ));
        debug_assert_eq!(out.len(), start + CROSS_WIDTH + (index + 1) * TIER_WIDTH);
        if context.target == Some(index) {
            target = Some((entry, hedge));
        }
    }
    let Some((entry, hedge)) = target else {
        return Ok(());
    };
    let sufficient = entry.sufficient && hedge.sufficient;
    let price_ratio = truthy(hedge.vwap)
        .zip(truthy(entry.vwap))
        .filter(|_| sufficient)
        .map(|(sell, buy)| sell / buy);
    let total_fee = price_ratio
        .zip(buy.fee_pct.zip(sell.fee_pct))
        .map(|(ratio, (buy_fee, sell_fee))| buy_fee + sell_fee * ratio);
    let execution_edge = price_ratio
        .filter(|ratio| ratio.is_finite())
        .map(|ratio| (ratio - 1.0) * 100.0);
    let slippage = gross_edge_pct
        .zip(execution_edge)
        .map(|(gross, execution)| floor_zero(gross - execution));
    let entry_net = execution_edge
        .zip(total_fee)
        .filter(|_| fresh)
        .map(|(edge, fee)| edge - fee);
    let round_trip = if fresh && sufficient {
        round_trip(context, buy, sell, &entry, &hedge, entry_net)?
    } else {
        None
    };
    let available = if hedge.capacity_base.is_finite() {
        Some(fill_base(&buy.book.asks, hedge.capacity_base, true)?.notional)
    } else {
        None
    };
    out[start..start + 4].copy_from_slice(&[total_fee, slippage, entry_net, available].map(encode));
    out[start + 4] = f64::from(u8::from(round_trip.is_some()));
    if let Some(values) = round_trip {
        out[start + 5..start + CROSS_WIDTH].copy_from_slice(&values.map(encode));
    }
    Ok(())
}

fn fill_base(side: &Side, quantity: f64, buy: bool) -> Result<Fill, BatchError> {
    if !quantity.is_finite() || quantity < 0.0 {
        return Err(BatchError::BaseQuantity);
    }
    Ok(fill(side, Size::Base(quantity), buy))
}

/// JavaScript treats 0 and NaN as missing in these checks.
fn truthy(value: Option<f64>) -> Option<f64> {
    value.filter(|value| *value != 0.0 && !value.is_nan())
}

/// At most one announced payment per venue can be estimated.
fn funding_payment(leg: &Leg, now: f64, end: f64) -> Option<f64> {
    if end == now {
        return Some(0.0);
    }
    let next = leg
        .next_funding_at
        .filter(|next| next.is_finite() && *next > now)?;
    if next > end {
        return Some(0.0);
    }
    leg.interval_hours
        .filter(|hours| *hours > 0.0 && next + hours * 3_600_000.0 > end)?;
    leg.rate
}

/// `estimateRoundTrip` in roundTrip.ts: convergence price, exit spread and
/// impact, exit fees, funding cost, failed hedge loss, net edge.
fn round_trip(
    context: &Context,
    buy: &Leg,
    sell: &Leg,
    entry: &Fill,
    hedge: &Fill,
    entry_net_pct: Option<f64>,
) -> Result<Option<[Option<f64>; 6]>, BatchError> {
    let (Some(basis), Some(hedge_vwap)) = (truthy(entry.vwap), truthy(hedge.vwap)) else {
        return Ok(None);
    };
    let close_long = fill_base(&buy.book.bids, entry.base, false)?;
    let close_short = fill_base(&sell.book.asks, entry.base, true)?;
    let (Some(close_long_vwap), Some(close_short_vwap)) =
        (truthy(close_long.vwap), truthy(close_short.vwap))
    else {
        return Ok(None);
    };
    let tops = [entry.top, hedge.top, close_long.top, close_short.top].map(truthy);
    let [
        Some(buy_top),
        Some(sell_top),
        Some(long_top),
        Some(short_top),
    ] = tops
    else {
        return Ok(None);
    };
    if !close_long.sufficient || !close_short.sufficient {
        return Ok(None);
    }
    let long_mid = (buy_top + long_top) / 2.0;
    let short_mid = (sell_top + short_top) / 2.0;
    let convergence = (long_mid + short_mid) / 2.0;
    let close_bid = convergence * (close_long_vwap / long_mid);
    let close_ask = convergence * (close_short_vwap / short_mid);
    let exit_spread = (close_ask - close_bid) / basis * 100.0;
    let fees = buy.fee_pct.zip(sell.fee_pct);
    let exit_fees = fees.map(|(buy, sell)| (close_bid * buy + close_ask * sell) / basis);
    let end = context.now + context.holding_minutes * 60_000.0;
    let funding_cost = funding_payment(buy, context.now, end)
        .zip(funding_payment(sell, context.now, end))
        .map(|(long, short)| ((long - short) * convergence / basis) * 100.0);
    let failed_hedge = fees.map(|(buy, sell)| {
        let long_loss = (basis - close_long_vwap) * 100.0 + (basis + close_long_vwap) * buy;
        let short_loss =
            (close_short_vwap - hedge_vwap) * 100.0 + (close_short_vwap + hedge_vwap) * sell;
        larger(long_loss, short_loss) / basis
    });
    let net = entry_net_pct.zip(exit_fees).zip(funding_cost).map(
        |((entry_net, exit_fees), funding_cost)| entry_net - exit_spread - exit_fees - funding_cost,
    );
    let values = [
        Some(convergence),
        Some(exit_spread),
        exit_fees,
        funding_cost,
        failed_hedge,
        net,
    ];
    let finite = context.holding_minutes.is_finite()
        && values.iter().flatten().all(|value| value.is_finite());
    Ok(finite.then_some(values))
}

/// `Math.max`, which keeps NaN.
fn larger(a: f64, b: f64) -> f64 {
    if a.is_nan() || a > b || a == b && a.is_sign_positive() {
        a
    } else {
        b
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAN: f64 = f64::NAN;

    #[test]
    fn prices_pairs_and_keeps_missing_values() {
        let mut out = Vec::new();
        let input = [
            [1000.0, 100.0, 10.0, 3.0, 2.0, 2.0].as_slice(),
            &[100.0, 101.0, 990.0, 1.0, 1.0, 0.0, 0.0001, 8.0, 2000.0],
            &[103.0, 104.0, 990.0, 1.0, 1.0, 0.0, 0.0002, 8.0, 2005.0],
            &[NAN, NAN, NAN, 0.0, 1.0, 1.0, NAN, NAN, NAN],
            &[0.0, 1.0, 0.0, 2.0],
        ]
        .concat();
        assert_eq!(relative(&input, &mut out), Ok(()));
        assert_eq!(out[..4], [100.5, 1.0, 103.5, 1.0]);
        assert!(out[4].is_nan() && out[5] == 0.0);
        assert!(out[6] == 102.0 && out[7].is_nan());
        let (aligned, missing) = out[8..].split_at(PAIR_WIDTH);
        assert_eq!(aligned[..2], [3.0, 3.0 / 102.0 * 100.0]);
        assert_eq!(aligned[4..6], [2.0, 2.0 / 101.0 * 100.0]);
        assert_eq!((aligned[8], aligned[12]), (0.0002 - 0.0001, 0.0));
        assert!(
            missing.len() == PAIR_WIDTH
                && missing
                    .iter()
                    .enumerate()
                    .all(|(i, v)| v.is_nan() || i == 9)
        );
        assert_eq!(
            relative(&input[..input.len() - 1], &mut out),
            Err(BatchError::Layout)
        );
    }

    fn market(target: f64, fee: f64) -> Vec<f64> {
        let book = |bid: f64, ask: f64| [1.0, 1.0, 1.0, 1.0, bid, 20.0, 0.0, ask, 20.0, 0.0];
        [
            [0.0, 60.0, target, 1.0, 2.0, 1.0, 2.0, 2.0].as_slice(),
            &[1_000.0],
            &book(100.0, 101.0),
            &book(103.0, 104.0),
            &[
                0.0,
                1.0,
                fee,
                fee,
                200.0 / 101.0,
                1.0,
                0.0001,
                8.0,
                3e7,
                0.0002,
                8.0,
                3e7,
            ],
            &[-0.5, -10.0, NAN, NAN],
            &[100.0, 101.0, 1.0, 100.0, 100.0, 101.0, 0.0, 100.0],
        ]
        .concat()
    }

    #[test]
    fn prices_a_round_trip() {
        let mut out = Vec::new();
        assert_eq!(scan(&market(0.0, 0.01), &mut out), Ok(()));
        assert_eq!(out.len(), CROSS_WIDTH + TIER_WIDTH + 6 + 4);
        assert_eq!(out[4], 1.0);
        assert_eq!((out[5], out[8]), (102.0, 0.0));
        assert!(out[2] > out[10] && out[10] > 0.0);
        assert_eq!(out[30..33], [2.0, 0.5, 10.0]);
        assert_eq!(out[33], 0.0);
        assert_eq!(out[36..38], [100.5, 0.5]);
        assert!(out[38].is_nan() && out[39].is_nan());

        assert_eq!(scan(&market(0.0, NAN), &mut out), Ok(()));
        assert!(out[0].is_nan() && out[2].is_nan() && out[10].is_nan() && out[5] == 102.0);
        assert_eq!(scan(&market(-1.0, 0.01), &mut out), Ok(()));
        assert!(out[..CROSS_WIDTH].iter().all(|v| v.is_nan()) && out[CROSS_WIDTH] == 1_000.0);
    }

    #[test]
    fn rejects_malformed_batches() {
        let mut out = Vec::new();
        let valid = market(0.0, 0.01);
        for len in 0..valid.len() {
            assert_eq!(
                scan(&valid[..len], &mut out),
                Err(BatchError::Layout),
                "{len}"
            );
        }
        let mut book = valid.clone();
        book[29] = 7.0;
        assert_eq!(scan(&book, &mut out), Err(BatchError::Layout));
    }
}
