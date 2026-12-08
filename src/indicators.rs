//! Technical indicators.
//!
//! A thin adapter over [`ta`](https://github.com/greyblake/ta-rs) (MIT, 880★).
//! The crate gives incremental indicators with a `Next` trait, which is the right
//! shape for both callers here:
//!
//! - the backtester walks a series once and asks for the value at each bar;
//! - the loop asks once per tick and must not rescan history.
//!
//! ## Warm-up is ours, not theirs
//!
//! `ta` seeds its EMAs on the first bar and returns a value immediately. That is
//! deliberate on their side (no validation, no warm-up) and wrong for a signal:
//! an RSI computed from three bars is noise. Every series here masks the first
//! N values so a strategy can never trade on a half-formed indicator. The masks
//! are the only thing this module adds to the library's arithmetic.
//!
//! Values are `Option<f64>` for that reason, and `None` means "not yet".

use serde::{Deserialize, Serialize};
use ta::indicators::{
    AverageTrueRange, BollingerBands, MovingAverageConvergenceDivergence, RelativeStrengthIndex,
};
use ta::{DataItem, Next};

use crate::commands::Bar;

/// Periods for the standard set. Defaults match the common textbook values.
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct IndicatorConfig {
    pub rsi_period: usize,
    pub atr_period: usize,
    pub macd_fast: usize,
    pub macd_slow: usize,
    pub macd_signal: usize,
    pub bb_period: usize,
    pub bb_multiplier: f64,
}

impl Default for IndicatorConfig {
    fn default() -> Self {
        Self {
            rsi_period: 14,
            atr_period: 14,
            macd_fast: 12,
            macd_slow: 26,
            macd_signal: 9,
            bb_period: 20,
            bb_multiplier: 2.0,
        }
    }
}

impl IndicatorConfig {
    /// Keep periods inside what a 220-day fetch can warm up.
    fn sanitized(mut self) -> Self {
        self.rsi_period = self.rsi_period.clamp(2, 200);
        self.atr_period = self.atr_period.clamp(2, 200);
        self.macd_fast = self.macd_fast.clamp(2, 200);
        self.macd_slow = self.macd_slow.clamp(self.macd_fast + 1, 300);
        self.macd_signal = self.macd_signal.clamp(1, 100);
        self.bb_period = self.bb_period.clamp(2, 200);
        if !self.bb_multiplier.is_finite() || self.bb_multiplier <= 0.0 {
            self.bb_multiplier = 2.0;
        }
        self
    }
}

/// The latest read of every indicator, for the technicals strip and for sizing.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Technicals {
    pub close: f64,
    pub rsi: Option<f64>,
    pub macd: Option<f64>,
    pub macd_signal: Option<f64>,
    pub macd_histogram: Option<f64>,
    pub atr: Option<f64>,
    /// ATR as a percentage of the close, the number position sizing uses.
    pub atr_pct: Option<f64>,
    pub bb_upper: Option<f64>,
    pub bb_middle: Option<f64>,
    pub bb_lower: Option<f64>,
    pub bars: usize,
}

fn item(bar: &Bar) -> DataItem {
    DataItem::builder()
        .open(bar.open)
        .high(bar.high)
        .low(bar.low)
        .close(bar.close)
        .volume(bar.volume)
        .build()
        .expect("a Bar always has finite OHLC fields")
}

/// RSI series. `None` until `period` changes have been seen.
pub fn rsi_series(bars: &[Bar], period: usize) -> Vec<Option<f64>> {
    let period = period.clamp(2, 200);
    let mut rsi = RelativeStrengthIndex::new(period).expect("period is clamped");
    bars.iter()
        .enumerate()
        .map(|(index, bar)| {
            let value = rsi.next(bar.close);
            (index >= period && value.is_finite()).then_some(value)
        })
        .collect()
}

/// MACD series as `(macd, signal, histogram)`.
pub fn macd_series(
    bars: &[Bar],
    fast: usize,
    slow: usize,
    signal: usize,
) -> (Vec<Option<f64>>, Vec<Option<f64>>, Vec<Option<f64>>) {
    let config = IndicatorConfig {
        macd_fast: fast,
        macd_slow: slow,
        macd_signal: signal,
        ..Default::default()
    }
    .sanitized();
    let mut macd = MovingAverageConvergenceDivergence::new(
        config.macd_fast,
        config.macd_slow,
        config.macd_signal,
    )
    .expect("periods are sanitized");
    // The slow EMA needs `slow` bars and the signal EMA needs `signal` more.
    let warmup = config.macd_slow + config.macd_signal;

    let mut out_macd = Vec::with_capacity(bars.len());
    let mut out_signal = Vec::with_capacity(bars.len());
    let mut out_hist = Vec::with_capacity(bars.len());
    for (index, bar) in bars.iter().enumerate() {
        let value = macd.next(bar.close);
        let ready = index >= warmup
            && value.macd.is_finite()
            && value.signal.is_finite()
            && value.histogram.is_finite();
        out_macd.push(ready.then_some(value.macd));
        out_signal.push(ready.then_some(value.signal));
        out_hist.push(ready.then_some(value.histogram));
    }
    (out_macd, out_signal, out_hist)
}

/// ATR series over true range. `None` until `period` bars are seen.
pub fn atr_series(bars: &[Bar], period: usize) -> Vec<Option<f64>> {
    let period = period.clamp(2, 200);
    let mut atr = AverageTrueRange::new(period).expect("period is clamped");
    bars.iter()
        .enumerate()
        .map(|(index, bar)| {
            let value = atr.next(&item(bar));
            (index >= period && value.is_finite()).then_some(value)
        })
        .collect()
}

/// Bollinger bands as `(upper, middle, lower)`.
pub fn bollinger_series(
    bars: &[Bar],
    period: usize,
    multiplier: f64,
) -> Vec<Option<(f64, f64, f64)>> {
    let config = IndicatorConfig {
        bb_period: period,
        bb_multiplier: multiplier,
        ..Default::default()
    }
    .sanitized();
    let mut bands =
        BollingerBands::new(config.bb_period, config.bb_multiplier).expect("period is clamped");
    bars.iter()
        .enumerate()
        .map(|(index, bar)| {
            let value = bands.next(bar.close);
            let ready = index >= config.bb_period
                && value.upper.is_finite()
                && value.average.is_finite()
                && value.lower.is_finite();
            ready.then_some((value.upper, value.average, value.lower))
        })
        .collect()
}

/// Donchian channel as `(upper, lower)` from the prior `period` bars.
///
/// The channel excludes the current bar, so a close above `upper` is a real
/// breakout and never a bar compared with itself. `None` until `period` bars
/// precede the current one.
pub fn donchian_series(bars: &[Bar], period: usize) -> Vec<Option<(f64, f64)>> {
    let period = period.clamp(2, 200);
    let mut out = vec![None; bars.len()];
    for index in period..bars.len() {
        let window = &bars[index - period..index];
        let upper = window.iter().map(|bar| bar.high).fold(f64::MIN, f64::max);
        let lower = window.iter().map(|bar| bar.low).fold(f64::MAX, f64::min);
        if upper.is_finite() && lower.is_finite() && upper > lower {
            out[index] = Some((upper, lower));
        }
    }
    out
}

/// Every indicator's most recent value, for one symbol.
pub fn technicals(bars: &[Bar], config: IndicatorConfig) -> Technicals {
    let config = config.sanitized();
    let close = bars.last().map(|bar| bar.close).unwrap_or(0.0);

    let rsi = rsi_series(bars, config.rsi_period).last().copied().flatten();
    let (macd, signal, histogram) = macd_series(
        bars,
        config.macd_fast,
        config.macd_slow,
        config.macd_signal,
    );
    let atr = atr_series(bars, config.atr_period).last().copied().flatten();
    let bands = bollinger_series(bars, config.bb_period, config.bb_multiplier)
        .last()
        .copied()
        .flatten();

    Technicals {
        close,
        rsi,
        macd: macd.last().copied().flatten(),
        macd_signal: signal.last().copied().flatten(),
        macd_histogram: histogram.last().copied().flatten(),
        atr,
        atr_pct: match (atr, close) {
            (Some(atr), close) if close > 0.0 => Some(atr / close * 100.0),
            _ => None,
        },
        bb_upper: bands.map(|band| band.0),
        bb_middle: bands.map(|band| band.1),
        bb_lower: bands.map(|band| band.2),
        bars: bars.len(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bars(closes: &[f64]) -> Vec<Bar> {
        closes
            .iter()
            .enumerate()
            .map(|(index, close)| Bar {
                time: 1_700_000_000 + index as i64 * 86_400,
                open: *close,
                high: close + 1.0,
                low: close - 1.0,
                close: *close,
                volume: 1_000.0,
            })
            .collect()
    }

    fn ramp(len: usize) -> Vec<f64> {
        (0..len).map(|index| 100.0 + index as f64 * 0.5).collect()
    }

    #[test]
    fn warmup_values_are_none_not_noise() {
        let series = bars(&ramp(40));
        let rsi = rsi_series(&series, 14);
        assert!(rsi[0].is_none());
        assert!(rsi[13].is_none());
        assert!(rsi[14].is_some());
        assert!(rsi.last().unwrap().is_some());
    }

    #[test]
    fn a_rising_market_has_a_high_rsi_and_a_falling_one_a_low_rsi() {
        let up = rsi_series(&bars(&ramp(40)), 14);
        let down: Vec<f64> = (0..40).map(|index| 120.0 - index as f64 * 0.5).collect();
        let down = rsi_series(&bars(&down), 14);

        assert!(up.last().unwrap().unwrap() > 70.0);
        assert!(down.last().unwrap().unwrap() < 30.0);
    }

    #[test]
    fn rsi_stays_inside_its_bounds() {
        let wobble: Vec<f64> = (0..120)
            .map(|index| 100.0 + (index as f64 / 3.0).sin() * 8.0)
            .collect();
        let series = rsi_series(&bars(&wobble), 14);
        for value in series.into_iter().flatten() {
            assert!((0.0..=100.0).contains(&value), "RSI out of bounds: {value}");
        }
    }

    #[test]
    fn macd_is_none_until_slow_plus_signal_bars() {
        let series = bars(&ramp(80));
        let (macd, signal, _) = macd_series(&series, 12, 26, 9);
        // Warm-up is the slow EMA plus the signal EMA, one bar conservative.
        assert!(macd[34].is_none());
        assert!(macd[35].is_some());
        assert!(signal[35].is_some());
    }

    #[test]
    fn macd_is_positive_when_the_fast_average_leads() {
        let (macd, _, histogram) = macd_series(&bars(&ramp(120)), 12, 26, 9);
        assert!(macd.last().unwrap().unwrap() > 0.0);
        assert!(histogram.last().unwrap().is_some());
    }

    #[test]
    fn atr_reflects_the_bar_range() {
        let series = bars(&[100.0; 30]);
        let atr = atr_series(&series, 14);
        assert!(atr[13].is_none());
        // Each bar spans 2.0 (high - low), so ATR converges there.
        let value = atr.last().unwrap().unwrap();
        assert!((value - 2.0).abs() < 0.01, "ATR was {value}");
    }

    #[test]
    fn atr_pct_is_a_percentage_of_the_close() {
        let series = bars(&[100.0; 30]);
        let read = technicals(&series, IndicatorConfig::default());
        assert!(read.atr.is_some());
        // 2.0 of 100 is 2 %.
        assert!((read.atr_pct.unwrap() - 2.0).abs() < 0.05);
    }

    #[test]
    fn bollinger_bands_bracket_the_average() {
        let wobble: Vec<f64> = (0..60)
            .map(|index| 100.0 + (index as f64 / 4.0).sin() * 5.0)
            .collect();
        let read = technicals(&bars(&wobble), IndicatorConfig::default());
        let (upper, middle, lower) = (
            read.bb_upper.unwrap(),
            read.bb_middle.unwrap(),
            read.bb_lower.unwrap(),
        );
        assert!(upper > middle && middle > lower);
        assert!((upper - middle - (middle - lower)).abs() < 1e-6);
    }

    #[test]
    fn short_history_yields_an_empty_technicals_read() {
        let read = technicals(&bars(&[100.0, 101.0]), IndicatorConfig::default());
        assert!(read.rsi.is_none());
        assert!(read.atr.is_none());
        assert!(read.macd.is_none());
    }

    #[test]
    fn config_is_sanitized_rather_than_rejected() {
        let bad = IndicatorConfig {
            rsi_period: 0,
            atr_period: 0,
            macd_fast: 0,
            macd_slow: 0,
            macd_signal: 0,
            bb_period: 0,
            bb_multiplier: f64::NAN,
        }
        .sanitized();

        assert!(bad.rsi_period >= 2);
        assert!(bad.macd_slow > bad.macd_fast);
        assert_eq!(bad.bb_multiplier, 2.0);
    }
}
