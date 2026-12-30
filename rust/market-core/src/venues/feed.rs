//! Top-of-book ingestion for one venue connection.
//!
//! The socket handler queues raw frames. `drain` decodes them in arrival order
//! and merges each side by its own venue timestamp, as `ReferenceProcessor` in
//! `server/compute/venueFeed.ts` does. The queue is bounded in frames and bytes.
//! A full queue refuses the frame, so the caller has to drain before it can
//! accept more. Nothing is dropped, because a lost Bybit delta could leave an
//! outdated price on the side it changed.

use super::json::{self, Defer, Json};
use std::borrow::Cow;
use std::collections::BTreeMap;

pub const MAX_FRAMES: usize = 512;
pub const MAX_QUEUED_BYTES: usize = 1 << 20;
/// Venue clocks may lead ours by this much.
const MAX_FUTURE_MS: f64 = 5_000.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Venue {
    Binance,
    Okx,
    Bybit,
    Hyperliquid,
}

impl Venue {
    pub fn from_code(code: u32) -> Option<Self> {
        [Self::Binance, Self::Okx, Self::Bybit, Self::Hyperliquid]
            .get(code as usize)
            .copied()
    }
}

/// One decoded message. A missing side was not part of the update.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Update {
    pub instrument: usize,
    pub bid: Option<f64>,
    pub ask: Option<f64>,
    pub bid_size: Option<f64>,
    pub ask_size: Option<f64>,
    pub observed_at: f64,
}

#[derive(Clone, Copy, Default)]
struct Side {
    price: Option<f64>,
    size: Option<f64>,
    time: f64,
}

#[derive(Clone, Copy, Default)]
struct Quote {
    bid: Side,
    ask: Side,
    changed: bool,
}

struct Frame {
    end: usize,
    received_at: f64,
}

pub struct Feed {
    venue: Venue,
    stale_after_ms: f64,
    symbols: BTreeMap<String, usize>,
    quotes: Vec<Quote>,
    queue: String,
    frames: Vec<Frame>,
    next: usize,
    updates: Vec<Update>,
    last_successful_at: Option<f64>,
    recovered: bool,
}

impl Feed {
    pub fn new(venue: Venue, stale_after_ms: f64) -> Self {
        Feed {
            venue,
            stale_after_ms,
            symbols: BTreeMap::new(),
            quotes: Vec::new(),
            queue: String::new(),
            frames: Vec::new(),
            next: 0,
            updates: Vec::new(),
            last_successful_at: None,
            recovered: false,
        }
    }

    /// Instruments are addressed by the order in which they were added.
    pub fn add(&mut self, symbol: &str) {
        self.symbols.insert(symbol.to_owned(), self.quotes.len());
        self.quotes.push(Quote::default());
    }

    /// Forget everything learned on a closed connection.
    pub fn reset(&mut self) {
        self.quotes.fill(Quote::default());
        self.clear_queue();
        self.last_successful_at = None;
        self.recovered = false;
    }

    fn clear_queue(&mut self) {
        self.queue.clear();
        self.frames.clear();
        self.next = 0;
    }

    /// `false` when the queue cannot take the frame before a drain.
    pub fn push(&mut self, frame: &str, received_at: f64) -> bool {
        if self.frames.len() >= MAX_FRAMES || self.queue.len() + frame.len() > MAX_QUEUED_BYTES {
            return false;
        }
        self.queue.push_str(frame);
        self.frames.push(Frame {
            end: self.queue.len(),
            received_at,
        });
        true
    }

    /// Process queued frames. Stops at a frame that needs the reference decoder
    /// and returns it. Call again after its updates were applied.
    pub fn drain(&mut self) -> Option<(f64, &str)> {
        while let Some(&Frame { end, received_at }) = self.frames.get(self.next) {
            let start = self
                .next
                .checked_sub(1)
                .map_or(0, |last| self.frames[last].end);
            self.next += 1;
            let mut updates = std::mem::take(&mut self.updates);
            updates.clear();
            let decoded = decode(
                self.venue,
                &self.queue[start..end],
                &self.symbols,
                received_at,
                &mut updates,
            );
            if decoded.is_ok() {
                for update in &updates {
                    self.apply(*update, received_at);
                }
            }
            self.updates = updates;
            if decoded.is_err() {
                return Some((received_at, &self.queue[start..end]));
            }
        }
        self.clear_queue();
        None
    }

    /// Merge one update. A delta never refreshes the side it leaves out, and a
    /// new price never keeps the size quoted at the previous one.
    pub fn apply(&mut self, update: Update, received_at: f64) {
        let at = update.observed_at;
        let Some(quote) = self.quotes.get_mut(update.instrument) else {
            return;
        };
        if !at.is_finite() || at <= 0.0 || at > received_at + MAX_FUTURE_MS {
            return;
        }
        let mut merged = false;
        for (side, price, size) in [
            (&mut quote.bid, update.bid, update.bid_size),
            (&mut quote.ask, update.ask, update.ask_size),
        ] {
            if price.is_some() && at >= side.time {
                *side = Side {
                    price,
                    size,
                    time: at,
                };
                merged = true;
            }
        }
        if !merged {
            return;
        }
        quote.changed = true;
        let (bid, ask) = (
            quote.bid.price.unwrap_or(0.0),
            quote.ask.price.unwrap_or(0.0),
        );
        let observed_at = quote.bid.time.min(quote.ask.time);
        if bid <= 0.0 || ask == 0.0 || ask < bid || observed_at == 0.0 {
            return;
        }
        let last = self
            .last_successful_at
            .unwrap_or(0.0)
            .max(received_at.min(observed_at));
        self.last_successful_at = Some(last);
        self.recovered |= received_at - last <= self.stale_after_ms;
    }

    /// Report and clear what changed since the previous call:
    /// `recovered, last successful time`, then per changed quote its instrument,
    /// bid, ask, bid size, ask size and the time of its older side.
    pub fn take(&mut self, out: &mut Vec<f64>) -> usize {
        let value = |value: Option<f64>| value.unwrap_or(f64::NAN);
        out.clear();
        out.extend([
            f64::from(u8::from(self.recovered)),
            value(self.last_successful_at),
        ]);
        self.recovered = false;
        let mut rows = 0;
        for (index, quote) in self.quotes.iter_mut().enumerate() {
            if std::mem::take(&mut quote.changed) {
                let Quote { bid, ask, .. } = *quote;
                out.extend([
                    index as f64,
                    value(bid.price),
                    value(ask.price),
                    value(bid.size),
                    value(ask.size),
                    bid.time.min(ask.time),
                ]);
                rows += 1;
            }
        }
        rows
    }
}

/// Bid, ask, bid size and ask size as sent.
type Sides<'a> = [Option<Json<'a>>; 4];

struct Decoder<'a> {
    symbols: &'a BTreeMap<String, usize>,
    received_at: f64,
    updates: &'a mut Vec<Update>,
}

impl Decoder<'_> {
    fn push(
        &mut self,
        symbol: Option<&str>,
        sides: Sides,
        time: Option<Json>,
    ) -> Result<(), Defer> {
        let Some(&instrument) = symbol.and_then(|symbol| self.symbols.get(symbol)) else {
            return Ok(());
        };
        let number = |field: Option<Json>| field.map_or(Ok(None), Json::number);
        let [bid, ask, bid_size, ask_size] = sides;
        let update = Update {
            instrument,
            bid: number(bid)?,
            ask: number(ask)?,
            bid_size: number(bid_size)?,
            ask_size: number(ask_size)?,
            observed_at: number(time)?.unwrap_or(self.received_at),
        };
        if update.bid.is_some() || update.ask.is_some() {
            self.updates.push(update);
        }
        Ok(())
    }
}

fn text(field: Option<Json<'_>>) -> Option<Cow<'_, str>> {
    field.and_then(Json::text)
}

/// Decode one frame. Control messages, unknown symbols and text that is not
/// JSON yield no updates. On `Err` the updates are incomplete.
fn decode(
    venue: Venue,
    frame: &str,
    symbols: &BTreeMap<String, usize>,
    received_at: f64,
    updates: &mut Vec<Update>,
) -> Result<(), Defer> {
    let Some(root) = json::parse(frame)? else {
        return Ok(());
    };
    let mut out = Decoder {
        symbols,
        received_at,
        updates,
    };
    let is = |field: Option<Json>, name: &str| text(field).as_deref() == Some(name);
    match venue {
        Venue::Binance => {
            // Combined streams wrap the event in `data`.
            let [data] = root.fields(["data"]);
            let event = data
                .filter(|data| data.is_object() || data.is_array())
                .unwrap_or(root);
            let [symbol, bid, ask, bid_size, ask_size, time] =
                event.fields(["s", "b", "a", "B", "A", "E"]);
            out.push(
                text(symbol).as_deref(),
                [bid, ask, bid_size, ask_size],
                time,
            )
        }
        Venue::Okx => {
            let [arg, data] = root.fields(["arg", "data"]);
            let [channel, symbol] = arg.map_or([None; 2], |arg| arg.fields(["channel", "instId"]));
            let (true, Some(symbol), Some(data)) = (is(channel, "tickers"), text(symbol), data)
            else {
                return Ok(());
            };
            for row in data.items() {
                if row.is_null() {
                    return Err(Defer); // The reference fails the connection.
                }
                let [bid, ask, bid_size, ask_size, time] =
                    row.fields(["bidPx", "askPx", "bidSz", "askSz", "ts"]);
                out.push(Some(&symbol), [bid, ask, bid_size, ask_size], time)?;
            }
            Ok(())
        }
        Venue::Bybit => {
            let [op, reply, topic, time, data] =
                root.fields(["op", "ret_msg", "topic", "ts", "data"]);
            if is(op, "pong") || is(reply, "pong") {
                return Ok(());
            }
            let topic = text(topic);
            let symbol = topic
                .as_deref()
                .and_then(|topic| topic.strip_prefix("tickers."));
            let sides = data.map_or([None; 4], |data| {
                data.fields(["bid1Price", "ask1Price", "bid1Size", "ask1Size"])
            });
            out.push(symbol, sides, time)
        }
        Venue::Hyperliquid => {
            let [channel, data] = root.fields(["channel", "data"]);
            if !is(channel, "bbo") {
                return Ok(());
            }
            let [symbol, time, book] =
                data.map_or([None; 3], |data| data.fields(["coin", "time", "bbo"]));
            let mut sides = book.into_iter().flat_map(Json::items);
            let mut side = || {
                sides
                    .next()
                    .map_or([None; 2], |side| side.fields(["px", "sz"]))
            };
            let ([bid, bid_size], [ask, ask_size]) = (side(), side());
            out.push(
                text(symbol).as_deref(),
                [bid, ask, bid_size, ask_size],
                time,
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: f64 = 1_700_000_000_000.0;

    fn feed(venue: Venue) -> Feed {
        let mut feed = Feed::new(venue, 30_000.0);
        feed.add("BTC");
        feed
    }

    fn rows(feed: &mut Feed) -> Vec<f64> {
        let mut out = Vec::new();
        feed.take(&mut out);
        out
    }

    #[test]
    fn decodes_each_venue() {
        for (venue, frame) in [
            (
                Venue::Binance,
                r#"{"stream":"x","data":{"s":"BTC","b":"100","B":"2","a":"101","A":"3","E":1700000000000}}"#,
            ),
            (
                Venue::Okx,
                r#"{"arg":{"channel":"tickers","instId":"BTC"},"data":[{"bidPx":"100","bidSz":"2","askPx":"101","askSz":"3","ts":"1700000000000"}]}"#,
            ),
            (
                Venue::Bybit,
                r#"{"topic":"tickers.BTC","ts":1700000000000,"data":{"bid1Price":"100","bid1Size":"2","ask1Price":"101","ask1Size":"3"}}"#,
            ),
            (
                Venue::Hyperliquid,
                r#"{"channel":"bbo","data":{"coin":"BTC","time":1700000000000,"bbo":[{"px":"100","sz":"2","n":1},{"px":"101","sz":"3","n":1}]}}"#,
            ),
        ] {
            let mut feed = feed(venue);
            assert!(feed.push(frame, NOW + 5.0));
            assert!(feed.drain().is_none());
            assert_eq!(
                rows(&mut feed),
                [1.0, NOW, 0.0, 100.0, 101.0, 2.0, 3.0, NOW],
                "{venue:?}"
            );
            assert_eq!(rows(&mut feed), [0.0, NOW], "changes are reported once");
        }
    }

    #[test]
    fn merges_deltas_by_side() {
        let mut feed = feed(Venue::Bybit);
        for (ts, data) in [
            (
                NOW,
                r#"{"bid1Price":"100","bid1Size":"1","ask1Price":"102","ask1Size":"2"}"#,
            ),
            (NOW + 40_000.0, r#"{"bid1Price":"101"}"#),
            (NOW - 1.0, r#"{"bid1Price":"99","ask1Price":"100"}"#),
            (NOW + 50_001.0, r#"{"bid1Price":"98"}"#),
        ] {
            assert!(feed.push(
                &format!(r#"{{"topic":"tickers.BTC","ts":{ts},"data":{data}}}"#),
                NOW + 45_000.0
            ));
        }
        assert!(feed.drain().is_none());
        let out = rows(&mut feed);
        // The untouched ask keeps the pair old. An absent size is not carried over.
        assert_eq!(out[..5], [0.0, NOW, 0.0, 101.0, 102.0]);
        assert!(out[5].is_nan());
        assert_eq!(out[6..], [2.0, NOW]);
        feed.reset();
        assert!(rows(&mut feed)[1].is_nan());
    }

    #[test]
    fn bounds_the_queue_without_losing_frames() {
        let mut feed = feed(Venue::Binance);
        let frame = |bid: usize| format!(r#"{{"s":"BTC","b":{bid},"a":100000}}"#);
        for i in 0..MAX_FRAMES {
            assert!(feed.push(&frame(i + 1), NOW));
        }
        assert!(!feed.push(&frame(9_999), NOW));
        assert!(feed.drain().is_none());
        assert_eq!(rows(&mut feed)[3], MAX_FRAMES as f64);
        assert!(feed.push(&frame(9_999), NOW));
        assert!(!feed.push(&" ".repeat(MAX_QUEUED_BYTES), NOW));
        assert!(feed.drain().is_none());
        assert_eq!(rows(&mut feed)[3], 9_999.0);
    }

    #[test]
    fn defers_in_order() {
        let mut feed = feed(Venue::Binance);
        for bid in [r#""100""#, r#""0x65""#, r#""102""#] {
            assert!(feed.push(&format!(r#"{{"s":"BTC","b":{bid},"a":"103"}}"#), NOW));
        }
        let deferred = feed.drain().map(|(at, frame)| (at, frame.to_owned()));
        assert_eq!(
            deferred,
            Some((NOW, r#"{"s":"BTC","b":"0x65","a":"103"}"#.to_owned()))
        );
        assert_eq!(rows(&mut feed)[3], 100.0);
        assert!(feed.drain().is_none());
        assert_eq!(rows(&mut feed)[3], 102.0);
        // A null row fails the connection in the reference, even without a match.
        let mut okx = self::feed(Venue::Okx);
        assert!(okx.push(
            r#"{"arg":{"channel":"tickers","instId":"ETH"},"data":[null]}"#,
            NOW
        ));
        assert!(okx.drain().is_some());
    }
}
