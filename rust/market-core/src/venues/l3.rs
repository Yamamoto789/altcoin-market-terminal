//! Individual orders of one instrument. Wire formats, sequence checks and
//! resynchronization stay in TypeScript, which owns one module instance per book.

use crate::BUFFER;
use std::cell::RefCell;
use std::collections::BTreeMap;

/// Same bounds as l3Book.ts.
const MAX_CAPACITY: usize = 10_000;
const MAX_UPDATE_ORDERS: usize = 1 << 16;

const BID: usize = 0;
const ASK: usize = 1;

/// Order ID, side, price and absolute quantity. The ID is a raw `u64` in the
/// shared `f64` buffer, so only its bits have a meaning.
type Row = [f64; 4];

/// Price key and arrival number. Both ascend from the best order to the worst.
type Rank = (u64, u64);

struct Resting {
    id: u64,
    quantity: f64,
}

struct Book {
    capacity: usize,
    arrivals: u64,
    /// Side and rank by order ID.
    places: BTreeMap<u64, (usize, Rank)>,
    sides: [BTreeMap<Rank, Resting>; 2],
}

impl Book {
    fn new(capacity: usize) -> Option<Self> {
        (1..=MAX_CAPACITY).contains(&capacity).then(|| Self {
            capacity,
            arrivals: 0,
            places: BTreeMap::new(),
            sides: Default::default(),
        })
    }

    /// False means that the result was not a usable book. Both sides are empty
    /// then.
    fn apply(&mut self, snapshot: bool, rows: &[Row]) -> bool {
        let applied = self.update(snapshot, rows);
        if !applied {
            self.reset();
        }
        applied
    }

    fn update(&mut self, snapshot: bool, rows: &[Row]) -> bool {
        if snapshot {
            self.reset();
        } else if self.places.is_empty() {
            // Changes without a base would pass for a complete book.
            return false;
        }
        if rows.len() > MAX_UPDATE_ORDERS || !rows.iter().all(|row| self.place(row)) {
            return false;
        }
        // Truncation waits for the whole update, because a later row can delete
        // an order that would otherwise have pushed another one out.
        for side in &mut self.sides {
            while side.len() > self.capacity {
                if let Some((_, dropped)) = side.pop_last() {
                    self.places.remove(&dropped.id);
                }
            }
        }
        let best = |side: usize| self.sides[side].first_key_value();
        match (best(BID), best(ASK)) {
            (Some((bid, _)), Some((ask, _))) => price(BID, bid.0) < price(ASK, ask.0),
            _ => false,
        }
    }

    /// Returns false for a malformed row.
    fn place(&mut self, &[id, side, price, quantity]: &Row) -> bool {
        let side = match side {
            0.0 => BID,
            1.0 => ASK,
            _ => return false,
        };
        // Venues send deletions without a price.
        let valid = price.is_finite()
            && quantity.is_finite()
            && quantity >= 0.0
            && (price > 0.0 || (price == 0.0 && quantity == 0.0));
        if !valid {
            return false;
        }
        let id = id.to_bits();
        let key = price_key(side, price);
        if let Some(&(held_side, rank)) = self.places.get(&id) {
            if quantity > 0.0
                && (held_side, rank.0) == (side, key)
                && let Some(held) = self.sides[side].get_mut(&rank)
                && quantity <= held.quantity
            {
                held.quantity = quantity;
                return true;
            }
            self.sides[held_side].remove(&rank);
            self.places.remove(&id);
        }
        if quantity > 0.0 {
            let rank = (key, self.arrivals);
            self.arrivals += 1;
            self.sides[side].insert(rank, Resting { id, quantity });
            self.places.insert(id, (side, rank));
        }
        true
    }

    /// Write the bid count, then ID, price and quantity per order, best first.
    fn read(&self, limit: usize, out: &mut Vec<f64>) {
        out.clear();
        out.push(self.sides[BID].len().min(limit) as f64);
        for (side, orders) in self.sides.iter().enumerate() {
            for (rank, order) in orders.iter().take(limit) {
                out.extend([
                    f64::from_bits(order.id),
                    price(side, rank.0),
                    order.quantity,
                ]);
            }
        }
    }

    fn reset(&mut self) {
        self.arrivals = 0;
        self.places.clear();
        self.sides = Default::default();
    }
}

/// The bits of positive floats ascend with their value. Bids are inverted, so
/// the best price has the lowest key on both sides.
fn price_key(side: usize, price: f64) -> u64 {
    let bits = price.to_bits();
    if side == BID { !bits } else { bits }
}

fn price(side: usize, key: u64) -> f64 {
    f64::from_bits(if side == BID { !key } else { key })
}

thread_local! {
    static BOOK: RefCell<Option<Book>> = const { RefCell::new(None) };
}

fn with_book<T>(run: impl FnOnce(&mut Book, &mut Vec<f64>) -> T) -> Option<T> {
    BOOK.with_borrow_mut(|book| {
        let book = book.as_mut()?;
        Some(BUFFER.with_borrow_mut(|buf| run(book, buf)))
    })
}

/// Capacity is the number of orders per side.
#[unsafe(no_mangle)]
pub extern "C" fn venue_l3_open(capacity: usize) -> bool {
    let book = Book::new(capacity);
    let opened = book.is_some();
    BOOK.set(book);
    opened
}

/// The buffer holds ID bits, side (0 bid, 1 ask), price and absolute quantity
/// per order. Zero quantity deletes by ID. Returns false for an unusable book.
#[unsafe(no_mangle)]
pub extern "C" fn venue_l3_apply(snapshot: u32, orders: usize) -> bool {
    with_book(|book, buf| {
        let Some(rows) = buf.as_chunks::<4>().0.get(..orders) else {
            book.reset();
            return false;
        };
        book.apply(snapshot != 0, rows)
    })
    .unwrap_or(false)
}

/// Returns the number of values written, or 0 without an open book.
#[unsafe(no_mangle)]
pub extern "C" fn venue_l3_read(limit: usize) -> usize {
    with_book(|book, buf| {
        book.read(limit, buf);
        buf.len()
    })
    .unwrap_or(0)
}

#[unsafe(no_mangle)]
pub extern "C" fn venue_l3_reset() {
    with_book(|book, _| book.reset());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: u64, side: usize, price: f64, quantity: f64) -> Row {
        [f64::from_bits(id), side as f64, price, quantity]
    }

    /// Bids and asks as ID, price and quantity.
    fn read(book: &Book, limit: usize) -> [Vec<(u64, f64, f64)>; 2] {
        let mut out = vec![9.0; 3];
        book.read(limit, &mut out);
        let orders: Vec<_> = out[1..]
            .as_chunks::<3>()
            .0
            .iter()
            .map(|&[id, price, quantity]| (id.to_bits(), price, quantity))
            .collect();
        let (bids, asks) = orders.split_at(out[0] as usize);
        [bids.to_vec(), asks.to_vec()]
    }

    fn ids(book: &Book, side: usize) -> Vec<u64> {
        read(book, usize::MAX)[side].iter().map(|o| o.0).collect()
    }

    fn book(capacity: usize) -> Book {
        let mut book = Book::new(capacity).unwrap();
        assert!(book.apply(
            true,
            &[
                row(1, BID, 99.0, 5.0),
                row(2, BID, 100.0, 5.0),
                row(3, BID, 100.0, 5.0),
                row(4, BID, 100.0, 5.0),
                row(5, ASK, 102.0, 5.0),
                row(6, ASK, 101.0, 5.0),
                row(7, ASK, 101.0, 5.0),
            ],
        ));
        book
    }

    #[test]
    fn keeps_every_identifier_bit() {
        // As floats, these are NaN patterns, infinity, zero and a subnormal.
        let wide = [
            u64::MAX,
            0x7ff0_0000_0000_0001,
            0xfff8_0000_0000_0001,
            f64::INFINITY.to_bits(),
            1 << 63,
            (1 << 53) + 1,
            1 << 53,
            0,
        ];
        let mut rows: Vec<_> = wide.iter().map(|&id| row(id, BID, 1.0, 1.0)).collect();
        rows.push(row(1, ASK, 2.0, 1.0));
        let mut book = Book::new(20).unwrap();
        assert!(book.apply(true, &rows));
        assert_eq!(ids(&book, BID), wide);
        assert!(book.apply(false, &[row(1 << 53, BID, 0.0, 0.0)]));
        assert_eq!(ids(&book, BID).len(), wide.len() - 1);
        assert!(ids(&book, BID).contains(&((1 << 53) + 1)));
    }

    #[test]
    fn sorts_by_price_and_arrival() {
        let mut book = book(9);
        assert_eq!(ids(&book, BID), [2, 3, 4, 1]);
        assert_eq!(ids(&book, ASK), [6, 7, 5]);
        assert_eq!(
            read(&book, 1),
            [vec![(2, 100.0, 5.0)], vec![(6, 101.0, 5.0)]]
        );
        assert_eq!(read(&book, 0), [vec![], vec![]]);
        // Unchanged and smaller orders stay in place. A larger one moves back.
        assert!(book.apply(false, &[row(2, BID, 100.0, 5.0), row(3, BID, 100.0, 1.0)]));
        assert_eq!(ids(&book, BID), [2, 3, 4, 1]);
        assert!(book.apply(false, &[row(2, BID, 100.0, 6.0)]));
        assert_eq!(ids(&book, BID), [3, 4, 2, 1]);
        // So does an order that leaves its price, even if it returns.
        assert!(book.apply(false, &[row(3, BID, 99.0, 1.0)]));
        assert_eq!(ids(&book, BID), [4, 2, 1, 3]);
        assert!(book.apply(false, &[row(4, BID, 98.0, 5.0), row(4, BID, 100.0, 5.0)]));
        assert_eq!(ids(&book, BID), [2, 4, 1, 3]);
        // Rows apply in sequence: the reduction does not undo the increase.
        assert!(book.apply(false, &[row(2, BID, 100.0, 9.0), row(2, BID, 100.0, 1.0)]));
        assert_eq!(ids(&book, BID), [4, 2, 1, 3]);
        assert_eq!(read(&book, 9)[BID][1], (2, 100.0, 1.0));
    }

    #[test]
    fn deletes_by_identifier() {
        let mut book = book(9);
        // The price and side of a deletion are irrelevant, as is an unknown ID.
        assert!(book.apply(
            false,
            &[
                row(2, ASK, 0.0, 0.0),
                row(6, ASK, 55.0, 0.0),
                row(77, BID, 0.0, 0.0),
            ],
        ));
        assert_eq!(
            [ids(&book, BID), ids(&book, ASK)],
            [vec![3, 4, 1], vec![7, 5]]
        );
        // One ID rests on one side only.
        assert!(book.apply(false, &[row(3, ASK, 101.0, 5.0)]));
        assert_eq!(
            [ids(&book, BID), ids(&book, ASK)],
            [vec![4, 1], vec![7, 3, 5]]
        );
        assert_eq!(book.places.len(), 5);
    }

    #[test]
    fn truncates_after_the_whole_update() {
        let mut book = book(3);
        // Order 1 was dropped, so its deletion is unknown and harmless.
        assert_eq!(ids(&book, BID), [2, 3, 4]);
        assert_eq!(book.places.len(), 6);
        assert!(book.apply(false, &[row(1, BID, 0.0, 0.0)]));
        // 4 survives, because the same update deletes a better order.
        assert!(book.apply(false, &[row(8, BID, 100.5, 1.0), row(2, BID, 0.0, 0.0)]));
        assert_eq!(ids(&book, BID), [8, 3, 4]);
        // At one price, the latest arrival goes first.
        assert!(book.apply(false, &[row(9, BID, 100.0, 1.0), row(10, BID, 100.5, 1.0)]));
        assert_eq!(ids(&book, BID), [8, 10, 3]);
        assert_eq!(book.places.len(), 6);
    }

    #[test]
    fn clears_an_unusable_book() {
        let mut updates = vec![
            vec![row(8, BID, 101.0, 1.0)],                       // locked
            vec![row(8, BID, 101.5, 1.0)],                       // crossed
            [5, 6, 7].map(|id| row(id, ASK, 0.0, 0.0)).to_vec(), // one side left
            vec![row(8, BID, 1.0, 0.0); MAX_UPDATE_ORDERS + 1],
            vec![[1.0, 2.0, 1.0, 1.0]],
            vec![[1.0, f64::NAN, 1.0, 1.0]],
        ];
        for (price, quantity) in [
            (0.0, 1.0),
            (-1.0, 1.0),
            (-1.0, 0.0),
            (f64::NAN, 1.0),
            (f64::NAN, 0.0),
            (f64::INFINITY, 1.0),
            (90.0, -1.0),
            (90.0, f64::NAN),
            (90.0, f64::INFINITY),
        ] {
            updates.push(vec![row(2, BID, 0.0, 0.0), row(8, BID, price, quantity)]);
        }
        let base = [row(1, BID, 1.0, 1.0), row(2, ASK, 2.0, 1.0)];
        for update in updates {
            let mut book = book(9);
            assert!(!book.apply(false, &update), "{:?}", update[0]);
            assert_eq!(read(&book, 9), [vec![], vec![]]);
            assert!(book.places.is_empty());
            // Only a snapshot can start the next book.
            assert!(!book.apply(false, &base));
            assert!(book.apply(true, &base));
            assert!(!book.apply(true, &base[..1]));
            assert_eq!(read(&book, 9), [vec![], vec![]]);
        }
        assert!(Book::new(0).is_none() && Book::new(MAX_CAPACITY + 1).is_none());
    }

    #[test]
    fn matches_a_list_in_arrival_order() {
        let mut seed = 7_u64;
        let mut random = |limit: u64| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            (seed >> 33) % limit
        };
        for capacity in [1, 2, 7, 40] {
            let mut book = Book::new(capacity).unwrap();
            let mut model = Vec::<(u64, usize, f64, f64)>::new();
            let mut accepted = 0;
            for step in 0..4_000 {
                let snapshot = model.is_empty() || step % 97 == 0;
                if snapshot {
                    model.clear();
                }
                let mut rows = Vec::new();
                for _ in 0..random(8) + if snapshot { 6 } else { 0 } {
                    let id = u64::MAX - random(120);
                    let side = random(2) as usize;
                    // The sides overlap slightly, so some updates cross.
                    let price = (if side == ASK { 60 } else { 41 } + random(20)) as f64 / 8.0;
                    let quantity = random(4) as f64;
                    rows.push(row(id, side, price, quantity));
                    let held = model.iter().position(|order| order.0 == id);
                    if let Some(at) = held {
                        let order = &mut model[at];
                        if quantity > 0.0
                            && (order.1, order.2) == (side, price)
                            && quantity <= order.3
                        {
                            order.3 = quantity;
                            continue;
                        }
                        model.remove(at);
                    }
                    if quantity > 0.0 {
                        model.push((id, side, price, quantity));
                    }
                }
                let mut expected = [BID, ASK].map(|side| {
                    let mut orders: Vec<_> = model
                        .iter()
                        .filter(|order| order.1 == side)
                        .map(|order| (order.0, order.2, order.3))
                        .collect();
                    // Stable, so arrival decides between equal prices.
                    orders.sort_by(|a, b| {
                        let order = a.1.total_cmp(&b.1);
                        if side == BID { order.reverse() } else { order }
                    });
                    orders.truncate(capacity);
                    orders
                });
                let usable = matches!((expected[BID].first(), expected[ASK].first()),
                    (Some(bid), Some(ask)) if bid.1 < ask.1);
                if !usable {
                    expected = Default::default();
                }
                model.retain(|order| expected[order.1].iter().any(|kept| kept.0 == order.0));
                assert_eq!(book.apply(snapshot, &rows), usable);
                assert_eq!(read(&book, capacity), expected);
                assert_eq!(book.places.len(), model.len());
                accepted += usize::from(usable);
            }
            assert!(accepted > 1_000, "{accepted}");
        }
    }
}
