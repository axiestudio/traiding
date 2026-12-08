//! Strategy regimes: one definition of "we want to be long" per bar.
//!
//! Every strategy is expressed as a **regime series** — `Some(true)` means the
//! rule wants a long position on that bar, `Some(false)` means flat, `None` means
//! the indicator has not warmed up and nothing may be decided.
//!
//! Two consumers read the same series, which is the point:
//!
//! - the backtester acts on **transitions** (`false → true` buys, `true → false`
//!   sells, filled at the next open);
//! - the live loop acts on the **last value** (long or flat), so a cross that
//!   happened while the app was closed is not missed.
//!
//! If the two had separate signal code they would drift, and a backtest would
//! stop describing the thing that runs.

use serde::{Deserialize, Serialize};

use crate::commands::Bar;
use crate::indicators::{bollinger_series, donchian_series, macd_series, rsi_series};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Strategy {
    #[default]
    Sma,
    Macd,
    Rsi,
    Bollinger,
    Donchian,
}

impl Strategy {
    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "macd" => Self::Macd,
            "rsi" => Self::Rsi,
            "bollinger" | "bb" => Self::Bollinger,
            "donchian" | "breakout" | "channel" | "turtle" => Self::Donchian,
            _ => Self::Sma,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Sma => "SMA crossover",
            Self::Macd => "MACD",
            Self::Rsi => "RSI reversion",
            Self::Bollinger => "Bollinger",
            Self::Donchian => "Donchian breakout",
        }
    }
}

/// Everything a strategy may read. Defaults are the textbook values.
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StrategyParams {
    /// SMA windows, and MACD's fast / slow EMAs.
    pub fast: usize,
    pub slow: usize,
    pub rsi_period: usize,
    pub oversold: f64,
    pub overbought: f64,
    pub bb_period: usize,
    pub bb_multiplier: f64,
    /// Look-back for the Donchian channel (breakout high / low).
    pub channel_period: usize,
}

impl Default for StrategyParams {
    fn default() -> Self {
        Self {
            fast: 20,
            slow: 50,
            rsi_period: 14,
            oversold: 30.0,
            overbought: 70.0,
            bb_period: 20,
            bb_multiplier: 2.0,
            channel_period: 20,
        }
    }
}

impl StrategyParams {
    /// Validate against the same bounds the request uses, and keep pairs ordered.
    pub fn sanitized(mut self) -> Self {
        self.fast = self.fast.clamp(2, 200);
        self.slow = self.slow.clamp(self.fast + 1, 300);
        self.rsi_period = self.rsi_period.clamp(2, 200);
        self.bb_period = self.bb_period.clamp(2, 200);
        self.channel_period = self.channel_period.clamp(2, 200);
        if !self.bb_multiplier.is_finite() || self.bb_multiplier <= 0.0 {
            self.bb_multiplier = 2.0;
        }
        if !self.oversold.is_finite() || !(1.0..=49.0).contains(&self.oversold) {
            self.oversold = 30.0;
        }
        if !self.overbought.is_finite() || !(51.0..=99.0).contains(&self.overbought) {
            self.overbought = 70.0;
        }
        self
    }

    /// Bars needed before the first decision is trustworthy.
    ///
    /// Depends on the strategy: an RSI rule does not wait for a 50-bar SMA, and
    /// waiting longer than necessary is how a pane shows "warming up" for a
    /// month on a strategy that was ready in two weeks.
    pub fn warmup_for(self, strategy: Strategy) -> usize {
        let params = self.sanitized();
        match strategy {
            Strategy::Sma => params.slow + 1,
            Strategy::Macd => params.slow + params.rsi_period.min(9).max(1) + 1,
            Strategy::Rsi => params.rsi_period + 1,
            Strategy::Bollinger => params.bb_period + 1,
            Strategy::Donchian => params.channel_period + 1,
        }
    }
}

fn sma_series(bars: &[Bar], window: usize) -> Vec<Option<f64>> {
    let mut out = vec![None; bars.len()];
    if window == 0 || window > bars.len() {
        return out;
    }
    let mut sum = 0.0;
    for (index, bar) in bars.iter().enumerate() {
        sum += bar.close;
        if index >= window {
            sum -= bars[index - window].close;
        }
        if index + 1 >= window {
            out[index] = Some(sum / window as f64);
        }
    }
    out
}

/// Build the regime series for one strategy. Pure: bars in, per-bar want-long out.
pub fn regime(bars: &[Bar], strategy: Strategy, params: StrategyParams) -> Vec<Option<bool>> {
    let params = params.sanitized();

    match strategy {
        Strategy::Sma => {
            let fast = sma_series(bars, params.fast);
            let slow = sma_series(bars, params.slow);
            fast.iter()
                .zip(&slow)
                .map(|(fast, slow)| match (fast, slow) {
                    (Some(fast), Some(slow)) => Some(fast > slow),
                    _ => None,
                })
                .collect()
        }
        Strategy::Macd => {
            let (macd, signal, _) =
                macd_series(bars, params.fast, params.slow, params.rsi_period.min(9).max(1));
            macd.iter()
                .zip(&signal)
                .map(|(macd, signal)| match (macd, signal) {
                    (Some(macd), Some(signal)) => Some(macd > signal),
                    _ => None,
                })
                .collect()
        }
        Strategy::Rsi => {
            // Mean reversion is stateful: a long starts inside the oversold zone
            // and ends inside the overbought one. A per-bar threshold alone would
            // flip on every noisy print between the two levels.
            let rsi = rsi_series(bars, params.rsi_period);
            let mut long = false;
            rsi.iter()
                .map(|value| match value {
                    Some(value) => {
                        if *value <= params.oversold {
                            long = true;
                        } else if *value >= params.overbought {
                            long = false;
                        }
                        Some(long)
                    }
                    None => None,
                })
                .collect()
        }
        Strategy::Bollinger => {
            let bands = bollinger_series(bars, params.bb_period, params.bb_multiplier);
            let mut long = false;
            bands
                .iter()
                .zip(bars)
                .map(|(band, bar)| match band {
                    Some((_upper, middle, lower)) => {
                        // Buy the close below the lower band, leave at the middle.
                        if bar.close < *lower {
                            long = true;
                        } else if bar.close >= *middle {
                            long = false;
                        }
                        Some(long)
                    }
                    None => None,
                })
                .collect()
        }
        Strategy::Donchian => {
            // Turtle-style breakout: ride a close above the prior N-bar high and
            // leave on a close under the prior N-bar low. Stateful for the same
            // reason as RSI — the channel is a zone, not a per-bar threshold.
            let channels = donchian_series(bars, params.channel_period);
            let mut long = false;
            channels
                .iter()
                .zip(bars)
                .map(|(channel, bar)| match channel {
                    Some((upper, lower)) => {
                        if bar.close > *upper {
                            long = true;
                        } else if bar.close < *lower {
                            long = false;
                        }
                        Some(long)
                    }
                    None => None,
                })
                .collect()
        }
    }
}

/// The regimes a caller may need, computed once per run.
pub struct Regimes {
    pub series: Vec<Option<bool>>,
    pub warmup: usize,
}

impl Regimes {
    pub fn new(bars: &[Bar], strategy: Strategy, params: StrategyParams) -> Self {
        Self {
            series: regime(bars, strategy, params),
            warmup: params.warmup_for(strategy),
        }
    }

    /// True when the series is too short for a trustworthy decision.
    pub fn is_warming_up(&self) -> bool {
        self.series.len() <= self.warmup
    }

    /// Want-long at one bar, or `None` during warm-up.
    pub fn at(&self, index: usize) -> Option<bool> {
        self.series.get(index).copied().flatten()
    }

    /// The transition to act on: `Some(true)` when the regime turned long on this
    /// bar, `Some(false)` when it turned flat.
    pub fn transition(&self, index: usize) -> Option<bool> {
        if index == 0 {
            return None;
        }
        let now = self.at(index)?;
        let previous = self.at(index - 1)?;
        (now != previous).then_some(now)
    }

    /// The state the loop acts on.
    pub fn current(&self) -> Option<bool> {
        self.series.last().copied().flatten()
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
                high: close + 0.5,
                low: close - 0.5,
                close: *close,
                volume: 1_000.0,
            })
            .collect()
    }

    #[test]
    fn the_sma_regime_is_unset_until_the_slow_window_fills() {
        let series = bars(&[10.0; 30]);
        let regimes = Regimes::new(&series, Strategy::Sma, StrategyParams::default());
        assert!(regimes.at(0).is_none());
        assert!(regimes.at(48).is_none());
        let long = bars(&(0..80).map(|i| 100.0 + i as f64).collect::<Vec<_>>());
        let regimes = Regimes::new(&long, Strategy::Sma, StrategyParams::default());
        assert_eq!(regimes.current(), Some(true));
    }

    #[test]
    fn a_cross_is_reported_once_as_a_transition() {
        let mut closes = vec![10.0; 10];
        closes.extend([11.0, 12.0, 13.0, 14.0, 15.0]);
        let series = bars(&closes);
        let regimes = Regimes::new(
            &series,
            Strategy::Sma,
            StrategyParams {
                fast: 2,
                slow: 3,
                ..Default::default()
            },
        );
        let transitions: Vec<(usize, bool)> = (0..closes.len())
            .filter_map(|index| regimes.transition(index).map(|value| (index, value)))
            .collect();
        let ups: Vec<usize> = transitions
            .iter()
            .filter(|(_, up)| *up)
            .map(|(index, _)| *index)
            .collect();
        assert_eq!(ups.len(), 1, "expected exactly one cross up, got {ups:?}");
    }

    #[test]
    fn the_rsi_strategy_buys_a_washout_and_exits_a_rally() {
        let mut closes = vec![100.0; 20];
        closes.extend((0..14).map(|i| 100.0 - i as f64 * 2.0));
        closes.extend((0..14).map(|i| 72.0 + i as f64 * 3.0));
        let series = bars(&closes);
        let regimes = Regimes::new(
            &series,
            Strategy::Rsi,
            StrategyParams {
                rsi_period: 14,
                ..Default::default()
            },
        );

        let longs = regimes.series.iter().filter(|value| **value == Some(true)).count();
        assert!(longs > 0, "the washout must arm the strategy");
        // And it must leave once the rally pushes RSI over the top.
        assert_eq!(regimes.current(), Some(false));
    }

    #[test]
    fn the_macd_strategy_holds_through_a_trend() {
        let closes: Vec<f64> = (0..140).map(|i| 100.0 + i as f64 * 0.8).collect();
        let regimes = Regimes::new(&bars(&closes), Strategy::Macd, StrategyParams::default());
        assert_eq!(regimes.current(), Some(true));
    }

    #[test]
    fn the_bollinger_strategy_buys_below_the_lower_band() {
        let mut closes = vec![100.0; 40];
        closes.push(96.0);
        closes.extend([99.0; 5]);
        let series = bars(&closes);
        let regimes = Regimes::new(
            &series,
            Strategy::Bollinger,
            StrategyParams {
                bb_period: 20,
                ..Default::default()
            },
        );

        let armed = regimes.series.iter().any(|value| *value == Some(true));
        assert!(armed, "a close under the lower band must arm the strategy");
    }

    #[test]
    fn the_donchian_strategy_breaks_out_then_leaves_on_a_breakdown() {
        // A tight range, then a decisive close above it, then a close below it.
        let mut closes = vec![100.0; 25];
        closes.push(106.0);
        closes.extend([104.0; 4]);
        closes.push(90.0);
        closes.push(90.0);
        let series = bars(&closes);
        let regimes = Regimes::new(
            &series,
            Strategy::Donchian,
            StrategyParams {
                channel_period: 10,
                ..Default::default()
            },
        );

        assert_eq!(
            regimes.at(25),
            Some(true),
            "a close above the prior high arms the breakout"
        );
        assert_eq!(
            regimes.current(),
            Some(false),
            "a close under the prior low exits it"
        );
    }

    #[test]
    fn params_are_clamped_not_trusted() {
        let params = StrategyParams {
            fast: 80,
            slow: 20,
            rsi_period: 0,
            oversold: 90.0,
            overbought: 10.0,
            bb_period: 0,
            bb_multiplier: -1.0,
            channel_period: 0,
        }
        .sanitized();

        assert!(params.slow > params.fast);
        assert!(params.rsi_period >= 2);
        assert_eq!(params.oversold, 30.0);
        assert_eq!(params.overbought, 70.0);
        assert_eq!(params.bb_multiplier, 2.0);
    }

    #[test]
    fn every_strategy_fills_its_regime_series() {
        let closes: Vec<f64> = (0..160)
            .map(|index| 100.0 + (index as f64 / 5.0).sin() * 6.0 + index as f64 * 0.1)
            .collect();
        let series = bars(&closes);
        for strategy in [
            Strategy::Sma,
            Strategy::Macd,
            Strategy::Rsi,
            Strategy::Bollinger,
            Strategy::Donchian,
        ] {
            let regimes = regime(&series, strategy, StrategyParams::default());
            assert_eq!(regimes.len(), series.len());
            assert!(
                regimes.iter().any(Option::is_some),
                "{strategy:?} never produced a regime"
            );
        }
    }
}
