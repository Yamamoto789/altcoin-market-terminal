//! CPU-parallel point-in-time replay. Each symbol has an independent prefix
//! sum and rolling high. Never split a symbol across thread boundaries.
use super::{BUFFER, kernels};

struct Settings {
    interval: f64,
    window: usize,
    days: usize,
    day_bars: usize,
    required: usize,
}

fn features(block: &mut [f64], cfg: &Settings) {
    let n = block.len() / 7;
    let (input, output) = block.split_at_mut(5 * n);
    let (drawdowns, liquidity) = output.split_at_mut(n);
    let rows = input.as_chunks::<5>().0;
    let mut triples = Vec::with_capacity(n * 3);
    let mut prefix = Vec::with_capacity(n + 1);
    prefix.push(0.0);
    let mut run = 0;
    let mut days = Vec::with_capacity(cfg.days.min(n));
    liquidity.fill(f64::NAN);
    for (i, &[t, close_at, h, c, volume]) in rows.iter().enumerate() {
        let closed = close_at == t + cfg.interval - 1.0;
        if closed && h.is_finite() && c.is_finite() && c > 0.0 && h >= c {
            triples.extend_from_slice(&[t, h, c]);
        } else {
            // NaN timestamps split both neighbouring rolling windows.
            triples.extend_from_slice(&[f64::NAN, 0.0, 0.0]);
        }
        let valid = closed && volume.is_finite() && volume >= 0.0;
        prefix.push(prefix[i] + if valid { volume } else { 0.0 });
        if i > 0 && t - rows[i - 1][0] != cfg.interval {
            run = 0;
        }
        run = if valid { run + 1 } else { 0 };
        if run < cfg.required {
            continue;
        }
        days.clear();
        let start = i + 1 - cfg.days * cfg.day_bars;
        for day in 0..cfg.days {
            let from = start + day * cfg.day_bars;
            days.push(prefix[from + cfg.day_bars] - prefix[from]);
        }
        days.sort_unstable_by(f64::total_cmp);
        let mid = cfg.days / 2;
        let value = if cfg.days.is_multiple_of(2) {
            (days[mid - 1] + days[mid]) / 2.0
        } else {
            days[mid]
        };
        if value.is_finite() && value > 0.0 {
            liquidity[i] = value;
        }
    }
    kernels::drawdowns(&triples, cfg.window, cfg.interval, drawdowns);
}

// Layout: six settings/counter slots, then blocks of length + 5n inputs + 2n outputs.
#[unsafe(no_mangle)]
pub extern "C" fn history_features() -> bool {
    BUFFER.with_borrow_mut(|buf| {
        if buf.len() < 7 {
            return false;
        }
        let (header, mut rest) = buf.split_at_mut(6);
        if header[..5]
            .iter()
            .any(|x| !x.is_finite() || *x < 1.0 || x.fract() != 0.0)
        {
            return false;
        }
        let interval = header[1];
        let day_bars = (86_400_000.0 / interval).round() as usize;
        let days = header[2] as usize;
        let Some(lookback) = days.checked_mul(day_bars) else {
            return false;
        };
        if lookback == 0 {
            return false;
        }
        let cfg = Settings {
            interval,
            window: header[0] as usize,
            days,
            day_bars,
            required: lookback.max(header[3] as usize),
        };
        let mut blocks = Vec::new();
        while let Some((&mut count, tail)) = rest.split_first_mut() {
            if count < 1.0 || count.fract() != 0.0 || count > (tail.len() / 7) as f64 {
                return false;
            }
            let (block, next) = tail.split_at_mut(7 * count as usize);
            blocks.push(block);
            rest = next;
        }
        let workers = (header[4] as usize).min(8).min(blocks.len());
        let size = blocks.len().div_ceil(workers);
        header[5] = blocks.len().div_ceil(size) as f64;
        std::thread::scope(|scope| {
            for chunk in blocks.chunks_mut(size) {
                let config = &cfg;
                let work = move || {
                    for block in chunk {
                        features(block, config);
                    }
                };
                if workers == 1 {
                    work();
                } else if std::thread::Builder::new()
                    .spawn_scoped(scope, work)
                    .is_err()
                {
                    return false;
                }
            }
            true
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parallel_blocks_preserve_gaps_and_liquidity_order() {
        let mut batch = vec![2., 43_200_000., 2., 4., 2., 0.];
        for scale in [1., 2.] {
            batch.push(5.);
            for i in [0, 1, 2, 3, 5] {
                let t = f64::from(i) * 43_200_000.;
                batch.extend([t, t + 43_200_000. - 1., 100., 75., f64::from(i + 1) * scale]);
            }
            batch.extend([0.; 10]);
        }
        BUFFER.set(batch);
        assert!(history_features());
        BUFFER.with_borrow(|buf| {
            assert_eq!(buf[5], 2.);
            for (block, expected) in buf[6..].chunks_exact(36).zip([5., 10.]) {
                let dd = &block[26..31];
                assert!(dd[0].is_nan() && dd[4].is_nan());
                assert_eq!(&dd[1..4], &[-25.; 3]);
                assert!(block[31..34].iter().all(|x| x.is_nan()));
                assert_eq!(block[34], expected);
                assert!(block[35].is_nan());
            }
        });
    }

    #[test]
    fn rejects_incomplete_or_invalid_batches() {
        for len in [0., 1., 1.5, f64::NAN, f64::INFINITY] {
            BUFFER.set(vec![1., 900_000., 7., 200., 4., 0., len]);
            assert!(!history_features());
        }
    }
}
