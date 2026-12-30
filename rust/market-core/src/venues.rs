//! Venue feeds, order books and opportunity pricing.
//!
//! Every connection owns one module instance and therefore one feed. Another
//! instance prices scans and decodes depth snapshots. Text enters as UTF-8 bytes
//! in the shared buffer, numbers as `f64`. Results replace the buffer contents,
//! so the caller reads them from `venue_output` before the next call.
mod book;
mod feed;
mod json;
mod l2;
mod l3;
mod scan;

use super::BUFFER;
use feed::{Feed, Update, Venue};
use std::cell::RefCell;

thread_local! {
    static FEED: RefCell<Option<Feed>> = const { RefCell::new(None) };
}

fn text(buf: &[f64], bytes: usize) -> Option<&str> {
    if bytes > size_of_val(buf) {
        return None;
    }
    // SAFETY: the range is inside `buf`, whose elements are initialized, and
    // bytes have no alignment or validity requirement.
    let bytes = unsafe { std::slice::from_raw_parts(buf.as_ptr().cast::<u8>(), bytes) };
    std::str::from_utf8(bytes).ok()
}

fn with_text<T>(bytes: usize, run: impl FnOnce(&str) -> T) -> Option<T> {
    BUFFER.with_borrow(|buf| text(buf, bytes).map(run))
}

fn with_feed<T>(run: impl FnOnce(&mut Feed) -> T) -> Option<T> {
    FEED.with_borrow_mut(|feed| feed.as_mut().map(run))
}

/// Address of the latest result. Valid until the next call into this module.
#[unsafe(no_mangle)]
pub extern "C" fn venue_output() -> *const f64 {
    BUFFER.with_borrow(|buf| buf.as_ptr())
}

/// Venue codes: 0 Binance, 1 OKX, 2 Bybit, 3 Hyperliquid.
#[unsafe(no_mangle)]
pub extern "C" fn venue_feed_open(venue: u32, stale_after_ms: f64) -> bool {
    let feed = Venue::from_code(venue).map(|venue| Feed::new(venue, stale_after_ms));
    let opened = feed.is_some();
    FEED.set(feed);
    opened
}

#[unsafe(no_mangle)]
pub extern "C" fn venue_feed_add(symbol_bytes: usize) -> bool {
    with_text(symbol_bytes, |symbol| with_feed(|feed| feed.add(symbol)))
        .flatten()
        .is_some()
}

/// Queue the frame in the buffer. 0 is an invalid call, 1 queued, 2 full.
#[unsafe(no_mangle)]
pub extern "C" fn venue_feed_push(frame_bytes: usize, received_at: f64) -> u32 {
    let pushed = with_text(frame_bytes, |frame| {
        with_feed(|feed| feed.push(frame, received_at))
    })
    .flatten();
    pushed.map_or(0, |queued| if queued { 1 } else { 2 })
}

/// Process queued frames. 0 means the queue is empty. Otherwise the return value
/// is one more than the byte length of a frame that TypeScript has to decode:
/// the buffer holds its arrival time and then its text. Apply the updates and
/// call again.
#[unsafe(no_mangle)]
pub extern "C" fn venue_feed_drain() -> usize {
    with_feed(|feed| {
        let Some((received_at, frame)) = feed.drain() else {
            return 0;
        };
        BUFFER.with_borrow_mut(|buf| {
            buf.clear();
            buf.push(received_at);
            buf.extend(frame.as_bytes().chunks(8).map(|chunk| {
                let mut word = [0; 8];
                word[..chunk.len()].copy_from_slice(chunk);
                f64::from_ne_bytes(word)
            }));
        });
        frame.len() + 1
    })
    .unwrap_or(0)
}

/// Merge `bid, ask, bid size, ask size` decoded by TypeScript. NaN is missing.
#[unsafe(no_mangle)]
pub extern "C" fn venue_feed_apply(instrument: usize, observed_at: f64, received_at: f64) -> bool {
    let sides = BUFFER.with_borrow(|buf| buf.first_chunk::<4>().copied());
    let Some(sides) = sides else { return false };
    let [bid, ask, bid_size, ask_size] = sides.map(|value| (!value.is_nan()).then_some(value));
    let update = Update {
        instrument,
        bid,
        ask,
        bid_size,
        ask_size,
        observed_at,
    };
    with_feed(|feed| feed.apply(update, received_at)).is_some()
}

/// Write `recovered, last successful time` and one row per changed quote.
/// Returns the number of rows.
#[unsafe(no_mangle)]
pub extern "C" fn venue_feed_take() -> usize {
    with_feed(|feed| BUFFER.with_borrow_mut(|buf| feed.take(buf))).unwrap_or(0)
}

#[unsafe(no_mangle)]
pub extern "C" fn venue_feed_reset() {
    with_feed(Feed::reset);
}

/// Decode a depth response body. Returns the number of values written, or 0 when
/// TypeScript has to interpret the body.
#[unsafe(no_mangle)]
pub extern "C" fn venue_book_decode(venue: u32, body_bytes: usize, limit: usize) -> usize {
    let Some(venue) = Venue::from_code(venue) else {
        return 0;
    };
    let mut out = Vec::new();
    match with_text(body_bytes, |body| {
        book::decode(venue, body, limit, &mut out)
    }) {
        Some(Ok(())) => replace_buffer(out),
        _ => 0,
    }
}

/// Returns the number of values written, or 0 for a malformed batch.
#[unsafe(no_mangle)]
pub extern "C" fn venue_relative_value() -> usize {
    price(scan::relative)
}

/// As `venue_relative_value`, or `u32::MAX` when a hedge quantity overflowed.
#[unsafe(no_mangle)]
pub extern "C" fn venue_scan() -> usize {
    price(scan::scan)
}

fn price(kernel: fn(&[f64], &mut Vec<f64>) -> Result<(), scan::BatchError>) -> usize {
    let mut out = Vec::new();
    match BUFFER.with_borrow(|buf| kernel(buf, &mut out)) {
        Ok(()) => replace_buffer(out),
        Err(scan::BatchError::Layout) => 0,
        Err(scan::BatchError::BaseQuantity) => u32::MAX as usize,
    }
}

fn replace_buffer(out: Vec<f64>) -> usize {
    let len = out.len();
    BUFFER.set(out);
    len
}
