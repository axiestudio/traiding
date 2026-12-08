//! Deterministic daily backtester with two modes.
//!
//! - **Auto**: an SMA-crossover simulator. A signal read from a bar's close fills
//!   at the next bar's open, so the engine can never trade on information it could
//!   not have had.
//! - **Manual**: a human replay. The caller supplies executions, each filled at the
//!   close of its own bar — the price a person saw when they decided.
//!
//! Both modes share one accounting model, one metric set and one result shape, so
//! a number in Auto means exactly the same thing as the same number in Manual.
//! The engine is pure: bars in, result out. No network, no clock, no randomness.

use std::collections::HashMap;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tauri::State;
use std::sync::Arc;

use crate::commands::{daily_bars, normalize_market_symbol, Bar};
use crate::error::{bad_request, AppError};
use crate::state::AppState;
use crate::strategy::{Regimes, Strategy, StrategyParams};

type Ipc<T> = Result<T, String>;

const MANUAL_STRATEGY: &str = "Manual replay";
const SECONDS_PER_DAY: f64 = 86_400.0;

/// Which engine the request runs.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    Auto,
    Manual,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Buy,
    Sell,
}

/// What a manual decision does to the position.
///
/// `Open` with `Buy` goes long, `Open` with `Sell` goes short. `Close` unwinds
/// the position it is opposite to: `Sell` sells a long, `Buy` covers a short.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Intent {
    #[default]
    Open,
    Close,
}

/// One manual decision.
///
/// The size may be given four ways and the engine resolves it at the fill price,
/// so the pane never has to compute equity in TypeScript:
///
/// | field | open | close |
/// | --- | --- | --- |
/// | `qty` | shares | shares |
/// | `notional` | dollars of exposure | dollars of the position |
/// | `percent` | percent of equity | percent of the position |
/// | none | all the cash allows | the whole position |
///
/// `qty` wins over `notional`, which wins over `percent`.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Execution {
    pub time: i64,
    pub side: Side,
    #[serde(default)]
    pub intent: Intent,
    #[serde(default)]
    pub qty: Option<f64>,
    #[serde(default)]
    pub notional: Option<f64>,
    #[serde(default)]
    pub percent: Option<f64>,
}

impl Execution {
    /// The size this decision asks for, at a known fill price.
    ///
    /// `held` is the absolute size of the position the intent acts on, `equity`
    /// is the account marked at the same price, and `cash` is what is free to
    /// commit. Fractional shares are floored to four decimals, which is the
    /// precision the desk prints.
    fn resolved_qty(
        &self,
        price: f64,
        held: f64,
        equity: f64,
        cash: f64,
        fee_rate: f64,
    ) -> f64 {
        if price <= 0.0 {
            return 0.0;
        }
        let raw = if let Some(qty) = self.qty {
            qty
        } else if let Some(notional) = self.notional {
            notional / price
        } else if let Some(percent) = self.percent {
            let notional = match self.intent {
                Intent::Open => equity * percent / 100.0,
                Intent::Close => held * price * percent / 100.0,
            };
            notional / price
        } else {
            match self.intent {
                Intent::Close => held,
                Intent::Open => cash / (price * (1.0 + fee_rate)),
            }
        };
        let capped = match self.intent {
            Intent::Close => raw.min(held),
            Intent::Open => raw,
        };
        floor_shares(capped)
    }
}

/// Four decimal places, floored: a size never spends a cent the account lacks.
fn floor_shares(qty: f64) -> f64 {
    if !qty.is_finite() || qty <= 0.0 {
        return 0.0;
    }
    (qty * 10_000.0).floor() / 10_000.0
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacktestReq {
    pub symbol: String,
    #[serde(default)]
    pub mode: Mode,
    #[serde(default)]
    pub days: Option<i64>,
    #[serde(default)]
    pub fast: Option<u32>,
    #[serde(default)]
    pub slow: Option<u32>,
    #[serde(default)]
    pub initial_cash: Option<f64>,
    #[serde(default)]
    pub fee_bps: Option<f64>,
    #[serde(default)]
    pub slippage_bps: Option<f64>,
    /// `sma`, `macd`, `rsi` or `bollinger`; ignored in manual mode.
    #[serde(default)]
    pub strategy: Option<String>,
    /// Windows and thresholds. Absent means the textbook defaults, with
    /// `fast`/`slow` from the top-level fields folded in.
    #[serde(default)]
    pub strategy_params: Option<StrategyParams>,
    #[serde(default)]
    pub executions: Vec<Execution>,
}

struct Params {
    mode: Mode,
    symbol: String,
    days: i64,
    strategy: Strategy,
    strategy_params: StrategyParams,
    fast: usize,
    slow: usize,
    initial_cash: f64,
    fee_bps: f64,
    slippage_bps: f64,
    executions: Vec<Execution>,
}

impl BacktestReq {
    fn validate(self) -> Result<Params, AppError> {
        let symbol = normalize_market_symbol(&self.symbol)?;
        let days = self.days.unwrap_or(365);
        let fast = self.fast.unwrap_or(20);
        let slow = self.slow.unwrap_or(50);
        let initial_cash = self.initial_cash.unwrap_or(10_000.0);
        let fee_bps = self.fee_bps.unwrap_or(0.0);
        let slippage_bps = self.slippage_bps.unwrap_or(0.0);

        if !(60..=3650).contains(&days) {
            return Err(bad_request("days must be between 60 and 3650"));
        }
        if !(2..=200).contains(&fast) {
            return Err(bad_request("fast SMA must be between 2 and 200"));
        }
        if !(3..=300).contains(&slow) {
            return Err(bad_request("slow SMA must be between 3 and 300"));
        }
        if fast >= slow {
            return Err(bad_request("fast SMA must be less than slow SMA"));
        }
        if !initial_cash.is_finite() || initial_cash <= 0.0 {
            return Err(bad_request("starting cash must be greater than zero"));
        }
        if !fee_bps.is_finite() || !(0.0..=100.0).contains(&fee_bps) {
            return Err(bad_request("fee must be between 0 and 100 basis points"));
        }
        if !slippage_bps.is_finite() || !(0.0..=200.0).contains(&slippage_bps) {
            return Err(bad_request("slippage must be between 0 and 200 basis points"));
        }
        if self.mode == Mode::Manual {
            for exec in &self.executions {
                let sizes = [
                    ("quantity", exec.qty),
                    ("notional", exec.notional),
                    ("percent", exec.percent),
                ];
                for (label, value) in sizes {
                    if value.is_some_and(|v| !v.is_finite() || v <= 0.0) {
                        return Err(bad_request(format!(
                            "{label} at {} must be greater than zero",
                            date(exec.time)
                        )));
                    }
                }
                if exec.percent.is_some_and(|pct| pct > 100.0) {
                    return Err(bad_request(format!(
                        "percent at {} must be at most 100",
                        date(exec.time)
                    )));
                }
            }
        }

        let strategy = Strategy::parse(self.strategy.as_deref().unwrap_or("sma"));
        let strategy_params = self
            .strategy_params
            .unwrap_or_default()
            .sanitized();
        // Top-level fast/slow stay authoritative when the caller sets them and
        // the nested params do not, so the existing ticket payload keeps working.
        let strategy_params = if self.strategy_params.is_none() {
            StrategyParams {
                fast: fast as usize,
                slow: slow as usize,
                ..strategy_params
            }
            .sanitized()
        } else {
            strategy_params
        };

        Ok(Params {
            mode: self.mode,
            symbol,
            days,
            strategy,
            strategy_params,
            fast: fast as usize,
            slow: slow as usize,
            initial_cash,
            fee_bps,
            slippage_bps,
            executions: self.executions,
        })
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EquityPoint {
    pub time: i64,
    pub equity: f64,
    pub benchmark: f64,
}

/// One point of the underwater curve: how far the account sits below its
/// running peak on that bar. Always `<= 0`, `0` on a new high.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawdownPoint {
    pub time: i64,
    pub pct: f64,
}

/// One calendar month's return, so the report can chart monthly returns.
/// `pct` is the change from the previous month's close (or the starting cash
/// for the first month).
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthReturn {
    pub year: i32,
    pub month: u32,
    pub pct: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedTrade {
    pub entry_time: i64,
    pub exit_time: i64,
    pub entry_price: f64,
    pub exit_price: f64,
    pub qty: f64,
    pub pnl: f64,
    pub return_pct: f64,
    pub holding_days: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPosition {
    pub entry_time: i64,
    pub entry_price: f64,
    pub qty: f64,
    pub current_price: f64,
    pub unrealized_pnl: f64,
}

/// A manual decision after the engine has priced it.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub time: i64,
    pub side: Side,
    /// Whether the decision opened/extended or closed/reduced the position.
    #[serde(default)]
    pub intent: Intent,
    pub qty: f64,
    pub price: f64,
    pub fee: f64,
    pub cash_after: f64,
    pub qty_after: f64,
    pub equity_after: f64,
    /// Realised P/L on a close, `None` on an open. The pane prints it per row.
    #[serde(default)]
    pub pnl: Option<f64>,
}

/// A manual decision the engine refused, with the reason the pane shows.
/// One stored run, as the pane's history list needs it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BacktestSummary {
    pub id: i64,
    pub created_at: String,
    pub symbol: String,
    pub strategy: String,
    pub mode: String,
    pub days: i64,
    pub total_return_pct: f64,
    pub max_drawdown_pct: f64,
    pub trades: usize,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rejection {
    pub time: i64,
    pub side: Side,
    pub reason: String,
}

/// Every reported number, computed once from the equity curve and closed trades.
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub total_return_pct: f64,
    pub benchmark_return_pct: f64,
    /// Total return minus the benchmark's: the part the strategy earned.
    #[serde(default)]
    pub alpha_pct: f64,
    pub cagr_pct: f64,
    pub max_drawdown_pct: f64,
    pub drawdown_days: i64,
    pub sharpe: f64,
    pub sortino: f64,
    pub calmar: f64,
    pub win_rate_pct: f64,
    pub profit_factor: f64,
    pub avg_win_pct: f64,
    pub avg_loss_pct: f64,
    pub expectancy_pct: f64,
    pub exposure_pct: f64,
    pub longest_win_streak: u32,
    pub longest_loss_streak: u32,
    pub trades: usize,
    pub wins: usize,
    pub losses: usize,
    /// Average holding period in days across closed trades.
    #[serde(default)]
    pub avg_hold_days: f64,
    /// Best and worst round-trip return in percent; `0` when flat or no trades.
    #[serde(default)]
    pub best_trade_pct: f64,
    #[serde(default)]
    pub worst_trade_pct: f64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BacktestResult {
    pub mode: Mode,
    pub symbol: String,
    pub strategy: String,
    pub start: String,
    pub end: String,
    pub days: i64,
    pub initial_cash: f64,
    pub final_equity: f64,
    pub metrics: Metrics,
    pub equity_curve: Vec<EquityPoint>,
    pub closed_trades: Vec<ClosedTrade>,
    pub open_position: Option<OpenPosition>,
    pub decisions: Vec<Decision>,
    pub rejections: Vec<Rejection>,
    pub manual_vs_benchmark_pct: f64,
    /// Underwater curve, one point per equity bar. Empty for stored runs that
    /// predate the field; the pane falls back to the equity curve.
    #[serde(default)]
    pub drawdown_curve: Vec<DrawdownPoint>,
    /// Calendar-month returns derived from the equity curve.
    #[serde(default)]
    pub monthly_returns: Vec<MonthReturn>,
}

// ---------------------------------------------------------------------------
// Accounting
// ---------------------------------------------------------------------------

/// One open lot. Manual mode averages partial adds into it.
struct Entry {
    time: i64,
    price: f64,
    qty: f64,
    /// Cash spent net of fees, used for return percentage on the closed trade.
    cost: f64,
}

struct Account {
    cash: f64,
    /// Signed: positive is long, negative is short, zero is flat.
    qty: f64,
    entry: Option<Entry>,
    short: Option<Entry>,
    fee_rate: f64,
    slip_rate: f64,
}

impl Account {
    fn new(cash: f64, fee_bps: f64, slippage_bps: f64) -> Self {
        Self {
            cash,
            qty: 0.0,
            entry: None,
            short: None,
            fee_rate: (fee_bps / 10_000.0).clamp(0.0, 0.01),
            slip_rate: (slippage_bps / 10_000.0).clamp(0.0, 0.02),
        }
    }

    /// The price a fill would get: buys pay up, sells give up.
    fn fill_price(&self, price: f64, side: Side) -> f64 {
        match side {
            Side::Buy => price * (1.0 + self.slip_rate),
            Side::Sell => price * (1.0 - self.slip_rate),
        }
    }

    fn equity(&self, at: f64) -> f64 {
        self.cash + self.qty * at
    }

    /// The open lot, signed so the pane prints a short as negative.
    fn open_position(&self, at: f64) -> Option<OpenPosition> {
        let (entry, is_short) = match (&self.entry, &self.short) {
            (Some(entry), _) => (entry, false),
            (_, Some(short)) => (short, true),
            _ => return None,
        };
        let unrealized = if is_short {
            entry.cost + self.qty * at
        } else {
            self.qty * at - entry.cost
        };
        Some(OpenPosition {
            entry_time: entry.time,
            entry_price: entry.price,
            qty: self.qty,
            current_price: at,
            unrealized_pnl: unrealized,
        })
    }

    /// Full-investment buy at `price` (already slipped). Returns false when the
    /// account cannot afford a single unit.
    fn invest_all(&mut self, time: i64, price: f64) -> bool {
        if self.qty > 0.0 || price <= 0.0 || self.cash <= 0.0 {
            return false;
        }
        let spend = self.cash;
        let qty = spend * (1.0 - self.fee_rate) / price;
        if qty <= 0.0 {
            return false;
        }
        self.entry = Some(Entry {
            time,
            price,
            qty,
            cost: spend,
        });
        self.qty = qty;
        self.cash = 0.0;
        true
    }

    /// Sell everything at `price` and book the trade.
    fn liquidate(&mut self, time: i64, price: f64) -> Option<ClosedTrade> {
        if self.qty <= 0.0 || price <= 0.0 {
            return None;
        }
        let proceeds = self.qty * price * (1.0 - self.fee_rate);
        self.cash = proceeds;
        let sold = self.qty;
        self.qty = 0.0;
        let entry = self.entry.take()?;
        let pnl = proceeds - entry.cost;
        Some(ClosedTrade {
            entry_time: entry.time,
            exit_time: time,
            entry_price: entry.price,
            exit_price: price,
            qty: sold,
            pnl,
            return_pct: if entry.cost > 0.0 {
                pnl / entry.cost * 100.0
            } else {
                0.0
            },
            holding_days: holding_days(entry.time, time),
        })
    }

    /// Buy `qty` units if the account can pay for them, else `None`.
    fn buy(&mut self, time: i64, price: f64, qty: f64) -> Option<(f64, f64)> {
        if price <= 0.0 || qty <= 0.0 {
            return None;
        }
        let notional = qty * price;
        let fee = notional * self.fee_rate;
        if notional + fee > self.cash + f64::EPSILON {
            return None;
        }
        self.cash -= notional + fee;
        self.qty += qty;
        self.entry = Some(match self.entry.take() {
            Some(mut entry) => {
                entry.qty += qty;
                entry.price = (entry.price * (entry.qty - qty) + notional) / entry.qty;
                entry.cost += notional + fee;
                entry
            }
            None => Entry {
                time,
                price,
                qty,
                cost: notional + fee,
            },
        });
        Some((fee, self.cash))
    }

    /// Sell `qty` units, booking the realised part of the open lot.
    fn sell(&mut self, time: i64, price: f64, qty: f64) -> Option<(f64, ClosedTrade)> {
        if self.qty <= 0.0 || price <= 0.0 || qty <= 0.0 || qty > self.qty + 1e-9 {
            return None;
        }
        let qty = qty.min(self.qty);
        let entry = self.entry.as_ref()?;
        let share = qty / self.qty;
        let cost = entry.cost * share;
        let entry_price = entry.price;
        let entry_time = entry.time;
        let notional = qty * price;
        let fee = notional * self.fee_rate;
        self.cash += notional - fee;
        self.qty -= qty;

        let closed = ClosedTrade {
            entry_time,
            exit_time: time,
            entry_price,
            exit_price: price,
            qty,
            pnl: notional - fee - cost,
            return_pct: if cost > 0.0 {
                (notional - fee - cost) / cost * 100.0
            } else {
                0.0
            },
            holding_days: holding_days(entry_time, time),
        };

        match self.entry.as_mut() {
            Some(rest) if self.qty > 1e-9 => {
                rest.cost -= cost;
                rest.qty = self.qty;
            }
            _ => {
                self.entry = None;
                self.qty = 0.0;
            }
        }

        Some((fee, closed))
    }

    /// Open or add to a short at `price` (already slipped). Cash-secured: the
    /// proceeds land in cash, so the collateral is the cash the account already
    /// holds and leverage never enters the replay.
    fn open_short(&mut self, time: i64, price: f64, qty: f64) -> Option<(f64, f64)> {
        if price <= 0.0 || qty <= 0.0 {
            return None;
        }
        let notional = qty * price;
        let fee = notional * self.fee_rate;
        if notional + fee > self.cash + f64::EPSILON {
            return None;
        }
        self.cash += notional - fee;
        self.qty -= qty;
        self.short = Some(match self.short.take() {
            Some(mut entry) => {
                let entry_qty = entry.qty;
                entry.qty += qty;
                entry.price = (entry.price * entry_qty + notional) / entry.qty;
                entry.cost += notional + fee;
                entry
            }
            None => Entry {
                time,
                price,
                qty,
                cost: notional + fee,
            },
        });
        Some((fee, self.cash))
    }

    /// Cover `qty` units of the short, booking the realised part of the lot.
    fn cover_short(&mut self, time: i64, price: f64, qty: f64) -> Option<(f64, ClosedTrade)> {
        let held = -self.qty;
        if price <= 0.0 || qty <= 0.0 || held <= 0.0 || qty > held + 1e-9 {
            return None;
        }
        let qty = qty.min(held);
        let entry = self.short.as_ref()?;
        let share = qty / held;
        let cost = entry.cost * share;
        let entry_price = entry.price;
        let entry_time = entry.time;
        let notional = qty * price;
        let fee = notional * self.fee_rate;
        self.cash -= notional + fee;
        self.qty += qty;

        let pnl = cost - notional - fee;
        let closed = ClosedTrade {
            entry_time,
            exit_time: time,
            entry_price,
            exit_price: price,
            qty,
            pnl,
            return_pct: if cost > 0.0 { pnl / cost * 100.0 } else { 0.0 },
            holding_days: holding_days(entry_time, time),
        };

        match self.short.as_mut() {
            Some(rest) if -self.qty > 1e-9 => {
                rest.cost -= cost;
                rest.qty = -self.qty;
            }
            _ => {
                self.short = None;
                self.qty = 0.0;
            }
        }

        Some((fee, closed))
    }

    fn snapshot_equity(&self, price: f64) -> f64 {
        self.equity(price)
    }
}

fn holding_days(entry: i64, exit: i64) -> i64 {
    ((exit - entry) as f64 / SECONDS_PER_DAY).round().max(0.0) as i64
}

fn date(time: i64) -> String {
    DateTime::<Utc>::from_timestamp(time, 0)
        .map(|stamp| stamp.format("%Y-%m-%d").to_string())
        .unwrap_or_else(|| "—".to_string())
}

// ---------------------------------------------------------------------------
// Auto
// ---------------------------------------------------------------------------

#[derive(Clone, Copy)]
enum Action {
    Buy,
    Sell,
}

fn simulate_auto(params: &Params, bars: &[Bar]) -> BacktestResult {
    let first_close = bars.first().map(|bar| bar.close).unwrap_or(0.0);
    let last_close = bars.last().map(|bar| bar.close).unwrap_or(0.0);

    let regimes = Regimes::new(bars, params.strategy, params.strategy_params);

    let mut account = Account::new(params.initial_cash, params.fee_bps, params.slippage_bps);
    let mut pending: Option<Action> = None;
    let mut closed: Vec<ClosedTrade> = Vec::new();
    let mut curve: Vec<EquityPoint> = Vec::with_capacity(bars.len());
    let mut exposure_bars = 0usize;

    for (index, bar) in bars.iter().enumerate() {
        if let Some(action) = pending.take() {
            match action {
                Action::Buy => {
                    let price = account.fill_price(bar.open, Side::Buy);
                    account.invest_all(bar.time, price);
                }
                Action::Sell => {
                    let price = account.fill_price(bar.open, Side::Sell);
                    if let Some(trade) = account.liquidate(bar.time, price) {
                        closed.push(trade);
                    }
                }
            }
        }

        let equity = account.snapshot_equity(bar.close);
        if account.qty > 0.0 {
            exposure_bars += 1;
        }
        curve.push(EquityPoint {
            time: bar.time,
            equity,
            benchmark: benchmark_equity(params.initial_cash, first_close, bar.close),
        });

        if index + 1 >= bars.len() {
            continue;
        }

        // Act only on a change of regime; a regime that was already long is not
        // a new signal, and one that never warmed up is not a signal at all.
        if let Some(long) = regimes.transition(index) {
            if long && account.qty == 0.0 {
                pending = Some(Action::Buy);
            } else if !long && account.qty > 0.0 {
                pending = Some(Action::Sell);
            }
        }
    }

    let final_equity = account.snapshot_equity(last_close);
    let open_position = account.open_position(last_close);

    finish(
        params,
        params.strategy.label(),
        bars,
        final_equity,
        curve,
        closed,
        open_position,
        Vec::new(),
        Vec::new(),
        exposure_bars,
    )
}

// ---------------------------------------------------------------------------
// Manual
// ---------------------------------------------------------------------------

fn simulate_manual(params: &Params, bars: &[Bar]) -> BacktestResult {
    let first_close = bars.first().map(|bar| bar.close).unwrap_or(0.0);
    let last_close = bars.last().map(|bar| bar.close).unwrap_or(0.0);
    let index_of: HashMap<i64, usize> = bars.iter().enumerate().map(|(i, b)| (b.time, i)).collect();

    let mut account = Account::new(params.initial_cash, params.fee_bps, params.slippage_bps);
    let mut curve: Vec<EquityPoint> = Vec::with_capacity(bars.len());
    let mut closed: Vec<ClosedTrade> = Vec::new();
    let mut decisions: Vec<Decision> = Vec::new();
    let mut rejections: Vec<Rejection> = Vec::new();
    let mut by_bar: HashMap<usize, Vec<&Execution>> = HashMap::new();
    let mut last_time = i64::MIN;

    for exec in &params.executions {
        if exec.time < last_time {
            rejections.push(Rejection {
                time: exec.time,
                side: exec.side,
                reason: "Out of order".to_string(),
            });
            continue;
        }
        last_time = exec.time;
        let Some(index) = index_of.get(&exec.time).copied() else {
            rejections.push(Rejection {
                time: exec.time,
                side: exec.side,
                reason: "No bar".to_string(),
            });
            continue;
        };
        by_bar.entry(index).or_default().push(exec);
    }

    let mut exposure_bars = 0usize;

    for (index, bar) in bars.iter().enumerate() {
        if let Some(list) = by_bar.get(&index) {
            for exec in list {
                let held = account.qty.abs();
                let equity = account.snapshot_equity(bar.close);
                let price = account.fill_price(bar.close, exec.side);
                // The position decides what a decision means, before any size is
                // resolved, so a close with nothing to close is not "Too small".
                let blocked = match (exec.intent, exec.side) {
                    (Intent::Open, Side::Buy) if account.qty < 0.0 => Some("Short held"),
                    (Intent::Open, Side::Sell) if account.qty > 0.0 => Some("Long held"),
                    (Intent::Close, Side::Sell) if account.qty <= 0.0 => Some("Nothing long"),
                    (Intent::Close, Side::Buy) if account.qty >= 0.0 => Some("Nothing short"),
                    _ => None,
                };
                if let Some(reason) = blocked {
                    rejections.push(Rejection {
                        time: bar.time,
                        side: exec.side,
                        reason: reason.to_string(),
                    });
                    continue;
                }
                let qty = exec.resolved_qty(
                    price,
                    held,
                    equity,
                    account.cash,
                    account.fee_rate,
                );
                if qty <= 0.0 {
                    rejections.push(Rejection {
                        time: bar.time,
                        side: exec.side,
                        reason: "Too small".to_string(),
                    });
                    continue;
                }

                match (exec.intent, exec.side) {
                    (Intent::Open, Side::Buy) => {
                        match account.buy(bar.time, price, qty) {
                            Some((fee, _)) => decisions.push(priced(
                                bar.time, Intent::Open, Side::Buy, qty, price, fee, &account,
                                bar.close, None,
                            )),
                            None => rejections.push(Rejection {
                                time: bar.time,
                                side: Side::Buy,
                                reason: "Above cash".to_string(),
                            }),
                        }
                    }
                    (Intent::Open, Side::Sell) => {
                        match account.open_short(bar.time, price, qty) {
                            Some((fee, _)) => decisions.push(priced(
                                bar.time, Intent::Open, Side::Sell, qty, price, fee, &account,
                                bar.close, None,
                            )),
                            None => rejections.push(Rejection {
                                time: bar.time,
                                side: Side::Sell,
                                reason: "Above cash".to_string(),
                            }),
                        }
                    }
                    (Intent::Close, Side::Sell) => {
                        match account.sell(bar.time, price, qty) {
                            Some((fee, trade)) => {
                                let pnl = trade.pnl;
                                closed.push(trade);
                                decisions.push(priced(
                                    bar.time, Intent::Close, Side::Sell, qty, price, fee, &account,
                                    bar.close, Some(pnl),
                                ));
                            }
                            None => rejections.push(Rejection {
                                time: bar.time,
                                side: Side::Sell,
                                reason: "Above position".to_string(),
                            }),
                        }
                    }
                    (Intent::Close, Side::Buy) => {
                        match account.cover_short(bar.time, price, qty) {
                            Some((fee, trade)) => {
                                let pnl = trade.pnl;
                                closed.push(trade);
                                decisions.push(priced(
                                    bar.time, Intent::Close, Side::Buy, qty, price, fee, &account,
                                    bar.close, Some(pnl),
                                ));
                            }
                            None => rejections.push(Rejection {
                                time: bar.time,
                                side: Side::Buy,
                                reason: "Above position".to_string(),
                            }),
                        }
                    }
                }
            }
        }

        if account.qty.abs() > 1e-9 {
            exposure_bars += 1;
        }
        curve.push(EquityPoint {
            time: bar.time,
            equity: account.snapshot_equity(bar.close),
            benchmark: benchmark_equity(params.initial_cash, first_close, bar.close),
        });
    }

    let final_equity = account.snapshot_equity(last_close);
    let open_position = account.open_position(last_close);

    finish(
        params,
        MANUAL_STRATEGY,
        bars,
        final_equity,
        curve,
        closed,
        open_position,
        decisions,
        rejections,
        exposure_bars,
    )
}

/// Snapshot a decision after the account has already moved.
#[allow(clippy::too_many_arguments)]
fn priced(
    time: i64,
    intent: Intent,
    side: Side,
    qty: f64,
    price: f64,
    fee: f64,
    account: &Account,
    at: f64,
    pnl: Option<f64>,
) -> Decision {
    Decision {
        time,
        side,
        intent,
        qty,
        price,
        fee,
        cash_after: account.cash,
        qty_after: account.qty,
        equity_after: account.snapshot_equity(at),
        pnl,
    }
}

fn benchmark_equity(initial_cash: f64, first_close: f64, close: f64) -> f64 {
    if first_close > 0.0 {
        initial_cash * close / first_close
    } else {
        initial_cash
    }
}

#[allow(clippy::too_many_arguments)]
fn finish(
    params: &Params,
    strategy: &str,
    bars: &[Bar],
    final_equity: f64,
    curve: Vec<EquityPoint>,
    closed: Vec<ClosedTrade>,
    open_position: Option<OpenPosition>,
    decisions: Vec<Decision>,
    rejections: Vec<Rejection>,
    exposure_bars: usize,
) -> BacktestResult {
    let metrics = compute_metrics(
        &curve,
        &closed,
        params.initial_cash,
        final_equity,
        bars.len(),
        exposure_bars,
    );
    let drawdown_curve = drawdown_curve(&curve, params.initial_cash);
    let monthly_returns = monthly_returns(&curve, params.initial_cash);

    BacktestResult {
        mode: params.mode,
        symbol: params.symbol.clone(),
        strategy: strategy.to_string(),
        start: bars.first().map(|bar| date(bar.time)).unwrap_or_default(),
        end: bars.last().map(|bar| date(bar.time)).unwrap_or_default(),
        days: params.days,
        initial_cash: params.initial_cash,
        final_equity,
        manual_vs_benchmark_pct: metrics.total_return_pct - metrics.benchmark_return_pct,
        metrics,
        equity_curve: curve,
        closed_trades: closed,
        open_position,
        decisions,
        rejections,
        drawdown_curve,
        monthly_returns,
    }
}

/// Underwater curve: percent below the running peak at each bar. The first
/// peak is the starting cash, so a first-day loss shows up immediately.
fn drawdown_curve(curve: &[EquityPoint], initial_cash: f64) -> Vec<DrawdownPoint> {
    let mut peak = initial_cash.max(0.0);
    let mut points = Vec::with_capacity(curve.len());
    for point in curve {
        peak = peak.max(point.equity);
        let pct = if peak > 0.0 {
            (point.equity - peak) / peak * 100.0
        } else {
            0.0
        };
        points.push(DrawdownPoint {
            time: point.time,
            pct,
        });
    }
    points
}

/// Month-over-month returns from the equity curve. The first month is measured
/// against the starting cash, so the first month is a real number.
fn monthly_returns(curve: &[EquityPoint], initial_cash: f64) -> Vec<MonthReturn> {
    // (year, month) in the order the bars were seen; the last equity in each
    // bucket is that month's close.
    let mut buckets: Vec<(i32, u32, f64)> = Vec::new();
    for point in curve {
        let Some(stamp) = DateTime::<Utc>::from_timestamp(point.time, 0) else {
            continue;
        };
        use chrono::Datelike;
        let year = stamp.year();
        let month = stamp.month();
        match buckets.last_mut() {
            Some((y, m, close)) if *y == year && *m == month => *close = point.equity,
            _ => buckets.push((year, month, point.equity)),
        }
    }

    let mut rows = Vec::with_capacity(buckets.len());
    let mut base = initial_cash;
    for (year, month, close) in buckets {
        let pct = if base > 0.0 {
            (close / base - 1.0) * 100.0
        } else {
            0.0
        };
        rows.push(MonthReturn { year, month, pct });
        base = close;
    }
    rows
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

fn compute_metrics(
    curve: &[EquityPoint],
    closed: &[ClosedTrade],
    initial_cash: f64,
    final_equity: f64,
    bars: usize,
    exposure_bars: usize,
) -> Metrics {
    let mut metrics = Metrics::default();
    if curve.is_empty() || initial_cash <= 0.0 {
        return metrics;
    }

    metrics.total_return_pct = (final_equity / initial_cash - 1.0) * 100.0;
    metrics.benchmark_return_pct = (curve
        .last()
        .map(|point| point.benchmark)
        .unwrap_or(initial_cash)
        / initial_cash
        - 1.0)
        * 100.0;
    metrics.alpha_pct = metrics.total_return_pct - metrics.benchmark_return_pct;

    let elapsed_days = ((curve[curve.len() - 1].time - curve[0].time) as f64 / SECONDS_PER_DAY)
        .max(1.0);
    let growth = final_equity / initial_cash;
    metrics.cagr_pct = if growth > 0.0 {
        (growth.powf(365.0 / elapsed_days) - 1.0) * 100.0
    } else {
        -100.0
    };

    // Drawdown and its longest duration in bars below a prior peak.
    let mut peak = initial_cash;
    let mut max_drawdown: f64 = 0.0;
    let mut under_peak = 0i64;
    let mut longest_under = 0i64;
    for point in curve {
        peak = peak.max(point.equity);
        if peak > 0.0 {
            max_drawdown = max_drawdown.min((point.equity - peak) / peak * 100.0);
            if point.equity < peak {
                under_peak += 1;
                longest_under = longest_under.max(under_peak);
            } else {
                under_peak = 0;
            }
        }
    }
    metrics.max_drawdown_pct = max_drawdown;
    // Trading days, not calendar days: five bars is a week.
    metrics.drawdown_days = (longest_under as f64 * 365.0 / 252.0).round() as i64;
    metrics.calmar = if max_drawdown < 0.0 {
        metrics.cagr_pct / max_drawdown.abs()
    } else {
        0.0
    };

    // Daily returns from the equity curve.
    let returns: Vec<f64> = curve
        .windows(2)
        .filter_map(|pair| {
            let prev = pair[0].equity;
            if prev > 0.0 {
                Some(pair[1].equity / prev - 1.0)
            } else {
                None
            }
        })
        .collect();

    if returns.len() > 1 {
        let mean = returns.iter().sum::<f64>() / returns.len() as f64;
        let variance = returns.iter().map(|r| (r - mean).powi(2)).sum::<f64>()
            / (returns.len() as f64 - 1.0);
        let stdev = variance.sqrt();
        if stdev > 0.0 {
            metrics.sharpe = mean / stdev * 252f64.sqrt();
        }

        let downside: Vec<f64> = returns.iter().copied().filter(|r| *r < 0.0).collect();
        if downside.len() > 1 {
            let downside_variance =
                downside.iter().map(|r| r.powi(2)).sum::<f64>() / downside.len() as f64;
            let downside_stdev = downside_variance.sqrt();
            if downside_stdev > 0.0 {
                metrics.sortino = mean / downside_stdev * 252f64.sqrt();
            }
        }
    }

    let wins: Vec<&ClosedTrade> = closed.iter().filter(|t| t.pnl > 0.0).collect();
    let losses: Vec<&ClosedTrade> = closed.iter().filter(|t| t.pnl < 0.0).collect();
    metrics.trades = closed.len();
    metrics.wins = wins.len();
    metrics.losses = losses.len();
    metrics.win_rate_pct = if closed.is_empty() {
        0.0
    } else {
        wins.len() as f64 / closed.len() as f64 * 100.0
    };

    let gross_profit: f64 = wins.iter().map(|t| t.pnl).sum();
    let gross_loss: f64 = losses.iter().map(|t| t.pnl).sum();
    metrics.profit_factor = if gross_loss < 0.0 {
        gross_profit / gross_loss.abs()
    } else {
        0.0
    };
    metrics.avg_win_pct = if wins.is_empty() {
        0.0
    } else {
        wins.iter().map(|t| t.return_pct).sum::<f64>() / wins.len() as f64
    };
    metrics.avg_loss_pct = if losses.is_empty() {
        0.0
    } else {
        losses.iter().map(|t| t.return_pct).sum::<f64>() / losses.len() as f64
    };
    let win_share = metrics.win_rate_pct / 100.0;
    metrics.expectancy_pct =
        win_share * metrics.avg_win_pct + (1.0 - win_share) * metrics.avg_loss_pct;

    let mut win_streak = 0u32;
    let mut loss_streak = 0u32;
    for trade in closed {
        if trade.pnl > 0.0 {
            win_streak += 1;
            loss_streak = 0;
            metrics.longest_win_streak = metrics.longest_win_streak.max(win_streak);
        } else if trade.pnl < 0.0 {
            loss_streak += 1;
            win_streak = 0;
            metrics.longest_loss_streak = metrics.longest_loss_streak.max(loss_streak);
        }
    }

    metrics.exposure_pct = if bars == 0 {
        0.0
    } else {
        exposure_bars as f64 / bars as f64 * 100.0
    };

    // Holding period and best/worst round trip, straight from the closed trades.
    if !closed.is_empty() {
        metrics.avg_hold_days =
            closed.iter().map(|t| t.holding_days as f64).sum::<f64>() / closed.len() as f64;
        metrics.best_trade_pct = closed
            .iter()
            .map(|t| t.return_pct)
            .fold(f64::NEG_INFINITY, f64::max);
        metrics.worst_trade_pct = closed
            .iter()
            .map(|t| t.return_pct)
            .fold(f64::INFINITY, f64::min);
    }

    metrics
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async fn load_bars(
    state: &State<'_, Arc<AppState>>,
    symbol: &str,
    days: i64,
) -> Result<Vec<Bar>, String> {
    if let Some(bars) = state.cached_bars(symbol, days) {
        return Ok(bars);
    }
    let session = state.session()?;
    let bars = daily_bars(&session, symbol, days).await?;
    state.store_bars(symbol, days, &bars);
    Ok(bars)
}

fn evaluate(params: Params, bars: &[Bar]) -> Result<BacktestResult, AppError> {
    if bars.is_empty() {
        return Err(bad_request(format!("no daily bars for {}", params.symbol)));
    }
    match params.mode {
        Mode::Auto => {
            // Every strategy needs its own warm-up; the request is only invalid
            // when the series cannot warm up at all.
            if bars.len() < params.strategy_params.warmup_for(params.strategy) + 2 {
                return Err(bad_request("not enough bars for that strategy"));
            }
            Ok(simulate_auto(&params, bars))
        }
        Mode::Manual => Ok(simulate_manual(&params, bars)),
    }
}

fn params_json(params: &Params) -> String {
    let mut value = serde_json::json!({
        "mode": params.mode,
        "days": params.days,
        "fast": params.fast,
        "slow": params.slow,
        "initialCash": params.initial_cash,
        "feeBps": params.fee_bps,
        "slippageBps": params.slippage_bps,
        "strategy": params.strategy,
        "strategyParams": params.strategy_params,
    });
    if params.mode == Mode::Manual {
        // The row must be able to reproduce the run on its own, but a very long
        // decision list is not worth unbounded storage.
        let keep = params.executions.len().min(200);
        let executions: Vec<_> = params.executions[..keep]
            .iter()
            .map(|exec| {
                serde_json::json!({ "time": exec.time, "side": exec.side, "qty": exec.qty })
            })
            .collect();
        value["executions"] = serde_json::Value::Array(executions);
        value["executionsTruncated"] = serde_json::Value::Bool(params.executions.len() > keep);
    }
    value.to_string()
}

fn persist(state: &State<'_, Arc<AppState>>, params: &Params, result: &BacktestResult) {
    let Some(storage) = state.storage() else {
        return;
    };
    let Ok(result_json) = serde_json::to_string(result) else {
        return;
    };
    if let Err(err) = storage.record_backtest(
        &params.symbol,
        &result.strategy,
        &params_json(params),
        &result_json,
    ) {
        tracing::warn!(%err, "backtest not stored locally");
    }
}

/// Run a backtest and store it. Auto and Manual share this path; the mode only
/// selects the engine.
#[tauri::command]
pub async fn run_backtest(
    state: State<'_, Arc<AppState>>,
    req: BacktestReq,
) -> Ipc<BacktestResult> {
    let params = req.validate()?;
    let bars = load_bars(&state, &params.symbol, params.days).await?;
    let result = evaluate(params_ref(&params), &bars)?;
    persist(&state, &params, &result);
    Ok(result)
}

// ---------------------------------------------------------------------------
// Parameter sweep
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepReq {
    pub symbol: String,
    #[serde(default)]
    pub days: Option<i64>,
    #[serde(default)]
    pub strategy: Option<String>,
    #[serde(default)]
    pub initial_cash: Option<f64>,
    #[serde(default)]
    pub fee_bps: Option<f64>,
    #[serde(default)]
    pub slippage_bps: Option<f64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepRow {
    /// A short human label for the varied windows, e.g. `20 / 50`.
    pub label: String,
    pub total_return_pct: f64,
    pub sharpe: f64,
    pub max_drawdown_pct: f64,
    pub trades: usize,
    /// The whole parameter set, so a click can re-run the real backtest.
    pub params: StrategyParams,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SweepResult {
    pub symbol: String,
    pub strategy: String,
    pub days: i64,
    /// How many parameter sets were tested (before ranking and truncation).
    pub evaluated: usize,
    pub rows: Vec<SweepRow>,
}

/// The grid a sweep tests, per strategy. Small on purpose: this is a first pass
/// to point a person at the promising corner, not a full optimisation.
fn candidates(strategy: Strategy) -> Vec<StrategyParams> {
    let mut out = Vec::new();
    match strategy {
        Strategy::Sma | Strategy::Macd => {
            for fast in [5, 10, 15, 20, 30, 40] {
                for slow in [20, 30, 50, 80, 100, 150] {
                    if fast < slow {
                        out.push(StrategyParams {
                            fast,
                            slow,
                            ..StrategyParams::default()
                        });
                    }
                }
            }
        }
        Strategy::Rsi => {
            for rsi_period in [7, 10, 14, 21] {
                for oversold in [20.0, 25.0, 30.0, 35.0] {
                    out.push(StrategyParams {
                        rsi_period,
                        oversold,
                        overbought: 100.0 - oversold,
                        ..StrategyParams::default()
                    });
                }
            }
        }
        Strategy::Bollinger => {
            for bb_period in [10, 15, 20, 30, 50] {
                for bb_multiplier in [1.5, 2.0, 2.5, 3.0] {
                    out.push(StrategyParams {
                        bb_period,
                        bb_multiplier,
                        ..StrategyParams::default()
                    });
                }
            }
        }
        Strategy::Donchian => {
            for channel_period in [10, 15, 20, 30, 40, 55] {
                out.push(StrategyParams {
                    channel_period,
                    ..StrategyParams::default()
                });
            }
        }
    }
    out
}

fn sweep_label(strategy: Strategy, params: &StrategyParams) -> String {
    match strategy {
        Strategy::Sma | Strategy::Macd => format!("{} / {}", params.fast, params.slow),
        Strategy::Rsi => format!("{} · {} / {}", params.rsi_period, params.oversold, params.overbought),
        Strategy::Bollinger => format!("{} · {}×", params.bb_period, params.bb_multiplier),
        Strategy::Donchian => params.channel_period.to_string(),
    }
}

/// Run the engine over the grid on one set of bars. Ranking is by Sharpe, then
/// total return; a parameter set that never traded is dropped because it has no
/// strategy to speak of.
fn sweep_rows(strategy: Strategy, bars: &[Bar], base: &Params) -> (usize, Vec<SweepRow>) {
    let mut evaluated = 0;
    let mut rows = Vec::new();
    for strategy_params in candidates(strategy) {
        let params = StrategyParams { ..strategy_params }.sanitized();
        if bars.len() < params.warmup_for(strategy) + 2 {
            continue;
        }
        evaluated += 1;
        let run = Params {
            mode: Mode::Auto,
            symbol: base.symbol.clone(),
            days: base.days,
            strategy,
            strategy_params: params,
            fast: params.fast,
            slow: params.slow,
            initial_cash: base.initial_cash,
            fee_bps: base.fee_bps,
            slippage_bps: base.slippage_bps,
            executions: Vec::new(),
        };
        let result = simulate_auto(&run, bars);
        let metrics = &result.metrics;
        if metrics.trades == 0 {
            continue;
        }
        rows.push(SweepRow {
            label: sweep_label(strategy, &params),
            total_return_pct: metrics.total_return_pct,
            sharpe: metrics.sharpe,
            max_drawdown_pct: metrics.max_drawdown_pct,
            trades: metrics.trades,
            params,
        });
    }
    rows.sort_by(|a, b| {
        b.sharpe
            .partial_cmp(&a.sharpe)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(
                b.total_return_pct
                    .partial_cmp(&a.total_return_pct)
                    .unwrap_or(std::cmp::Ordering::Equal),
            )
    });
    rows.truncate(12);
    (evaluated, rows)
}

/// Test every parameter set in a strategy's grid over one bar history and return
/// the best by Sharpe. Nothing is stored: a sweep is a quick look, and a run the
/// user wants to keep is re-run through `run_backtest`.
#[tauri::command]
pub async fn sweep_backtest(
    state: State<'_, Arc<AppState>>,
    req: SweepReq,
) -> Ipc<SweepResult> {
    let symbol = normalize_market_symbol(&req.symbol)?;
    let days = req.days.unwrap_or(365);
    if !(60..=3650).contains(&days) {
        return Err(bad_request("days must be between 60 and 3650").into());
    }
    let strategy = Strategy::parse(req.strategy.as_deref().unwrap_or("sma"));
    let initial_cash = req.initial_cash.unwrap_or(10_000.0);
    let fee_bps = req.fee_bps.unwrap_or(0.0).clamp(0.0, 100.0);
    let slippage_bps = req.slippage_bps.unwrap_or(0.0).clamp(0.0, 200.0);
    if !initial_cash.is_finite() || initial_cash <= 0.0 {
        return Err(bad_request("starting cash must be greater than zero").into());
    }

    let bars = load_bars(&state, &symbol, days).await?;
    if bars.is_empty() {
        return Err(bad_request(format!("no daily bars for {symbol}")).into());
    }

    let base = Params {
        mode: Mode::Auto,
        symbol: symbol.clone(),
        days,
        strategy,
        strategy_params: StrategyParams::default(),
        fast: 20,
        slow: 50,
        initial_cash,
        fee_bps,
        slippage_bps,
        executions: Vec::new(),
    };
    let (evaluated, rows) = sweep_rows(strategy, &bars, &base);
    Ok(SweepResult {
        symbol,
        strategy: strategy.label().to_string(),
        days,
        evaluated,
        rows,
    })
}

/// The last few stored runs, newest first, for the pane's history list.
#[tauri::command]
pub async fn list_backtests(
    state: State<'_, Arc<AppState>>,
    limit: Option<usize>,
) -> Ipc<Vec<BacktestSummary>> {
    let Some(storage) = state.storage() else {
        return Ok(Vec::new());
    };
    let limit = limit.unwrap_or(8).clamp(1, 50);
    storage.list_backtests(limit).map_err(Into::into)
}

/// Reopen one stored run. The row keeps the whole result, so the pane can show
/// a past run without re-running the engine (or refetching bars).
#[tauri::command]
pub async fn get_backtest(
    state: State<'_, Arc<AppState>>,
    id: i64,
) -> Ipc<BacktestResult> {
    let Some(storage) = state.storage() else {
        return Err("run history needs the local database".to_string());
    };
    let Some(json) = storage.backtest_result(id)? else {
        return Err(format!("run {id} is not in the local database"));
    };
    serde_json::from_str(&json)
        .map_err(|_| "that run was stored before the metric change".to_string())
}

/// Evaluate a manual replay without storing it.
///
/// The pane calls this after every decision and every cash/cursor change, so it
/// must stay cheap: bars come from a short-lived cache and nothing is written.
#[tauri::command]
pub async fn replay_backtest(
    state: State<'_, Arc<AppState>>,
    req: BacktestReq,
) -> Ipc<BacktestResult> {
    let mut req = req;
    req.mode = Mode::Manual;
    let params = req.validate()?;
    let bars = load_bars(&state, &params.symbol, params.days).await?;
    evaluate(params_ref(&params), &bars).map_err(Into::into)
}

/// Borrow a validated request as engine params. `evaluate` takes ownership so a
/// caller can keep the params for storage afterwards.
fn params_ref(params: &Params) -> Params {
    Params {
        mode: params.mode,
        symbol: params.symbol.clone(),
        days: params.days,
        strategy: params.strategy,
        strategy_params: params.strategy_params,
        fast: params.fast,
        slow: params.slow,
        initial_cash: params.initial_cash,
        fee_bps: params.fee_bps,
        slippage_bps: params.slippage_bps,
        executions: params.executions.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar_series(opens: &[f64], closes: &[f64]) -> Vec<Bar> {
        opens
            .iter()
            .zip(closes)
            .enumerate()
            .map(|(index, (open, close))| Bar {
                time: 1_700_000_000 + index as i64 * 86_400,
                open: *open,
                high: open.max(*close) + 1.0,
                low: open.min(*close) - 1.0,
                close: *close,
                volume: 1_000.0,
            })
            .collect()
    }

    fn auto_params(fast: usize, slow: usize, cash: f64, fee_bps: f64) -> Params {
        Params {
            mode: Mode::Auto,
            symbol: "AAPL".to_string(),
            days: 365,
            strategy: Strategy::Sma,
            strategy_params: StrategyParams { fast, slow, ..Default::default() },
            fast,
            slow,
            initial_cash: cash,
            fee_bps,
            slippage_bps: 0.0,
            executions: Vec::new(),
        }
    }

    fn manual_params(cash: f64, executions: Vec<Execution>) -> Params {
        Params {
            mode: Mode::Manual,
            symbol: "AAPL".to_string(),
            days: 365,
            strategy: Strategy::Sma,
            strategy_params: StrategyParams::default(),
            fast: 20,
            slow: 50,
            initial_cash: cash,
            fee_bps: 0.0,
            slippage_bps: 0.0,
            executions,
        }
    }

    fn exec(time: i64, side: Side, qty: Option<f64>) -> Execution {
        Execution {
            time,
            side,
            intent: Intent::Open,
            qty,
            notional: None,
            percent: None,
        }
    }

    fn exit(time: i64, side: Side, qty: Option<f64>) -> Execution {
        Execution {
            intent: Intent::Close,
            ..exec(time, side, qty)
        }
    }

    #[test]
    fn signal_executes_on_the_next_open() {
        let closes = [10.0, 10.0, 10.0, 10.0, 20.0, 20.0, 20.0];
        let opens = [10.0, 10.0, 10.0, 10.0, 10.0, 200.0, 20.0];
        let bars = bar_series(&opens, &closes);
        let result = simulate_auto(&auto_params(2, 3, 1_000.0, 0.0), &bars);

        let open = result.open_position.expect("cross above should enter");
        assert_eq!(open.entry_price, 200.0);
        assert_eq!(result.metrics.trades, 0);
        assert_eq!(result.equity_curve.len(), closes.len());
    }

    #[test]
    fn flat_market_does_not_trade() {
        let closes = [100.0; 20];
        let result = simulate_auto(&auto_params(2, 3, 10_000.0, 0.0), &bar_series(&closes, &closes));

        assert_eq!(result.metrics.trades, 0);
        assert!(result.open_position.is_none());
        assert!((result.metrics.total_return_pct).abs() < 1e-9);
        assert!(result.metrics.max_drawdown_pct <= 0.0);
    }

    #[test]
    fn drawdown_curve_tracks_the_distance_below_the_peak() {
        let curve: Vec<EquityPoint> = [1_000.0, 1_200.0, 900.0, 1_100.0, 1_200.0]
            .iter()
            .enumerate()
            .map(|(index, equity)| EquityPoint {
                time: 1_700_000_000 + index as i64 * 86_400,
                equity: *equity,
                benchmark: *equity,
            })
            .collect();

        let points = drawdown_curve(&curve, 1_000.0);
        assert_eq!(points.len(), curve.len());
        assert_eq!(points[0].pct, 0.0);
        assert_eq!(points[1].pct, 0.0);
        assert!((points[2].pct - -25.0).abs() < 1e-9);
        assert!((points[3].pct - (1_100.0 - 1_200.0) / 1_200.0 * 100.0).abs() < 1e-9);
        assert_eq!(points[4].pct, 0.0);
        for point in &points {
            assert!(point.pct <= 0.0, "an underwater point is never positive");
        }
    }

    #[test]
    fn monthly_returns_roll_over_calendar_months() {
        use chrono::{NaiveDate, TimeZone};
        let stamp = |year: i32, month: u32, day: u32| {
            Utc.from_utc_datetime(
                &NaiveDate::from_ymd_opt(year, month, day)
                    .unwrap()
                    .and_hms_opt(0, 0, 0)
                    .unwrap(),
            )
            .timestamp()
        };
        let curve = vec![
            EquityPoint { time: stamp(2024, 1, 31), equity: 1_100.0, benchmark: 1_100.0 },
            EquityPoint { time: stamp(2024, 2, 29), equity: 990.0, benchmark: 990.0 },
            EquityPoint { time: stamp(2024, 3, 31), equity: 1_089.0, benchmark: 1_089.0 },
        ];

        let rows = monthly_returns(&curve, 1_000.0);
        assert_eq!(rows.len(), 3);
        assert_eq!((rows[0].year, rows[0].month), (2024, 1));
        assert!((rows[0].pct - 10.0).abs() < 1e-9);
        assert!((rows[1].pct - -10.0).abs() < 1e-9);
        assert!((rows[2].pct - 10.0).abs() < 1e-9);
    }

    #[test]
    fn a_run_carries_the_drawdown_and_monthly_curves() {
        let closes = [10.0, 10.0, 10.0, 10.0, 20.0, 30.0, 50.0, 60.0, 55.0, 40.0, 40.0];
        let result = simulate_auto(&auto_params(2, 3, 1_000.0, 0.0), &bar_series(&closes, &closes));

        assert_eq!(result.drawdown_curve.len(), result.equity_curve.len());
        assert!(!result.monthly_returns.is_empty());
        assert!(result.metrics.avg_hold_days >= 0.0);
    }

    #[test]
    fn a_round_trip_books_win_and_drawdown() {
        let closes = [10.0, 10.0, 10.0, 10.0, 20.0, 30.0, 50.0, 60.0, 55.0, 40.0, 40.0];
        let result = simulate_auto(&auto_params(2, 3, 1_000.0, 0.0), &bar_series(&closes, &closes));

        assert_eq!(result.metrics.trades, 1);
        assert!(result.closed_trades[0].pnl > 0.0);
        assert!(result.metrics.max_drawdown_pct < 0.0);
        assert!(result.metrics.win_rate_pct > 0.0);
        // One winning trade and no losers: profit factor is reported as 0 so the
        // value stays JSON-safe; the pane reads "no losing trades" from losses == 0.
        assert_eq!(result.metrics.losses, 0);
        assert_eq!(result.metrics.profit_factor, 0.0);
    }

    #[test]
    fn profit_factor_uses_gross_wins_over_gross_losses() {
        let closes = [10.0, 10.0, 10.0, 10.0, 20.0, 30.0, 10.0, 9.0, 9.0, 9.0, 9.0, 9.0];
        let result = simulate_auto(&auto_params(2, 3, 1_000.0, 0.0), &bar_series(&closes, &closes));

        assert!(result.metrics.trades >= 1);
        assert!(result.metrics.profit_factor >= 0.0);
        assert!(result.metrics.expectancy_pct.is_finite());
    }

    #[test]
    fn fees_reduce_the_round_trip() {
        let closes = [10.0, 10.0, 10.0, 10.0, 20.0, 30.0, 50.0, 60.0, 55.0, 40.0, 40.0];
        let bars = bar_series(&closes, &closes);
        let free = simulate_auto(&auto_params(2, 3, 1_000.0, 0.0), &bars);
        let paid = simulate_auto(&auto_params(2, 3, 1_000.0, 50.0), &bars);

        assert!(paid.final_equity < free.final_equity);
        assert_eq!(paid.metrics.trades, free.metrics.trades);
    }

    #[test]
    fn slippage_moves_the_fill_against_the_trade() {
        let closes = [10.0, 10.0, 10.0, 10.0, 20.0, 20.0, 20.0];
        let opens = [10.0, 10.0, 10.0, 10.0, 10.0, 20.0, 20.0];
        let bars = bar_series(&opens, &closes);
        let clean = simulate_auto(&auto_params(2, 3, 1_000.0, 0.0), &bars);
        let mut slipped = auto_params(2, 3, 1_000.0, 0.0);
        slipped.slippage_bps = 50.0;
        let paid = simulate_auto(&slipped, &bars);

        assert!(paid.open_position.unwrap().entry_price > clean.open_position.unwrap().entry_price);
    }

    #[test]
    fn manual_buys_and_sells_at_the_close() {
        let closes = [10.0, 12.0, 14.0, 9.0];
        let bars = bar_series(&closes, &closes);
        let executions = vec![
            exec(bars[1].time, Side::Buy, Some(50.0)),
            exit(bars[3].time, Side::Sell, Some(50.0)),
        ];
        let result = simulate_manual(&manual_params(1_000.0, executions), &bars);

        assert_eq!(result.metrics.trades, 1);
        assert_eq!(result.decisions.len(), 2);
        assert_eq!(result.decisions[0].price, 12.0);
        assert_eq!(result.decisions[1].price, 9.0);
        assert!(result.closed_trades[0].pnl < 0.0);
        assert!((result.final_equity - (1_000.0 - 50.0 * 3.0)).abs() < 1e-9);
        assert!(result.rejections.is_empty());
        assert!(result.open_position.is_none());
    }

    #[test]
    fn manual_closes_never_flip_past_flat() {
        let closes = [10.0, 10.0, 10.0];
        let bars = bar_series(&closes, &closes);
        let executions = vec![
            exec(bars[0].time, Side::Buy, Some(1.0)),
            exit(bars[1].time, Side::Sell, Some(9.0)),
        ];
        let result = simulate_manual(&manual_params(1_000.0, executions), &bars);

        assert_eq!(result.decisions.len(), 2);
        assert_eq!(result.decisions[1].qty, 1.0);
        assert_eq!(result.decisions[1].qty_after, 0.0);
        assert!(result.open_position.is_none());
        // A close with nothing left to close is a rejection, not a short.
        let flat = vec![
            exec(bars[0].time, Side::Buy, Some(1.0)),
            exit(bars[1].time, Side::Sell, None),
            exit(bars[2].time, Side::Sell, None),
        ];
        let again = simulate_manual(&manual_params(1_000.0, flat), &bars);
        assert_eq!(again.rejections.len(), 1);
        assert_eq!(again.rejections[0].reason, "Nothing long");
        assert_eq!(again.decisions[1].qty_after, 0.0);
    }

    #[test]
    fn manual_shorts_and_covers_at_the_close() {
        let closes = [10.0, 8.0, 12.0];
        let bars = bar_series(&closes, &closes);
        let executions = vec![
            exec(bars[0].time, Side::Sell, Some(50.0)),
            exit(bars[1].time, Side::Buy, Some(50.0)),
        ];
        let result = simulate_manual(&manual_params(1_000.0, executions), &bars);

        assert!(result.rejections.is_empty());
        assert_eq!(result.decisions[0].intent, Intent::Open);
        assert_eq!(result.decisions[1].intent, Intent::Close);
        assert_eq!(result.decisions[0].qty_after, -50.0);
        assert_eq!(result.decisions[1].qty_after, 0.0);
        assert_eq!(result.metrics.trades, 1);
        assert_eq!(result.metrics.wins, 1);
        assert!((result.closed_trades[0].pnl - 100.0).abs() < 1e-9);
        assert!((result.final_equity - 1_100.0).abs() < 1e-9);

        // A short marked against a rising price is an unrealised loss.
        let losing = vec![exec(bars[0].time, Side::Sell, Some(50.0))];
        let open = simulate_manual(&manual_params(1_000.0, losing), &bars);
        let position = open.open_position.expect("short stays open");
        assert_eq!(position.qty, -50.0);
        assert!(position.unrealized_pnl < 0.0);
        assert!((open.final_equity - (1_000.0 - 50.0 * 2.0)).abs() < 1e-9);
    }

    #[test]
    fn manual_short_is_cash_secured() {
        let closes = [10.0, 10.0];
        let bars = bar_series(&closes, &closes);
        let executions = vec![exec(bars[0].time, Side::Sell, Some(200.0))];
        let result = simulate_manual(&manual_params(1_000.0, executions), &bars);

        assert!(result.decisions.is_empty());
        assert_eq!(result.rejections[0].reason, "Above cash");
        assert!(result.open_position.is_none());
    }

    #[test]
    fn manual_cannot_flip_without_closing_first() {
        let closes = [10.0, 10.0, 10.0];
        let bars = bar_series(&closes, &closes);
        let long_then_short = vec![
            exec(bars[0].time, Side::Buy, Some(10.0)),
            exec(bars[1].time, Side::Sell, Some(5.0)),
        ];
        let result = simulate_manual(&manual_params(1_000.0, long_then_short), &bars);
        assert_eq!(result.decisions.len(), 1);
        assert_eq!(result.rejections[0].reason, "Long held");
        assert_eq!(result.decisions[0].qty_after, 10.0);

        let short_then_long = vec![
            exec(bars[0].time, Side::Sell, Some(10.0)),
            exec(bars[1].time, Side::Buy, Some(5.0)),
        ];
        let result = simulate_manual(&manual_params(1_000.0, short_then_long), &bars);
        assert_eq!(result.rejections[0].reason, "Short held");
        assert_eq!(result.decisions[0].qty_after, -10.0);
    }

    #[test]
    fn manual_sizes_from_notional_and_percent() {
        let closes = [10.0, 10.0, 10.0];
        let bars = bar_series(&closes, &closes);
        let by_percent = Execution {
            percent: Some(50.0),
            ..exec(bars[0].time, Side::Buy, None)
        };
        let by_notional = Execution {
            notional: Some(250.0),
            ..exec(bars[1].time, Side::Buy, None)
        };
        let result = simulate_manual(
            &manual_params(1_000.0, vec![by_percent, by_notional]),
            &bars,
        );

        assert!(result.rejections.is_empty());
        assert_eq!(result.decisions[0].qty, 50.0);
        assert_eq!(result.decisions[1].qty, 25.0);
        assert_eq!(result.decisions[1].qty_after, 75.0);
        assert!((result.decisions[1].cash_after - 250.0).abs() < 1e-9);
    }

    #[test]
    fn manual_close_percent_is_a_share_of_the_position() {
        let closes = [10.0, 12.0, 14.0];
        let bars = bar_series(&closes, &closes);
        let partial = Execution {
            percent: Some(40.0),
            ..exit(bars[1].time, Side::Sell, None)
        };
        let executions = vec![exec(bars[0].time, Side::Buy, Some(100.0)), partial];
        let result = simulate_manual(&manual_params(2_000.0, executions), &bars);

        assert!(result.rejections.is_empty());
        assert_eq!(result.decisions[1].qty, 40.0);
        assert_eq!(result.decisions[1].qty_after, 60.0);
        assert!(result.open_position.is_some());
        assert!((result.closed_trades[0].pnl - 40.0 * 2.0).abs() < 1e-9);
    }

    #[test]
    fn floor_shares_never_rounds_a_size_up() {
        assert_eq!(floor_shares(1.999_99), 1.9999);
        assert_eq!(floor_shares(0.000_01), 0.0);
        assert_eq!(floor_shares(-3.0), 0.0);
        assert_eq!(floor_shares(f64::NAN), 0.0);
    }

    #[test]
    fn manual_rejects_unknown_times_and_out_of_order_decisions() {
        let closes = [10.0, 10.0];
        let bars = bar_series(&closes, &closes);
        let executions = vec![
            exec(bars[0].time, Side::Buy, Some(1.0)),
            exec(bars[1].time + 5_000, Side::Buy, Some(1.0)),
            exec(bars[0].time, Side::Sell, Some(1.0)),
        ];
        let result = simulate_manual(&manual_params(1_000.0, executions), &bars);

        assert_eq!(result.decisions.len(), 1);
        assert_eq!(result.rejections.len(), 2);
        assert_eq!(result.rejections[0].reason, "No bar");
        assert_eq!(result.rejections[1].reason, "Out of order");
    }

    #[test]
    fn manual_rejects_a_buy_above_cash() {
        let closes = [100.0, 100.0];
        let bars = bar_series(&closes, &closes);
        let executions = vec![exec(bars[0].time, Side::Buy, Some(50.0))];
        let result = simulate_manual(&manual_params(1_000.0, executions), &bars);

        assert!(result.decisions.is_empty());
        assert_eq!(result.rejections[0].reason, "Above cash");
        assert!(result.open_position.is_none());
    }

    #[test]
    fn manual_is_a_fold_so_every_bar_has_its_own_equity() {
        let closes = [10.0, 11.0, 12.0, 13.0];
        let bars = bar_series(&closes, &closes);
        let executions = vec![exec(bars[1].time, Side::Buy, Some(10.0))];
        let result = simulate_manual(&manual_params(1_000.0, executions), &bars);

        // The bar before the decision must show untouched cash.
        assert!((result.equity_curve[0].equity - 1_000.0).abs() < 1e-9);
        // The decision bar and later bars mark the position to each close.
        assert!((result.equity_curve[1].equity - (890.0 + 10.0 * 11.0)).abs() < 1e-9);
        assert!((result.equity_curve[3].equity - (890.0 + 10.0 * 13.0)).abs() < 1e-9);
        assert!((result.decisions[0].equity_after - result.equity_curve[1].equity).abs() < 1e-9);
    }

    #[test]
    fn manual_is_deterministic() {
        let closes = [10.0, 12.0, 9.0, 15.0];
        let bars = bar_series(&closes, &closes);
        let deterministic = vec![
            exec(bars[0].time, Side::Sell, Some(20.0)),
            exit(bars[2].time, Side::Buy, Some(20.0)),
        ];
        let short = simulate_manual(&manual_params(1_000.0, deterministic.clone()), &bars);
        let again = simulate_manual(&manual_params(1_000.0, deterministic), &bars);
        assert_eq!(short.final_equity.to_bits(), again.final_equity.to_bits());

        let executions = vec![
            exec(bars[0].time, Side::Buy, Some(20.0)),
            exit(bars[2].time, Side::Sell, Some(20.0)),
        ];
        let first = simulate_manual(&manual_params(1_000.0, executions.clone()), &bars);
        let second = simulate_manual(&manual_params(1_000.0, executions), &bars);

        assert_eq!(first.final_equity.to_bits(), second.final_equity.to_bits());
        assert_eq!(first.metrics.sharpe.to_bits(), second.metrics.sharpe.to_bits());
    }

    #[test]
    fn metrics_match_a_hand_built_curve() {
        // 100 -> 110 -> 99 -> 121: +21 %, worst trough -10 %, exposure 0.
        let curve: Vec<EquityPoint> = [100.0, 110.0, 99.0, 121.0]
            .iter()
            .enumerate()
            .map(|(index, equity)| EquityPoint {
                time: 1_700_000_000 + index as i64 * 86_400,
                equity: *equity,
                benchmark: 100.0,
            })
            .collect();
        let metrics = compute_metrics(&curve, &[], 100.0, 121.0, 4, 0);

        assert!((metrics.total_return_pct - 21.0).abs() < 1e-9);
        assert!((metrics.max_drawdown_pct - -10.0).abs() < 1e-9);
        assert!(metrics.calmar > 0.0);
        assert_eq!(metrics.exposure_pct, 0.0);
        assert_eq!(metrics.trades, 0);
    }

    #[test]
    fn exposure_counts_bars_in_the_market() {
        let closes = [10.0, 10.0, 10.0, 10.0];
        let bars = bar_series(&closes, &closes);
        let executions = vec![exec(bars[1].time, Side::Buy, Some(1.0))];
        let result = simulate_manual(&manual_params(1_000.0, executions), &bars);

        assert!((result.metrics.exposure_pct - 75.0).abs() < 1e-9);
    }

    #[test]
    fn request_accepts_the_payload_the_ui_sends() {
        let req: BacktestReq = serde_json::from_str(
            r#"{"symbol":"AAPL","mode":"auto","days":365,"fast":20,"slow":50,
                "initialCash":10000,"feeBps":0,"slippageBps":5}"#,
        )
        .expect("backtest payload from ui/src/api.ts must deserialize");

        assert_eq!(req.symbol, "AAPL");
        assert!(matches!(req.mode, Mode::Auto));
        assert_eq!(req.fast, Some(20));
        assert_eq!(req.slippage_bps, Some(5.0));
    }

    #[test]
    fn manual_payload_deserializes_executions() {
        let req: BacktestReq = serde_json::from_str(
            r#"{"symbol":"AAPL","mode":"manual","days":365,"initialCash":10000,
                "executions":[{"time":1732051200,"side":"buy","qty":55},
                              {"time":1733433600,"side":"sell"}]}"#,
        )
        .expect("manual payload must deserialize");

        assert!(matches!(req.mode, Mode::Manual));
        assert_eq!(req.executions.len(), 2);
        assert!(matches!(req.executions[0].side, Side::Buy));
        assert_eq!(req.executions[0].qty, Some(55.0));
        assert_eq!(req.executions[0].intent, Intent::Open);
        assert_eq!(req.executions[1].qty, None);
        assert_eq!(req.executions[1].intent, Intent::Open);

        let sized: BacktestReq = serde_json::from_str(
            r#"{"symbol":"AAPL","mode":"manual","days":365,"initialCash":10000,
                "executions":[{"time":1732051200,"side":"sell","intent":"open","percent":50},
                              {"time":1733433600,"side":"buy","intent":"close","notional":500}]}"#,
        )
        .expect("a short with percent sizing must deserialize");
        assert_eq!(sized.executions[0].percent, Some(50.0));
        assert_eq!(sized.executions[1].intent, Intent::Close);
        assert_eq!(sized.executions[1].notional, Some(500.0));

        // The default windows apply even in manual mode.
        assert_eq!(req.fast.unwrap_or(20), 20);
    }

    #[test]
    fn request_validation_rejects_bad_windows_and_cash() {
        let req = BacktestReq {
            strategy: None,
            strategy_params: None,
            symbol: "AAPL".to_string(),
            mode: Mode::Auto,
            days: Some(365),
            fast: Some(50),
            slow: Some(20),
            initial_cash: Some(10_000.0),
            fee_bps: Some(0.0),
            slippage_bps: Some(0.0),
            executions: Vec::new(),
        };
        assert!(req.validate().is_err());

        let req = BacktestReq {
            strategy: None,
            strategy_params: None,
            symbol: "AAPL".to_string(),
            mode: Mode::Auto,
            days: Some(365),
            fast: Some(20),
            slow: Some(50),
            initial_cash: Some(0.0),
            fee_bps: Some(0.0),
            slippage_bps: Some(0.0),
            executions: Vec::new(),
        };
        assert!(req.validate().is_err());
    }

    #[test]
    fn manual_validation_rejects_a_non_positive_quantity() {
        let req = BacktestReq {
            strategy: None,
            strategy_params: None,
            symbol: "AAPL".to_string(),
            mode: Mode::Manual,
            days: Some(365),
            fast: Some(20),
            slow: Some(50),
            initial_cash: Some(10_000.0),
            fee_bps: Some(0.0),
            slippage_bps: Some(0.0),
            executions: vec![Execution {
                time: 1_700_000_000,
                side: Side::Buy,
                intent: Intent::Open,
                qty: Some(0.0),
                notional: None,
                percent: None,
            }],
        };
        assert!(req.validate().is_err());
    }

    #[test]
    fn a_sweep_ranks_by_sharpe_and_drops_idle_sets() {
        // An oscillating series makes every SMA pair trade at least once.
        let closes: Vec<f64> = (0..220)
            .map(|i| 100.0 + 12.0 * (i as f64 / 7.0).sin() + i as f64 * 0.05)
            .collect();
        let bars = bar_series(&closes, &closes);
        let base = auto_params(20, 50, 10_000.0, 0.0);

        let (evaluated, rows) = sweep_rows(Strategy::Sma, &bars, &base);
        assert!(evaluated >= 20, "the SMA grid is larger than a handful");
        assert!(!rows.is_empty(), "an oscillating series must trade");
        for pair in rows.windows(2) {
            if pair[0].sharpe.is_nan() || pair[1].sharpe.is_nan() {
                continue;
            }
            assert!(pair[0].sharpe >= pair[1].sharpe, "rows rank by Sharpe");
        }
        assert!(rows.iter().all(|row| row.trades > 0));
        assert!(rows.len() <= 12, "the list is capped");
    }

    #[test]
    fn alpha_is_the_gap_over_buy_and_hold() {
        let closes = [10.0, 11.0, 12.0, 11.0, 13.0, 15.0, 14.0, 16.0];
        let bars = bar_series(&closes, &closes);
        let result = simulate_auto(&auto_params(2, 3, 10_000.0, 0.0), &bars);
        let m = &result.metrics;
        assert!((m.alpha_pct - (m.total_return_pct - m.benchmark_return_pct)).abs() < 1e-9);
    }
}

// ---------------------------------------------------------------------------
// Strategy screen
// ---------------------------------------------------------------------------

/// One strategy's full-window and split scores.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRow {
    pub strategy: String,
    pub label: String,
    /// Whole window.
    pub metrics: Metrics,
    /// First `split_pct` of the bars.
    pub in_sample: Metrics,
    /// The rest. This is the only number that says anything about the future.
    pub out_sample: Metrics,
    pub trades_in: usize,
    pub trades_out: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenResult {
    pub symbol: String,
    pub days: i64,
    pub start: String,
    pub end: String,
    /// First bar of the out-of-sample window.
    pub split_date: String,
    pub split_pct: f64,
    /// Sorted by out-of-sample Sharpe, then return. Best first.
    pub rows: Vec<ScreenRow>,
    pub fees: f64,
    pub slippage: f64,
}

/// Turn the same window into bars the strategies have never seen.
///
/// Capital resets at the split, which is what makes the two halves comparable:
/// the out-of-sample run starts with the same cash as the in-sample one, so a
/// lucky bull run in the first half cannot carry the second.
fn split_bars(bars: &[Bar], split_pct: f64) -> (Vec<Bar>, Vec<Bar>) {
    let cut = ((bars.len() as f64 * split_pct / 100.0).round() as usize).clamp(1, bars.len());
    (bars[..cut].to_vec(), bars[cut..].to_vec())
}

/// Score every strategy on one symbol: full window, in-sample, out-of-sample.
#[tauri::command]
pub async fn screen_strategies(
    state: State<'_, Arc<AppState>>,
    symbol: String,
    days: Option<i64>,
    split_pct: Option<f64>,
) -> Ipc<ScreenResult> {
    let symbol = normalize_market_symbol(&symbol)?;
    let days = days.unwrap_or(730);
    if !(60..=3650).contains(&days) {
        return Err(bad_request("days must be between 60 and 3650").to_string());
    }
    let split_pct = split_pct.unwrap_or(70.0).clamp(50.0, 90.0);

    let bars = load_bars(&state, &symbol, days).await?;
    if bars.is_empty() {
        return Err(bad_request(format!("no daily bars for {symbol}")).to_string());
    }

    let params = StrategyParams {
        fast: 20,
        slow: 50,
        ..Default::default()
    };
    let warmup = params.warmup_for(Strategy::Sma);
    if bars.len() < warmup * 2 + 10 {
        return Err(bad_request("range too short to split into test and holdout").to_string());
    }

    let (in_sample, out_sample) = split_bars(&bars, split_pct);
    let mut rows: Vec<ScreenRow> = Vec::new();

    for strategy in [
        Strategy::Sma,
        Strategy::Macd,
        Strategy::Rsi,
        Strategy::Bollinger,
        Strategy::Donchian,
    ] {
        let base = Params {
            mode: Mode::Auto,
            symbol: symbol.clone(),
            days,
            strategy,
            strategy_params: params,
            fast: params.fast,
            slow: params.slow,
            initial_cash: 10_000.0,
            fee_bps: 5.0,
            slippage_bps: 5.0,
            executions: Vec::new(),
        };

        let full = simulate_auto(&base, &bars);
        let inside = simulate_auto(&base, &in_sample);
        let outside = simulate_auto(&base, &out_sample);

        rows.push(ScreenRow {
            strategy: strategy_key(strategy).to_string(),
            label: strategy.label().to_string(),
            trades_in: inside.metrics.trades,
            trades_out: outside.metrics.trades,
            metrics: full.metrics,
            in_sample: inside.metrics,
            out_sample: outside.metrics,
        });
    }

    rank(&mut rows);

    Ok(ScreenResult {
        symbol,
        days,
        start: bars.first().map(|bar| date(bar.time)).unwrap_or_default(),
        end: bars.last().map(|bar| date(bar.time)).unwrap_or_default(),
        split_date: out_sample
            .first()
            .map(|bar| date(bar.time))
            .unwrap_or_default(),
        split_pct,
        rows,
        fees: 5.0,
        slippage: 5.0,
    })
}

/// Rank by the number that survives contact with unseen data: out-of-sample
/// Sharpe, then out-of-sample return. Extracted so the ordering is testable.
fn rank(rows: &mut [ScreenRow]) {
    rows.sort_by(|a, b| {
        b.out_sample
            .sharpe
            .partial_cmp(&a.out_sample.sharpe)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(
                b.out_sample
                    .total_return_pct
                    .partial_cmp(&a.out_sample.total_return_pct)
                    .unwrap_or(std::cmp::Ordering::Equal),
            )
    });
}

fn strategy_key(strategy: Strategy) -> &'static str {
    match strategy {
        Strategy::Sma => "sma",
        Strategy::Macd => "macd",
        Strategy::Rsi => "rsi",
        Strategy::Bollinger => "bollinger",
        Strategy::Donchian => "donchian",
    }
}

#[cfg(test)]
mod screen_tests {
    use super::*;

    fn series(len: usize) -> Vec<Bar> {
        (0..len)
            .map(|index| Bar {
                time: 1_700_000_000 + index as i64 * 86_400,
                open: 100.0 + index as f64 * 0.2,
                high: 101.0 + index as f64 * 0.2,
                low: 99.0 + index as f64 * 0.2,
                close: 100.0 + index as f64 * 0.2,
                volume: 1_000.0,
            })
            .collect()
    }

    #[test]
    fn a_split_cuts_the_window_without_overlap_or_gap() {
        let bars = series(100);
        let (inside, outside) = split_bars(&bars, 70.0);

        assert_eq!(inside.len(), 70);
        assert_eq!(outside.len(), 30);
        assert_eq!(inside.last().unwrap().time + 86_400, outside[0].time);
        assert_eq!(inside.len() + outside.len(), bars.len());
    }

    #[test]
    fn the_split_respects_the_configured_share() {
        let bars = series(200);
        let (inside, outside) = split_bars(&bars, 50.0);
        assert_eq!(inside.len(), 100);
        assert_eq!(outside.len(), 100);

        let (inside, outside) = split_bars(&bars, 90.0);
        assert_eq!(inside.len(), 180);
        assert_eq!(outside.len(), 20);
    }

    #[test]
    fn a_tiny_series_never_yields_an_empty_half() {
        let bars = series(3);
        let (inside, outside) = split_bars(&bars, 70.0);
        assert!(!inside.is_empty());
        // 3 * 0.7 rounds to 2, so the holdout keeps the last bar.
        assert_eq!(outside.len(), 1);
    }

    fn row(label: &str, oos_sharpe: f64, oos_return: f64) -> ScreenRow {
        let mut metrics = Metrics::default();
        metrics.sharpe = oos_sharpe;
        metrics.total_return_pct = oos_return;
        ScreenRow {
            strategy: label.to_string(),
            label: label.to_string(),
            metrics: Metrics::default(),
            in_sample: Metrics::default(),
            out_sample: metrics,
            trades_in: 0,
            trades_out: 0,
        }
    }

    #[test]
    fn ranking_uses_out_of_sample_sharpe_first() {
        // The trap looks brilliant in-sample and collapses on the holdout.
        let mut rows = vec![
            row("trap", 0.2, 4.0),
            row("honest", 1.4, 12.0),
        ];
        rows[0].in_sample.sharpe = 3.4;
        rows[0].metrics.sharpe = 2.9;
        rows[0].metrics.total_return_pct = 80.0;
        rows[1].in_sample.sharpe = 0.6;
        rank(&mut rows);

        assert_eq!(rows[0].label, "honest");
    }

    #[test]
    fn ranking_falls_back_to_return_on_equal_sharpe() {
        let mut rows = vec![row("low", 1.0, 5.0), row("high", 1.0, 22.0)];
        rank(&mut rows);
        assert_eq!(rows[0].label, "high");
    }

    #[test]
    fn a_ranked_row_keeps_all_three_windows() {
        let mut rows = vec![row("sma", 1.0, 10.0), row("rsi", 2.0, 20.0)];
        rank(&mut rows);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].label, "rsi");
        // Every row carries the full window, the test half and the holdout.
        let _ = (&rows[0].metrics, &rows[0].in_sample, &rows[0].out_sample);
    }
}
