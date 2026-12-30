//! One instance per snapshot worker or browser session. JS fills the input
//! prefix of a Rust-owned buffer and copies the result suffix before reuse.
mod kernels;
mod peers;
#[cfg(feature = "venues")]
mod venues;

use std::cell::RefCell;

thread_local! {
    static BUFFER: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn abi_version() -> u32 {
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn prepare(len: usize) -> *mut f64 {
    // Limit a single request to 32 MiB. No caller-supplied pointers.
    if len == 0 || len > 4 * 1024 * 1024 {
        return std::ptr::null_mut();
    }
    BUFFER.with_borrow_mut(|buf| {
        buf.resize(len, 0.0);
        buf.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn rolling_drawdowns(window: usize, interval_ms: f64) -> bool {
    BUFFER.with_borrow_mut(|buf| {
        if !buf.len().is_multiple_of(4) {
            return false;
        }
        let inputs = buf.len() / 4 * 3;
        let (rows, out) = buf.split_at_mut(inputs);
        kernels::drawdowns(rows, window, interval_ms, out);
        true
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn summarize_stress() -> bool {
    BUFFER.with_borrow_mut(|buf| {
        if buf.len() < 8 {
            return false;
        }
        let inputs = buf.len() - 8;
        let (values, out) = buf.split_at_mut(inputs);
        out.copy_from_slice(&kernels::stress(values));
        true
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn moving_average(period: usize) -> bool {
    BUFFER.with_borrow_mut(|buf| {
        if period == 0 || !buf.len().is_multiple_of(2) {
            return false;
        }
        let inputs = buf.len() / 2;
        let (values, out) = buf.split_at_mut(inputs);
        kernels::ema(values, period, out);
        true
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn peer_medians() -> bool {
    BUFFER.with_borrow_mut(|buf| {
        if !buf.len().is_multiple_of(2) {
            return false;
        }
        let inputs = buf.len() / 2;
        let (values, out) = buf.split_at_mut(inputs);
        peers::medians(values, out);
        true
    })
}

// Continue only from a confirmed seed in the unchanged part of this series.
#[unsafe(no_mangle)]
pub extern "C" fn ema_suffix(period: usize, seed: f64) -> bool {
    BUFFER.with_borrow_mut(|buf| {
        if period == 0 || !buf.len().is_multiple_of(2) {
            return false;
        }
        let n = buf.len() / 2;
        let (values, out) = buf.split_at_mut(n);
        let multiplier = 2.0 / (period as f64 + 1.0);
        let mut current = seed;
        for (value, slot) in values.iter().zip(out) {
            current = value * multiplier + current * (1.0 - multiplier);
            *slot = current;
        }
        true
    })
}

#[cfg(not(target_arch = "wasm32"))]
mod history;
