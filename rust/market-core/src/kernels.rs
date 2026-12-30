//! Numeric kernels that reproduce the TypeScript reference bit for bit.
//!
//! Reference: `marketStressDiagnostics` and `stressDiagnosticFromValues` in
//! `server/domain/eventDetector.ts`, plus `statistics.ts` and `ema.ts`. Keep the
//! order of every floating-point operation in step with those files.
//!
//! Inputs must be finite. NaN in an output marks a bar without a value.

use std::cmp::Ordering;

/// Percentage below the rolling `window`-bar high at each close.
///
/// `rows` holds interleaved `t, h, c` triples and `out` one slot per bar. A slot
/// is NaN during warmup, when the window spans a gap (two neighbouring bars not
/// exactly `interval_ms` apart), or when the rolling high is not positive. A
/// `window` of 0 behaves like 1, as in the reference.
///
/// # Panics
///
/// If `rows` does not hold exactly one triple per `out` slot.
pub fn drawdowns(rows: &[f64], window: usize, interval_ms: f64, out: &mut [f64]) {
    let (bars, rest) = rows.as_chunks::<3>();
    assert!(
        rest.is_empty() && bars.len() == out.len(),
        "rows must hold one t,h,c triple per out slot"
    );
    let window = window.max(1);
    let mut start = 0;
    while start < bars.len() {
        let mut end = start + 1;
        while end < bars.len() && bars[end][0] - bars[end - 1][0] == interval_ms {
            end += 1;
        }
        gapless_drawdowns(&bars[start..end], window, &mut out[start..end]);
        start = end;
    }
}

/// Block-based rolling maximum (van Herk/Gil-Werman): O(n) for any window, with
/// no allocation and no data-dependent branches.
///
/// Bars are cut into blocks of `window`. Any window is then a suffix of one block
/// followed by a prefix of the next, so its high is the larger of the two maxima.
fn gapless_drawdowns(bars: &[[f64; 3]], window: usize, out: &mut [f64]) {
    if bars.len() < window {
        out.fill(f64::NAN);
        return;
    }
    // `out` first holds the running high of each block up to that bar.
    for (block, highs) in bars.chunks(window).zip(out.chunks_mut(window)) {
        let mut high = f64::NEG_INFINITY;
        for (bar, slot) in block.iter().zip(highs) {
            high = larger(high, bar[1]);
            *slot = high;
        }
    }
    // Windows starting in one block end in slots no other block reads or writes,
    // so each running high is consumed exactly when it is overwritten.
    for (index, block) in bars.chunks_exact(window).enumerate() {
        let first_end = index * window + window - 1;
        let mut suffix_high = f64::NEG_INFINITY;
        for (offset, bar) in block.iter().enumerate().rev() {
            suffix_high = larger(suffix_high, bar[1]);
            let end = first_end + offset;
            if let (Some(slot), Some(last)) = (out.get_mut(end), bars.get(end)) {
                let high = larger(suffix_high, *slot);
                *slot = if high > 0.0 {
                    (last[2] - high) / high * 100.0
                } else {
                    f64::NAN
                };
            }
        }
    }
    out[..window - 1].fill(f64::NAN);
}

/// Compiles to a compare and select, unlike `f64::max` with its NaN handling.
fn larger(a: f64, b: f64) -> f64 {
    if a > b { a } else { b }
}

/// Cross-section statistics: median, p25, p10, percentage of values at or below
/// -10, -15, -20 and -30, then the median absolute deviation.
///
/// Sorts `values` in place. Every statistic is 0 for an empty slice. Drop the NaN
/// slots written by [`drawdowns`] before calling.
pub fn stress(values: &mut [f64]) -> [f64; 8] {
    if values.is_empty() {
        return [0.0; 8];
    }
    // Stable like Array.prototype.sort, which keeps -0 and 0 in input order.
    values.sort_by(ascending);
    let sorted = &*values;
    let center = median(sorted);
    let breadth = |limit: f64| {
        sorted.partition_point(|&value| value <= limit) as f64 / sorted.len() as f64 * 100.0
    };
    [
        center,
        percentile(sorted, 0.25),
        percentile(sorted, 0.10),
        breadth(-10.0),
        breadth(-15.0),
        breadth(-20.0),
        breadth(-30.0),
        median_deviation(sorted, center),
    ]
}

/// Numeric order with NaN last. The order stays total, so sorting never panics.
fn ascending(a: &f64, b: &f64) -> Ordering {
    a.partial_cmp(b)
        .unwrap_or_else(|| a.is_nan().cmp(&b.is_nan()))
}

/// `sorted` must not be empty.
fn median(sorted: &[f64]) -> f64 {
    let middle = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[middle]
    } else {
        (sorted[middle - 1] + sorted[middle]) / 2.0
    }
}

/// `sorted` must not be empty and `p` must lie in 0..=1.
fn percentile(sorted: &[f64], p: f64) -> f64 {
    let index = (sorted.len() - 1) as f64 * p;
    let (lower, upper) = (index.floor(), index.ceil());
    let low = sorted[lower as usize];
    if lower == upper {
        return low;
    }
    low + (sorted[upper as usize] - low) * (index - lower)
}

/// Median of `|value - center|` without a second sort: deviations only grow when
/// walking outwards from `center`, so merging both sides yields them in order.
fn median_deviation(sorted: &[f64], center: f64) -> f64 {
    let split = sorted.partition_point(|&value| value < center);
    let deviation = |value: &f64| (value - center).abs();
    let mut below = sorted[..split].iter().rev().map(deviation).peekable();
    let mut above = sorted[split..].iter().map(deviation).peekable();
    let (mut previous, mut current) = (0.0, 0.0);
    for _ in 0..=sorted.len() / 2 {
        let take_below = match (below.peek(), above.peek()) {
            (Some(low), Some(high)) => low <= high,
            (low, _) => low.is_some(),
        };
        let next = if take_below {
            below.next()
        } else {
            above.next()
        };
        previous = current;
        current = next.unwrap_or(current);
    }
    if sorted.len() % 2 == 1 {
        current
    } else {
        (previous + current) / 2.0
    }
}

/// Exponential moving average seeded with the simple mean of the first `period`
/// values. Slots before the seed are NaN, as is every slot when `period` is 0 or
/// exceeds the number of values.
///
/// # Panics
///
/// If `out` and `values` differ in length.
pub fn ema(values: &[f64], period: usize, out: &mut [f64]) {
    assert!(
        values.len() == out.len(),
        "out must hold one slot per value"
    );
    if period == 0 || values.len() < period {
        out.fill(f64::NAN);
        return;
    }
    let (seed, rest) = values.split_at(period);
    // Start at +0 like the reference. `Iterator::sum` starts at -0.
    let mut current = seed.iter().fold(0.0, |sum, value| sum + value) / period as f64;
    out[..period - 1].fill(f64::NAN);
    out[period - 1] = current;
    let multiplier = 2.0 / (period as f64 + 1.0);
    for (value, slot) in rest.iter().zip(&mut out[period..]) {
        current = value * multiplier + current * (1.0 - multiplier);
        *slot = current;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAN: f64 = f64::NAN;

    /// Bitwise equality, except that any NaN matches any NaN.
    #[track_caller]
    fn assert_same(actual: &[f64], expected: &[f64]) {
        assert_eq!(actual.len(), expected.len());
        for (index, (a, e)) in actual.iter().zip(expected).enumerate() {
            assert!(
                a.to_bits() == e.to_bits() || a.is_nan() && e.is_nan(),
                "index {index}: {a:?} != {e:?}"
            );
        }
    }

    fn run_drawdowns(bars: &[[f64; 3]], window: usize, interval_ms: f64) -> Vec<f64> {
        // Start from a stale value to prove that every slot gets written.
        let mut out = vec![123.0; bars.len()];
        drawdowns(bars.as_flattened(), window, interval_ms, &mut out);
        out
    }

    fn run_ema(values: &[f64], period: usize) -> Vec<f64> {
        let mut out = vec![123.0; values.len()];
        ema(values, period, &mut out);
        out
    }

    struct Random(u64);

    impl Random {
        /// Uniform in 0..1 (xorshift64).
        fn unit(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 11) as f64 / (1u64 << 53) as f64
        }

        fn below(&mut self, limit: usize) -> usize {
            (self.unit() * limit as f64) as usize
        }
    }

    /// Direct transcription of `drawdownsAt`, the quadratic reference.
    fn naive_drawdowns(bars: &[[f64; 3]], window: usize, interval_ms: f64) -> Vec<f64> {
        (0..bars.len())
            .map(|end| {
                if end + 1 < window {
                    return NAN;
                }
                let slice = &bars[end + 1 - window..=end];
                if slice.windows(2).any(|w| w[1][0] - w[0][0] != interval_ms) {
                    return NAN;
                }
                let high = slice.iter().map(|bar| bar[1]).fold(f64::MIN, f64::max);
                if high > 0.0 {
                    (bars[end][2] - high) / high * 100.0
                } else {
                    NAN
                }
            })
            .collect()
    }

    /// Direct transcription of `statistics.ts`, sorting for every statistic.
    fn naive_stress(values: &[f64]) -> [f64; 8] {
        let sort = |values: &[f64]| {
            let mut sorted = values.to_vec();
            sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
            sorted
        };
        let median = |values: &[f64]| {
            let (sorted, middle) = (sort(values), values.len() / 2);
            if values.len() % 2 == 1 {
                sorted[middle]
            } else {
                (sorted[middle - 1] + sorted[middle]) / 2.0
            }
        };
        let percentile = |p: f64| {
            let (sorted, index) = (sort(values), (values.len() - 1) as f64 * p);
            let (lower, upper) = (index.floor() as usize, index.ceil() as usize);
            if lower == upper {
                return sorted[lower];
            }
            sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower as f64)
        };
        let breadth = |limit: f64| {
            values.iter().filter(|&&value| value <= limit).count() as f64 / values.len() as f64
                * 100.0
        };
        let center = median(values);
        let deviations: Vec<f64> = values.iter().map(|value| (value - center).abs()).collect();
        [
            center,
            percentile(0.25),
            percentile(0.10),
            breadth(-10.0),
            breadth(-15.0),
            breadth(-20.0),
            breadth(-30.0),
            median(&deviations),
        ]
    }

    // Expected values in the `matches_typescript` tests were printed by the
    // TypeScript reference under Node.

    #[test]
    fn drawdowns_matches_typescript() {
        let bars = [
            [0.0, 1.3, 1.1],
            [10.0, 1.7, 1.2],
            [20.0, 1.1, 0.9],
            [30.0, 1.25, 1.24],
            [40.0, 2.1, 1.9],
            [50.0, 1.9, 1.6],
            [60.0, 1.8, 0.7],
        ];
        let expected = [
            NAN,
            NAN,
            -47.05882352941176,
            -27.058823529411764,
            -9.52380952380953,
            -23.809523809523807,
            -66.66666666666667,
        ];
        assert_same(&run_drawdowns(&bars, 3, 10.0), &expected);
    }

    #[test]
    fn drawdowns_restarts_warmup_after_a_gap() {
        // The 100 high before the gap must not leak into later windows.
        let bars = [
            [0.0, 100.0, 90.0],
            [1.0, 80.0, 75.0],
            [3.0, 50.0, 40.0],
            [4.0, 40.0, 30.0],
            [4.0, 40.0, 20.0], // Duplicate timestamp, also a gap.
            [5.0, 10.0, 10.0],
        ];
        assert_same(
            &run_drawdowns(&bars, 2, 1.0),
            &[NAN, -25.0, NAN, -40.0, NAN, -75.0],
        );
    }

    #[test]
    fn drawdowns_handles_window_edges() {
        let bars = [[0.0, 10.0, 5.0], [1.0, 20.0, 20.0], [2.0, 10.0, 15.0]];
        let own_high = [-50.0, 0.0, 50.0];
        assert_same(&run_drawdowns(&bars, 0, 1.0), &own_high);
        assert_same(&run_drawdowns(&bars, 1, 1.0), &own_high);
        assert_same(&run_drawdowns(&bars, 3, 1.0), &[NAN, NAN, -25.0]);
        assert_same(&run_drawdowns(&bars, 4, 1.0), &[NAN; 3]);
        assert_same(&run_drawdowns(&bars, usize::MAX, 1.0), &[NAN; 3]);
        assert_same(&run_drawdowns(&[], 3, 1.0), &[]);
    }

    #[test]
    fn drawdowns_skips_non_positive_highs() {
        let bars = [
            [0.0, 0.0, 0.0],
            [1.0, -1.0, -2.0],
            [2.0, 4.0, 3.0],
            [3.0, 0.0, 1.0],
            [4.0, -0.0, 1.0],
        ];
        assert_same(
            &run_drawdowns(&bars, 2, 1.0),
            &[NAN, NAN, -25.0, -75.0, NAN],
        );
    }

    #[test]
    fn drawdowns_matches_the_naive_scan() {
        let mut random = Random(0x9e37_79b9_7f4a_7c15);
        for _ in 0..2_000 {
            let gap_rate = [0.0, 0.03, 0.3][random.below(3)];
            let mut t = 1_700_000_000_000.0;
            let bars: Vec<[f64; 3]> = (0..random.below(70))
                .map(|_| {
                    let step = if random.unit() < gap_rate { 2.0 } else { 1.0 };
                    t += 900_000.0 * step;
                    // Coarse highs produce ties and a few non-positive windows.
                    let high = (random.unit() * 12.0).floor() / 4.0;
                    [t, high, high * random.unit()]
                })
                .collect();
            let window = 1 + random.below(24);
            assert_same(
                &run_drawdowns(&bars, window, 900_000.0),
                &naive_drawdowns(&bars, window, 900_000.0),
            );
        }
    }

    #[test]
    #[should_panic(expected = "one t,h,c triple per out slot")]
    fn drawdowns_rejects_mismatched_lengths() {
        drawdowns(&[0.0, 1.0, 1.0, 2.0], 1, 1.0, &mut [0.0]);
    }

    #[test]
    fn stress_matches_typescript() {
        assert_same(
            &stress(&mut [-12.3, -4.7, -31.9, -10.0, -15.1, -20.0, -0.3]),
            &[
                -12.3,
                -17.55,
                -24.759999999999998,
                71.42857142857143,
                42.857142857142854,
                28.57142857142857,
                14.285714285714285,
                7.6000000000000005,
            ],
        );
        assert_same(
            &stress(&mut [-8.1, -10.2, -44.4, -3.3, -17.7, -29.9]),
            &[
                -13.95,
                -26.849999999999998,
                -37.15,
                66.66666666666666,
                50.0,
                33.33333333333333,
                16.666666666666664,
                8.25,
            ],
        );
    }

    #[test]
    fn stress_handles_small_inputs() {
        assert_same(&stress(&mut []), &[0.0; 8]);
        assert_same(
            &stress(&mut [-15.0]),
            &[-15.0, -15.0, -15.0, 100.0, 100.0, 0.0, 0.0, 0.0],
        );
        assert_same(
            &stress(&mut [0.0, -30.0]),
            &[-15.0, -22.5, -27.0, 50.0, 50.0, 50.0, 50.0, 15.0],
        );
    }

    #[test]
    fn stress_keeps_signed_zeros_in_input_order() {
        assert_same(&stress(&mut [0.0, -0.0, 0.0])[..1], &[-0.0]);
        assert_same(&stress(&mut [-0.0, 0.0, -0.0])[..1], &[0.0]);
    }

    #[test]
    fn stress_does_not_panic_on_nan() {
        let mut random = Random(7);
        let mut values: Vec<f64> = (0..500)
            .map(|_| match random.below(3) {
                0 => NAN,
                _ => -random.unit(),
            })
            .collect();
        stress(&mut values);
        stress(&mut [NAN]);
    }

    #[test]
    fn stress_matches_the_naive_statistics() {
        let mut random = Random(0x2545_f491_4f6c_dd1d);
        for _ in 0..4_000 {
            // Whole numbers hit the breadth limits and tie many deviations.
            let whole = random.below(2) == 0;
            let mut values: Vec<f64> = (0..1 + random.below(60))
                .map(|_| {
                    let value = 5.0 - random.unit() * 45.0;
                    if whole { value.round() } else { value }
                })
                .collect();
            let expected = naive_stress(&values);
            assert_same(&stress(&mut values), &expected);
        }
    }

    #[test]
    fn ema_matches_typescript() {
        assert_same(
            &run_ema(&[0.1, 0.2, 0.3, 0.7, 1.1, 0.9], 3),
            &[NAN, NAN, 0.20000000000000004, 0.45, 0.775, 0.8375],
        );
    }

    #[test]
    fn ema_handles_period_edges() {
        let values = [1.0, 2.0, 6.0];
        assert_same(&run_ema(&values, 0), &[NAN; 3]);
        assert_same(&run_ema(&values, 1), &values);
        assert_same(&run_ema(&values, 3), &[NAN, NAN, 3.0]);
        assert_same(&run_ema(&values, 4), &[NAN; 3]);
        assert_same(&run_ema(&values, usize::MAX), &[NAN; 3]);
        assert_same(&run_ema(&[], 1), &[]);
    }

    #[test]
    fn ema_seed_starts_at_positive_zero() {
        assert_same(&run_ema(&[-0.0, -0.0], 2), &[NAN, 0.0]);
    }

    #[test]
    #[should_panic(expected = "one slot per value")]
    fn ema_rejects_mismatched_lengths() {
        ema(&[1.0, 2.0], 1, &mut [0.0]);
    }
}
