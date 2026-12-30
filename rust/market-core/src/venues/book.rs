//! Order books: decoding REST snapshots, unit conversion and depth walks.

use super::feed::Venue;
use super::json::{self, Defer, Json};
use std::cmp::Ordering;

/// Decode a depth response body into
/// `sequence, time, bid count, ask count, then price and quantity pairs`.
///
/// NaN marks an absent sequence or time. Levels without a numeric price and
/// quantity are skipped. Error envelopes, invalid JSON and unusual types are
/// deferred, so the TypeScript adapter reports them.
pub fn decode(venue: Venue, body: &str, limit: usize, out: &mut Vec<f64>) -> Result<(), Defer> {
    let root = json::parse(body)?
        .filter(|root| root.is_object())
        .ok_or(Defer)?;
    let [bids, asks, sequence, time] = match venue {
        Venue::Binance => root.fields(["bids", "asks", "lastUpdateId", "E"]),
        Venue::Okx => {
            let [code, data] = root.fields(["code", "data"]);
            if code.is_some_and(|code| code.text().as_deref() != Some("0")) {
                return Err(Defer);
            }
            let book = data
                .and_then(|data| data.items().next())
                .filter(|book| book.is_object());
            book.ok_or(Defer)?.fields(["bids", "asks", "seqId", "ts"])
        }
        Venue::Bybit => {
            let [code, result] = root.fields(["retCode", "result"]);
            if code.is_some_and(|code| code.literal_number() != Ok(0.0)) {
                return Err(Defer);
            }
            result
                .filter(|book| book.is_object())
                .ok_or(Defer)?
                .fields(["b", "a", "u", "ts"])
        }
        Venue::Hyperliquid => {
            let [levels, time] = root.fields(["levels", "time"]);
            let mut sides = levels.into_iter().flat_map(Json::items);
            [sides.next(), sides.next(), None, time]
        }
    };
    out.clear();
    out.push(sequence.map_or(Ok(f64::NAN), Json::literal_number)?);
    out.push(
        time.map_or(Ok(None), Json::coerced_number)?
            .unwrap_or(f64::NAN),
    );
    out.extend([0.0; 2]);
    for (slot, side) in [(2, bids), (3, asks)] {
        for level in side.into_iter().flat_map(Json::items).take(limit) {
            let [price, quantity] = if venue == Venue::Hyperliquid {
                level.fields(["px", "sz"])
            } else {
                let mut values = level.items();
                [values.next(), values.next()]
            };
            let number = |field: Option<Json>| field.map_or(Ok(None), Json::coerced_number);
            if let (Some(price), Some(quantity)) = (number(price)?, number(quantity)?) {
                out.extend([price, quantity]);
                out[slot] += 1.0;
            }
        }
    }
    Ok(())
}

/// How a contract converts to base units.
#[derive(Clone, Copy)]
pub enum Multiplier {
    Unknown,
    Base(f64),
    Quote(f64),
}

impl Multiplier {
    /// `unit` is 1 for base, 2 for quote and 0 for unknown.
    pub fn from_code(value: f64, unit: f64) -> Self {
        match unit {
            _ if !value.is_finite() || value <= 0.0 => Self::Unknown,
            1.0 => Self::Base(value),
            2.0 => Self::Quote(value),
            _ => Self::Unknown,
        }
    }
}

struct Level {
    price: f64,
    base: f64,
}

/// One side of a book in base units, best price first.
pub struct Side {
    levels: Vec<Level>,
    capacity_base: f64,
    capacity_notional: f64,
}

impl Side {
    /// `rows` holds `price, quantity, unit` triples. Units are 0 for base,
    /// 1 for quote and 2 for contracts. Levels that cannot be converted to a
    /// positive base quantity are left out instead of being guessed.
    pub fn new(rows: &[f64], multiplier: Multiplier, ascending: bool) -> Self {
        let mut levels: Vec<Level> = rows
            .as_chunks::<3>()
            .0
            .iter()
            .filter_map(|&[price, quantity, unit]| {
                if !price.is_finite() || price <= 0.0 || !quantity.is_finite() || quantity < 0.0 {
                    return None;
                }
                let base = match (unit, multiplier) {
                    (0.0, _) => quantity,
                    (1.0, _) => quantity / price,
                    (2.0, Multiplier::Base(value)) => quantity * value,
                    (2.0, Multiplier::Quote(value)) => quantity * value / price,
                    _ => return None,
                };
                (base > 0.0 && (base * price).is_finite()).then_some(Level { price, base })
            })
            .collect();
        levels.sort_by(|a, b| {
            let order = a.price.partial_cmp(&b.price).unwrap_or(Ordering::Equal);
            if ascending { order } else { order.reverse() }
        });
        let capacity_base = levels.iter().fold(0.0, |sum, level| sum + level.base);
        let capacity_notional = levels
            .iter()
            .fold(0.0, |sum, level| sum + level.price * level.base);
        Side {
            levels,
            capacity_base,
            capacity_notional,
        }
    }
}

#[derive(Clone, Copy)]
pub enum Size {
    Notional(f64),
    /// Hedges trade the quantity the other leg filled, whatever its price.
    Base(f64),
}

/// Result of filling one order against a book side.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fill {
    pub notional: f64,
    pub base: f64,
    pub vwap: Option<f64>,
    pub top: Option<f64>,
    pub slippage_pct: Option<f64>,
    pub capacity_notional: f64,
    pub capacity_base: f64,
    pub sufficient: bool,
    pub levels: usize,
}

/// `estimateDepthExecution` in depthModel.ts. Buys walk asks, sells walk bids.
pub fn fill(side: &Side, size: Size, buy: bool) -> Fill {
    let target = match size {
        Size::Notional(value) | Size::Base(value) => value,
    };
    let (mut remaining, mut notional, mut base, mut levels) = (target, 0.0, 0.0, 0);
    for level in &side.levels {
        if remaining <= target * 1e-12 {
            break;
        }
        let (taken, taken_notional) = match size {
            Size::Notional(_) => {
                let taken = smaller(remaining, level.price * level.base);
                (taken, taken)
            }
            Size::Base(_) => {
                let taken = smaller(remaining, level.base);
                (taken, taken * level.price)
            }
        };
        notional += taken_notional;
        base += taken_notional / level.price;
        remaining -= taken;
        levels += 1;
    }
    let vwap = (base > 0.0).then(|| notional / base);
    let top = side.levels.first().map(|level| level.price);
    let slippage_pct = vwap.zip(top).map(|(vwap, top)| {
        let worse = if buy { vwap - top } else { top - vwap };
        floor_zero(worse / top * 100.0)
    });
    Fill {
        notional,
        base,
        vwap,
        top,
        slippage_pct,
        capacity_notional: side.capacity_notional,
        capacity_base: side.capacity_base,
        sufficient: target > 0.0
            && remaining <= target * 1e-12
            && vwap.is_some_and(f64::is_finite)
            && side.capacity_notional.is_finite()
            && side.capacity_base.is_finite(),
        levels,
    }
}

fn smaller(a: f64, b: f64) -> f64 {
    if a < b { a } else { b }
}

/// `Math.max(0, value)`. Unlike `f64::max` it keeps NaN and never returns -0.
pub fn floor_zero(value: f64) -> f64 {
    if value > 0.0 || value.is_nan() {
        value
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn walks_levels_in_base_units() {
        let asks = Side::new(
            &[101.0, 10.0, 0.0, 100.0, 5.0, 0.0, -1.0, 5.0, 0.0],
            Multiplier::Unknown,
            true,
        );
        let buy = fill(&asks, Size::Notional(1_000.0), true);
        assert!(buy.sufficient);
        assert_eq!(
            (buy.levels, buy.top, buy.base),
            (2, Some(100.0), 5.0 + 500.0 / 101.0)
        );
        let short = fill(&asks, Size::Notional(2_000.0), true);
        assert_eq!(
            (short.sufficient, short.notional, short.capacity_notional),
            (false, 1_510.0, 1_510.0)
        );
        let hedge = fill(&asks, Size::Base(6.0), true);
        assert_eq!(hedge.notional, 500.0 + 101.0);
        assert!(!fill(&asks, Size::Base(0.0), true).sufficient);
    }

    #[test]
    fn converts_contracts_or_leaves_them_out() {
        let bids = |value, unit| {
            Side::new(
                &[100.0, 2.0, 2.0],
                Multiplier::from_code(value, unit),
                false,
            )
            .capacity_notional
        };
        assert_eq!(bids(0.01, 1.0), 2.0);
        assert_eq!(bids(100.0, 2.0), 200.0);
        for (value, unit) in [(f64::NAN, 1.0), (0.0, 1.0), (1.0, 0.0)] {
            assert_eq!(bids(value, unit), 0.0);
        }
        assert_eq!(
            Side::new(&[100.0, 50.0, 1.0], Multiplier::Unknown, false).capacity_base,
            0.5
        );
    }

    #[test]
    fn decodes_each_venue() {
        for (venue, body) in [
            (
                Venue::Binance,
                r#"{"lastUpdateId":7,"E":9,"bids":[["100","2"],["x","1"]],"asks":[["101","3"]]}"#,
            ),
            (
                Venue::Okx,
                r#"{"code":"0","data":[{"bids":[["100","2","0","1"]],"asks":[["101","3"]],"seqId":7,"ts":"9"}]}"#,
            ),
            (
                Venue::Bybit,
                r#"{"retCode":0,"result":{"b":[["100","2"]],"a":[["101","3"],[null,"1"]],"u":7,"ts":9}}"#,
            ),
            (
                Venue::Hyperliquid,
                r#"{"time":9,"levels":[[{"px":"100","sz":"2"}],[{"px":"101","sz":"3"}]]}"#,
            ),
        ] {
            let mut out = Vec::new();
            assert_eq!(decode(venue, body, 20, &mut out), Ok(()), "{venue:?}");
            let sequence = out.remove(0);
            assert!(sequence == 7.0 || venue == Venue::Hyperliquid && sequence.is_nan());
            assert_eq!(out, [9.0, 1.0, 1.0, 100.0, 2.0, 101.0, 3.0], "{venue:?}");
        }
        let mut out = Vec::new();
        for (venue, body) in [
            (Venue::Okx, r#"{"code":"50011","data":[]}"#),
            (Venue::Okx, r#"{"code":"0","data":[]}"#),
            (Venue::Bybit, r#"{"retCode":10001,"result":{}}"#),
            (Venue::Binance, r#"{"lastUpdateId":"7"}"#),
            (Venue::Binance, "<html>"),
            (Venue::Hyperliquid, "null"),
        ] {
            assert_eq!(decode(venue, body, 20, &mut out), Err(Defer), "{body}");
        }
    }
}
