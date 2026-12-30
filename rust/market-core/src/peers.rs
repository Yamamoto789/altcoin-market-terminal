//! Sector benchmark at a single bar, excluding the symbol being scored.
//! Keep output in input order, including when several returns are equal.
pub fn medians(values: &[f64], out: &mut [f64]) {
    if values.len() < 3 {
        out.fill(f64::NAN);
        return;
    }
    let mut order: Vec<usize> = (0..values.len()).collect();
    order.sort_by(|&a, &b| {
        values[a]
            .partial_cmp(&values[b])
            .unwrap_or_else(|| values[a].is_nan().cmp(&values[b].is_nan()))
    });
    let lower = (values.len() - 2) / 2;
    let upper = (values.len() - 1) / 2;
    for (rank, &symbol) in order.iter().enumerate() {
        let peer = |k: usize| values[order[k + usize::from(k >= rank)]];
        out[symbol] = (peer(lower) + peer(upper)) / 2.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tied_and_untied_peers() {
        let mut out = [0.0; 4];
        medians(&[7.0, -3.0, 7.0, 0.0], &mut out);
        assert_eq!(out, [0.0, 7.0, 0.0, 7.0]);
        medians(&[4.0, 1.0, 3.0], &mut out[..3]);
        assert_eq!(out[..3], [2.0, 3.5, 2.5]);
        medians(&[4.0, 1.0], &mut out[..2]);
        assert!(out[..2].iter().all(|v| v.is_nan()));
    }
}
