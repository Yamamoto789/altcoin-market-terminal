//! Price levels of one instrument. Wire formats, sequence checks and
//! resynchronization stay in TypeScript, which owns one module instance per book.

use crate::BUFFER;
use std::cell::RefCell;

/// Same bounds as l2Book.ts.
const MAX_CAPACITY: usize = 10_000;
const MAX_UPDATE_LEVELS: usize = 1 << 16;

/// Key and size. The key is the price, negated for asks, so both sides ascend
/// from the worst to the best level and changes near the touch move few levels.
type Level = [f64; 2];

struct Book {
    capacity: usize,
    bids: Vec<Level>,
    asks: Vec<Level>,
    scratch: Vec<Level>,
}

impl Book {
    fn new(capacity: usize) -> Option<Self> {
        (1..=MAX_CAPACITY).contains(&capacity).then(|| Self {
            capacity,
            bids: Vec::new(),
            asks: Vec::new(),
            scratch: Vec::new(),
        })
    }

    /// Rows are price and absolute size, and are reordered in place. False means
    /// that the result was not a usable book. Both sides are empty then.
    fn apply(&mut self, snapshot: bool, bids: &mut [Level], asks: &mut [Level]) -> bool {
        let applied = self.update(snapshot, bids, asks);
        if !applied {
            self.reset();
        }
        applied
    }

    fn update(&mut self, snapshot: bool, bids: &mut [Level], asks: &mut [Level]) -> bool {
        if snapshot {
            self.reset();
        } else if self.bids.is_empty() {
            // Changes without a base would pass for a complete book.
            return false;
        }
        if bids.len() + asks.len() > MAX_UPDATE_LEVELS || !bids.iter().chain(&*asks).all(valid) {
            return false;
        }
        for [price, _] in &mut *asks {
            *price = -*price;
        }
        merge(&mut self.bids, bids, self.capacity, &mut self.scratch);
        merge(&mut self.asks, asks, self.capacity, &mut self.scratch);
        match (self.bids.last(), self.asks.last()) {
            (Some([bid, _]), Some([ask, _])) => *bid < -ask,
            _ => false,
        }
    }

    /// Write the bid count, then price and size pairs, best first.
    fn read(&self, limit: usize, out: &mut Vec<f64>) {
        out.clear();
        out.push(self.bids.len().min(limit) as f64);
        for side in [&self.bids, &self.asks] {
            let best = side.iter().rev().take(limit);
            out.extend(best.flat_map(|[key, size]| [key.abs(), *size]));
        }
    }

    fn reset(&mut self) {
        self.bids.clear();
        self.asks.clear();
    }
}

fn valid([price, size]: &Level) -> bool {
    price.is_finite() && *price > 0.0 && size.is_finite() && *size >= 0.0
}

/// Truncation waits for the whole update, because a later row can delete a level
/// that would otherwise have pushed another one out.
fn merge(side: &mut Vec<Level>, update: &mut [Level], capacity: usize, scratch: &mut Vec<Level>) {
    // Stable, so the last row for a price stays last and wins.
    update.sort_by(|a, b| a[0].total_cmp(&b[0]));
    let Some(&[worst, _]) = update.first() else {
        return;
    };
    let unchanged = side.partition_point(|level| level[0] < worst);
    scratch.clear();
    scratch.extend(side.drain(unchanged..));
    let mut current = scratch.iter().copied().peekable();
    for rows in update.chunk_by(|a, b| a[0] == b[0]) {
        let Some(&[key, size]) = rows.last() else {
            continue;
        };
        while let Some(level) = current.next_if(|level| level[0] < key) {
            side.push(level);
        }
        current.next_if(|level| level[0] == key);
        if size > 0.0 {
            side.push([key, size]);
        }
    }
    side.extend(current);
    side.drain(..side.len().saturating_sub(capacity));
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

#[unsafe(no_mangle)]
pub extern "C" fn venue_l2_open(capacity: usize) -> bool {
    let book = Book::new(capacity);
    let opened = book.is_some();
    BOOK.set(book);
    opened
}

/// The buffer holds price and size pairs, bids first. Changes without a snapshot
/// are absolute sizes, and zero deletes. Returns false for an unusable book.
#[unsafe(no_mangle)]
pub extern "C" fn venue_l2_apply(snapshot: u32, bids: usize, asks: usize) -> bool {
    with_book(|book, buf| {
        let rows = buf.as_chunks_mut::<2>().0;
        let Some(rows) = rows.get_mut(..bids.saturating_add(asks)) else {
            book.reset();
            return false;
        };
        let (bids, asks) = rows.split_at_mut(bids);
        book.apply(snapshot != 0, bids, asks)
    })
    .unwrap_or(false)
}

/// Returns the number of values written, or 0 without an open book.
#[unsafe(no_mangle)]
pub extern "C" fn venue_l2_read(limit: usize) -> usize {
    with_book(|book, buf| {
        book.read(limit, buf);
        buf.len()
    })
    .unwrap_or(0)
}

/// Worst retained price on a full side, or zero if no tail was truncated.
/// This lets a finite REST seed track its coverage without copying every level.
#[unsafe(no_mangle)]
pub extern "C" fn venue_l2_edge(ask: bool) -> f64 {
    with_book(|book, _| {
        let side = if ask { &book.asks } else { &book.bids };
        if side.len() == book.capacity {
            side[0][0].abs()
        } else {
            0.0
        }
    })
    .unwrap_or(0.0)
}

#[unsafe(no_mangle)]
pub extern "C" fn venue_l2_reset() {
    with_book(|book, _| book.reset());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply(book: &mut Book, snapshot: bool, bids: &[Level], asks: &[Level]) -> bool {
        book.apply(snapshot, &mut bids.to_vec(), &mut asks.to_vec())
    }

    fn read(book: &Book, limit: usize) -> Vec<f64> {
        let mut out = vec![9.0; 3];
        book.read(limit, &mut out);
        out
    }

    fn book(capacity: usize) -> Book {
        let mut book = Book::new(capacity).unwrap();
        assert!(apply(
            &mut book,
            true,
            &[[98.0, 3.0], [100.0, 1.0], [99.0, 2.0]],
            &[[103.0, 6.0], [101.0, 4.0], [102.0, 5.0]],
        ));
        book
    }

    #[test]
    fn sorts_snapshots_and_limits_reads() {
        let mut book = book(3);
        let full = [
            3.0, 100.0, 1.0, 99.0, 2.0, 98.0, 3.0, 101.0, 4.0, 102.0, 5.0, 103.0, 6.0,
        ];
        assert_eq!(read(&book, 9), full);
        assert_eq!(read(&book, 1), [1.0, 100.0, 1.0, 101.0, 4.0]);
        assert_eq!(read(&book, 0), [0.0]);
        // A snapshot replaces every level. Zero sizes are absent levels.
        assert!(apply(
            &mut book,
            true,
            &[[50.0, 1.0], [51.0, 0.0]],
            &[[60.0, 1.0]]
        ));
        assert_eq!(read(&book, 9), [1.0, 50.0, 1.0, 60.0, 1.0]);
    }

    #[test]
    fn merges_absolute_sizes() {
        let mut book = book(9);
        assert!(apply(
            &mut book,
            false,
            &[
                [99.5, 7.0],
                [98.0, 0.0],
                [100.0, 8.0],
                [1.0, 0.0],
                [99.5, 9.0]
            ],
            &[[101.0, 0.0], [104.0, 1.0]],
        ));
        assert_eq!(
            read(&book, 9),
            [
                3.0, 100.0, 8.0, 99.5, 9.0, 99.0, 2.0, 102.0, 5.0, 103.0, 6.0, 104.0, 1.0
            ]
        );
        let before = read(&book, 9);
        assert!(apply(&mut book, false, &[], &[]));
        assert_eq!(read(&book, 9), before);
    }

    #[test]
    fn truncates_after_the_whole_update() {
        let mut book = book(3);
        // 98 survives, because the same update deletes a better level.
        assert!(apply(
            &mut book,
            false,
            &[[100.5, 1.0], [100.0, 0.0]],
            &[[100.75, 1.0]]
        ));
        assert_eq!(
            read(&book, 9),
            [
                3.0, 100.5, 1.0, 99.0, 2.0, 98.0, 3.0, 100.75, 1.0, 101.0, 4.0, 102.0, 5.0
            ]
        );
        // Below capacity, a deeper level is kept again.
        assert!(apply(
            &mut book,
            false,
            &[[99.0, 0.0], [1.0, 1.0], [0.5, 1.0]],
            &[]
        ));
        assert_eq!(read(&book, 9)[..7], [3.0, 100.5, 1.0, 98.0, 3.0, 1.0, 1.0]);
    }

    #[test]
    fn clears_an_unusable_book() {
        let bad_rows = [
            [f64::NAN, 1.0],
            [f64::INFINITY, 1.0],
            [0.0, 1.0],
            [-1.0, 1.0],
            [90.0, f64::NAN],
            [90.0, f64::INFINITY],
            [90.0, -1.0],
        ];
        let too_many = vec![[1.0, 1.0]; MAX_UPDATE_LEVELS + 1];
        let mut updates = vec![
            (vec![[101.0, 1.0]], vec![]),                             // locked
            (vec![[101.5, 1.0]], vec![]),                             // crossed
            (vec![], vec![[101.0, 0.0], [102.0, 0.0], [103.0, 0.0]]), // one side left
            (too_many, vec![]),
        ];
        for row in bad_rows {
            updates.push((vec![row], vec![]));
            updates.push((vec![], vec![row]));
        }
        for (bids, asks) in updates {
            let mut book = book(9);
            assert!(!apply(&mut book, false, &bids, &asks), "{asks:?}");
            assert_eq!(read(&book, 9), [0.0]);
            // Only a snapshot can start the next book.
            assert!(!apply(&mut book, false, &[[1.0, 1.0]], &[[2.0, 1.0]]));
            assert!(apply(&mut book, true, &[[1.0, 1.0]], &[[2.0, 1.0]]));
            assert!(!apply(&mut book, true, &[[1.0, 1.0]], &[]));
            assert_eq!(read(&book, 9), [0.0]);
        }
    }

    #[test]
    fn matches_a_sorted_map_and_keeps_memory_bounded() {
        let mut seed = 7_u64;
        let mut random = |limit: u64| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            (seed >> 33) % limit
        };
        for capacity in [1, 2, 7, 40] {
            let mut book = Book::new(capacity).unwrap();
            let mut model = [const { Vec::<Level>::new() }; 2];
            let mut accepted = 0;
            for step in 0..4_000 {
                let snapshot = model[0].is_empty() || step % 97 == 0;
                if snapshot {
                    model = Default::default();
                }
                let count = random(12) + if snapshot { 5 } else { 0 };
                let mut sides = [const { Vec::<Level>::new() }; 2];
                for _ in 0..count {
                    let ask = random(2) as usize;
                    // The sides overlap slightly, so some updates cross.
                    let price = if ask == 1 {
                        130 + random(80)
                    } else {
                        51 + random(80)
                    };
                    let size = random(4) as f64;
                    let row = [price as f64 / 8.0, size];
                    sides[ask].push(row);
                    model[ask].retain(|level| level[0] != row[0]);
                    if size > 0.0 {
                        model[ask].push(row);
                    }
                }
                model[0].sort_by(|a, b| b[0].total_cmp(&a[0]));
                model[1].sort_by(|a, b| a[0].total_cmp(&b[0]));
                for side in &mut model {
                    side.truncate(capacity);
                }
                let usable = matches!((model[0].first(), model[1].first()),
                    (Some(bid), Some(ask)) if bid[0] < ask[0]);
                if !usable {
                    model = Default::default();
                }
                assert_eq!(apply(&mut book, snapshot, &sides[0], &sides[1]), usable);
                let mut expected = vec![model[0].len() as f64];
                expected.extend(model.iter().flatten().flatten());
                assert_eq!(read(&book, capacity), expected);
                accepted += usize::from(usable);
            }
            assert!(accepted > 1_000, "{accepted}");
            for levels in [&book.bids, &book.asks, &book.scratch] {
                assert!(levels.capacity() <= 128);
            }
        }
        assert!(Book::new(0).is_none() && Book::new(MAX_CAPACITY + 1).is_none());
    }
}
