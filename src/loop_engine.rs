//! The loop engine: a supervised tick that turns signals into journaled decisions.
//!
//! The shape follows how production trading loops are built, not how a script is
//! written. Every tick does the same five things in order:
//!
//!   1. **Guard** — is there a session, is the market open, has the daily loss
//!      limit been breached?
//!   2. **Gather** — account equity, positions, the watchlist, cached daily bars.
//!   3. **Signal** — SMA state per symbol (state-based, so a cross is not missed
//!      when the app was closed over the weekend).
//!   4. **Gate** — max positions, per-trade notional, cooldown, existing position,
//!      live-vs-paper. Every rejection is a logged reason, never silence.
//!   5. **Journal** — one row per symbol per tick, whether it traded or not.
//!
//! Three safety properties are structural, not best-effort:
//!
//! - **Dry run is the default.** Orders are placed only when `dry_run` is off,
//!   the session is paper, and the loop is armed.
//! - **A live session never trades from the loop.** It is forced to propose only,
//!   because an unattended loop on a real account is not something this app does.
//! - **One halt path.** Daily loss, repeated tick errors or the user's Stop all go
//!   through `halt()`, which clears the task handle and records the reason.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use apca::api::v2::{account, clock, positions};

use crate::commands::{close_symbol, daily_bars, normalize_market_symbol, place_market_notional};
use crate::crypto::is_crypto;
use crate::error::{bad_request, AppError};
use crate::indicators::{atr_series, IndicatorConfig};
use crate::state::AppState;
use crate::strategy::{Regimes, Strategy, StrategyParams};

type Ipc<T> = Result<T, String>;

/// How many decisions the status payload carries. The full journal is in SQLite.
const KEEP_DECISIONS: usize = 16;
/// Consecutive tick failures before the loop halts itself.
const MAX_TICK_ERRORS: u32 = 3;
/// After an order for a symbol, do not touch that symbol again for this long.
const COOLDOWN: Duration = Duration::from_secs(120);
/// Enough history for any allowed SMA window plus the crossover lookback.
const BAR_DAYS: i64 = 220;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LoopConfig {
    /// Seconds between ticks.
    pub interval_secs: u64,
    pub fast: usize,
    pub slow: usize,
    /// Notional per entry, in dollars.
    pub notional: f64,
    pub max_positions: usize,
    /// Halt the loop when the day's P/L falls below `-max_daily_loss_pct`.
    pub max_daily_loss_pct: f64,
    /// Propose orders without sending them.
    pub dry_run: bool,
    /// Empty means "the watchlist".
    pub symbols: Vec<String>,
    /// `sma`, `macd`, `rsi` or `bollinger` — the same regimes the backtest runs.
    pub strategy: String,
    /// Size each entry from ATR risk instead of a flat notional.
    pub atr_sizing: bool,
    /// Stop distance in ATRs; only read when `atr_sizing` is on.
    pub atr_mult: f64,
    /// Percent of equity risked per entry; only read when `atr_sizing` is on.
    pub risk_pct: f64,
}

impl Default for LoopConfig {
    fn default() -> Self {
        Self {
            interval_secs: 60,
            fast: 20,
            slow: 50,
            notional: 1_000.0,
            max_positions: 4,
            max_daily_loss_pct: 3.0,
            dry_run: true,
            symbols: Vec::new(),
            strategy: "sma".to_string(),
            atr_sizing: false,
            atr_mult: 2.0,
            risk_pct: 1.0,
        }
    }
}

impl LoopConfig {
    fn validate(mut self) -> Result<Self, AppError> {
        if !(30..=3_600).contains(&self.interval_secs) {
            return Err(bad_request("interval must be between 30 and 3600 seconds"));
        }
        if !(2..=200).contains(&self.fast) {
            return Err(bad_request("fast SMA must be between 2 and 200"));
        }
        if !(3..=300).contains(&self.slow) {
            return Err(bad_request("slow SMA must be between 3 and 300"));
        }
        if self.fast >= self.slow {
            return Err(bad_request("fast SMA must be less than slow SMA"));
        }
        if !self.notional.is_finite() || !(10.0..=1_000_000.0).contains(&self.notional) {
            return Err(bad_request("notional must be between 10 and 1000000"));
        }
        if !(1..=12).contains(&self.max_positions) {
            return Err(bad_request("max positions must be between 1 and 12"));
        }
        if !self.max_daily_loss_pct.is_finite() || !(0.5..=50.0).contains(&self.max_daily_loss_pct) {
            return Err(bad_request("daily loss limit must be between 0.5 and 50 percent"));
        }
        if !matches!(self.strategy.as_str(), "sma" | "macd" | "rsi" | "bollinger") {
            return Err(bad_request("strategy must be sma, macd, rsi or bollinger"));
        }
        if !self.atr_mult.is_finite() || !(0.5..=10.0).contains(&self.atr_mult) {
            return Err(bad_request("ATR multiple must be between 0.5 and 10"));
        }
        if !self.risk_pct.is_finite() || !(0.1..=10.0).contains(&self.risk_pct) {
            return Err(bad_request("risk per trade must be between 0.1 and 10 percent"));
        }

        self.symbols = self
            .symbols
            .iter()
            .map(|symbol| normalize_market_symbol(symbol))
            .collect::<Result<Vec<_>, _>>()?;
        self.symbols.dedup();
        Ok(self)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub at: String,
    pub symbol: String,
    /// `buy`, `sell`, `propose`, `hold`, `skip`, `halt`, `error`.
    pub action: String,
    pub reason: String,
    pub price: Option<f64>,
    pub qty: Option<f64>,
    pub notional: Option<f64>,
    pub order_id: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopStatus {
    pub running: bool,
    pub halted: Option<String>,
    pub started_at: Option<String>,
    pub ticks: u64,
    pub errors: u32,
    pub next_tick_in_secs: Option<u64>,
    pub equity: Option<f64>,
    pub day_pl_pct: Option<f64>,
    /// True when orders may actually be sent on this tick.
    pub armed: bool,
    pub paper: bool,
    pub config: LoopConfig,
    pub decisions: Vec<Decision>,
}

struct Inner {
    running: bool,
    halted: Option<String>,
    started_at: Option<String>,
    ticks: u64,
    errors: u32,
    next_tick: Option<Instant>,
    equity: Option<f64>,
    day_pl_pct: Option<f64>,
    config: LoopConfig,
    decisions: Vec<Decision>,
    last_order: HashMap<String, Instant>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

/// Holds the loop's mutable state. Lives in `AppState`, like the session.
pub struct LoopEngine {
    inner: Mutex<Inner>,
}

impl Default for LoopEngine {
    fn default() -> Self {
        Self {
            inner: Mutex::new(Inner {
                running: false,
                halted: None,
                started_at: None,
                ticks: 0,
                errors: 0,
                next_tick: None,
                equity: None,
                day_pl_pct: None,
                config: LoopConfig::default(),
                decisions: Vec::new(),
                last_order: HashMap::new(),
                task: None,
            }),
        }
    }
}

impl LoopEngine {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn status(&self, paper: bool) -> LoopStatus {
        let inner = self.lock();
        let next_tick_in_secs = inner.next_tick.map(|at| {
            let now = Instant::now();
            at.checked_duration_since(now)
                .map(|left| left.as_secs())
                .unwrap_or(0)
        });
        LoopStatus {
            running: inner.running,
            halted: inner.halted.clone(),
            started_at: inner.started_at.clone(),
            ticks: inner.ticks,
            errors: inner.errors,
            next_tick_in_secs,
            equity: inner.equity,
            day_pl_pct: inner.day_pl_pct,
            armed: !inner.config.dry_run && paper,
            paper,
            config: inner.config.clone(),
            decisions: inner.decisions.iter().rev().cloned().collect(),
        }
    }

    fn push(&self, decision: Decision) {
        let mut inner = self.lock();
        inner.decisions.push(decision);
        let overflow = inner.decisions.len().saturating_sub(KEEP_DECISIONS);
        if overflow > 0 {
            inner.decisions.drain(0..overflow);
        }
    }

    /// Stop the loop and remember why. Idempotent.
    pub fn halt(&self, reason: impl Into<String>) {
        let mut inner = self.lock();
        if inner.running {
            inner.running = false;
            inner.halted = Some(reason.into());
            inner.next_tick = None;
        }
        if let Some(task) = inner.task.take() {
            task.abort();
        }
    }

    fn cooled_down(&self, symbol: &str) -> bool {
        let inner = self.lock();
        match inner.last_order.get(symbol) {
            Some(at) => at.elapsed() >= COOLDOWN,
            None => true,
        }
    }

    fn mark_order(&self, symbol: &str) {
        self.lock().last_order.insert(symbol.to_string(), Instant::now());
    }
}

// ---------------------------------------------------------------------------
// One tick
// ---------------------------------------------------------------------------

/// What the gather step learned, so the signal step stays pure.
struct Snapshot {
    equity: f64,
    day_pl_pct: f64,
    open: bool,
    held: HashMap<String, f64>,
}

async fn gather(
    state: &Arc<AppState>,
    symbols: &[String],
) -> Result<Snapshot, AppError> {
    let session = state.session()?;

    let account = session
        .client
        .issue::<account::Get>(&())
        .await
        .map_err(|err| AppError::Upstream(format!("account: {err}")))?;
    let account = serde_json::to_value(account).unwrap_or(Value::Null);
    let equity = account["equity"]
        .as_str()
        .and_then(|value| value.parse::<f64>().ok())
        .or_else(|| account["equity"].as_f64())
        .unwrap_or(0.0);
    let last_equity = account["last_equity"]
        .as_str()
        .and_then(|value| value.parse::<f64>().ok())
        .or_else(|| account["last_equity"].as_f64())
        .unwrap_or(equity);
    let day_pl_pct = if last_equity > 0.0 {
        (equity / last_equity - 1.0) * 100.0
    } else {
        0.0
    };

    let held = match session.client.issue::<positions::List>(&()).await {
        Ok(list) => {
            let value = serde_json::to_value(list).unwrap_or(Value::Null);
            let mut map = HashMap::new();
            if let Some(rows) = value.as_array() {
                for row in rows {
                    let symbol = row["symbol"].as_str().unwrap_or_default().to_string();
                    let qty = row["qty"]
                        .as_str()
                        .and_then(|qty| qty.parse::<f64>().ok())
                        .or_else(|| row["qty"].as_f64())
                        .unwrap_or(0.0);
                    if !symbol.is_empty() && qty != 0.0 {
                        map.insert(symbol, qty);
                    }
                }
            }
            map
        }
        // A position list failure must not silently look like "flat": that is
        // exactly how a loop doubles a position.
        Err(err) => return Err(AppError::Upstream(format!("positions: {err}"))),
    };

    // Equities respect the market clock; crypto trades around the clock.
    let open = if symbols.iter().any(|symbol| !is_crypto(symbol)) {
        match session.client.issue::<clock::Get>(&()).await {
            Ok(value) => serde_json::to_value(value)
                .ok()
                .and_then(|json| json["is_open"].as_bool())
                .unwrap_or(false),
            Err(_) => false,
        }
    } else {
        true
    };

    Ok(Snapshot {
        equity,
        day_pl_pct,
        open,
        held,
    })
}

/// The notional to send for one entry.
///
/// Flat mode returns the configured notional. ATR mode risks `risk_pct` of equity
/// against a stop `atr_mult` ATRs away, which is the sizing rule every serious
/// engine uses: the dollar loss at the stop is fixed, so a volatile name gets a
/// smaller position rather than a bigger loss.
pub fn entry_notional(config: &LoopConfig, equity: f64, atr: Option<f64>, price: f64) -> f64 {
    if !config.atr_sizing {
        return config.notional;
    }
    let (Some(atr), equity, price) = (atr, equity, price) else {
        return config.notional;
    };
    if atr <= 0.0 || price <= 0.0 || equity <= 0.0 {
        return config.notional;
    }
    let risk_dollars = equity * (config.risk_pct / 100.0);
    let stop_distance = atr * config.atr_mult;
    let qty = risk_dollars / stop_distance;
    let notional = qty * price;
    // Never send more than half the account on one signal, and never a dust order.
    notional.clamp(10.0, equity * 0.5)
}

/// The signal for one symbol, from the same regimes the backtest uses.
fn evaluate(
    bars: &[crate::commands::Bar],
    config: &LoopConfig,
    held: f64,
) -> (String, String, Option<f64>) {
    let params = StrategyParams {
        fast: config.fast,
        slow: config.slow,
        ..Default::default()
    };
    let strategy = Strategy::parse(&config.strategy);
    let regimes = Regimes::new(bars, strategy, params);
    let price = bars.last().map(|bar| bar.close).unwrap_or(0.0);

    if regimes.is_warming_up() {
        return ("skip".to_string(), "Not enough bars".to_string(), None);
    }
    let Some(want_long) = regimes.current() else {
        return ("skip".to_string(), "Warming up".to_string(), None);
    };

    let name = strategy.label();
    if want_long && held <= 0.0 {
        ("buy".to_string(), format!("{name} long"), Some(price))
    } else if !want_long && held > 0.0 {
        ("sell".to_string(), format!("{name} flat"), Some(price))
    } else if held > 0.0 {
        ("hold".to_string(), "Holding".to_string(), Some(price))
    } else {
        ("hold".to_string(), "No signal".to_string(), Some(price))
    }
}

fn journal(state: &AppState, decision: &Decision, dry_run: bool) {
    let Some(storage) = state.storage() else {
        return;
    };
    if let Err(err) = storage.record_loop_decision(decision, dry_run) {
        tracing::warn!(%err, "loop decision not stored");
    }
}


// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

/// What the gate decided for one candidate action.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Send the order now.
    Send,
    /// Write the intent without sending (dry run).
    Propose,
    /// Do nothing, with the reason the journal will show.
    Skip(&'static str),
}

/// What the signal asked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Intent {
    Buy,
    Sell,
    None,
}

/// Everything the gate needs, gathered before it runs.
pub struct GateInput {
    pub intent: Intent,
    pub crypto: bool,
    pub market_open: bool,
    pub held: f64,
    pub open_positions: usize,
    pub cooled_down: bool,
    pub equity: f64,
    pub paper: bool,
    /// The size about to be sent, after any ATR sizing.
    pub notional: f64,
}

/// Decide whether a candidate buy/sell may proceed.
///
/// Pure on purpose: this is the money-critical branch, so every rule is
/// unit-tested without a session or a clock. Order matters — a cooldown check
/// after the max-positions check would report the wrong reason when both fail.
pub fn gate(input: &GateInput, config: &LoopConfig) -> Verdict {
    if !input.market_open && !input.crypto {
        return Verdict::Skip("Market closed");
    }

    match input.intent {
        Intent::Buy => {
            if input.open_positions >= config.max_positions {
                return Verdict::Skip("Max positions");
            }
            if !input.cooled_down {
                return Verdict::Skip("Cooldown");
            }
            if input.notional > input.equity.max(1.0) {
                return Verdict::Skip("Notional over equity");
            }
            if input.notional < 10.0 {
                return Verdict::Skip("Size below minimum");
            }
            if config.dry_run {
                return Verdict::Propose;
            }
            if !input.paper {
                return Verdict::Skip("Live account: signal only");
            }
            Verdict::Send
        }
        Intent::Sell => {
            if input.held <= 0.0 {
                return Verdict::Skip("Nothing held");
            }
            if !input.cooled_down {
                return Verdict::Skip("Cooldown");
            }
            if config.dry_run {
                return Verdict::Propose;
            }
            if !input.paper {
                return Verdict::Skip("Live account: signal only");
            }
            Verdict::Send
        }
        Intent::None => Verdict::Skip("No signal"),
    }
}

async fn place(
    state: &Arc<AppState>,
    symbol: &str,
    side: &str,
    notional: f64,
) -> Result<Option<String>, AppError> {
    let created = place_market_notional(state, symbol, side, notional).await?;
    Ok(created["id"].as_str().map(str::to_string))
}

/// Run one tick and journal every symbol. Returns the decision count.
async fn tick(state: &Arc<AppState>, engine: &LoopEngine) -> Result<(), AppError> {
    let (config, symbols) = {
        let inner = engine.lock();
        (inner.config.clone(), inner.config.symbols.clone())
    };

    let snapshot = gather(state, &symbols).await?;

    {
        let mut inner = engine.lock();
        inner.equity = Some(snapshot.equity);
        inner.day_pl_pct = Some(snapshot.day_pl_pct);
    }

    if snapshot.day_pl_pct <= -config.max_daily_loss_pct {
        let reason = format!(
            "Daily loss {:.2}% hit the {:.2}% limit",
            snapshot.day_pl_pct, config.max_daily_loss_pct
        );
        let decision = Decision {
            at: Utc::now().to_rfc3339(),
            symbol: "account".to_string(),
            action: "halt".to_string(),
            reason: reason.clone(),
            price: None,
            qty: None,
            notional: None,
            order_id: None,
        };
        journal(state, &decision, config.dry_run);
        engine.push(decision);
        engine.halt(reason);
        return Ok(());
    }

    let mut open_positions = snapshot.held.len();
    let session_paper = state.session().map(|session| session.paper).unwrap_or(false);

    for symbol in symbols {
        let held = snapshot.held.get(&symbol).copied().unwrap_or(0.0);
        let crypto = is_crypto(&symbol);

        // Bars come from the same 60 s cache the backtest pane uses.
        let bars = match state.cached_bars(&symbol, BAR_DAYS) {
            Some(bars) => bars,
            None => {
                let session = state.session()?;
                let bars = daily_bars(&session, &symbol, BAR_DAYS).await?;
                state.store_bars(&symbol, BAR_DAYS, &bars);
                bars
            }
        };

        let (action, reason, price) = evaluate(&bars, &config, held);

        // ATR sizing needs the volatility, and only buys need a size.
        let atr = if config.atr_sizing && action == "buy" {
            atr_series(&bars, IndicatorConfig::default().atr_period)
                .last()
                .copied()
                .flatten()
        } else {
            None
        };
        let notional = entry_notional(&config, snapshot.equity, atr, price.unwrap_or(0.0));
        let mut decision = Decision {
            at: Utc::now().to_rfc3339(),
            symbol: symbol.clone(),
            action: action.clone(),
            reason,
            price,
            qty: None,
            notional: None,
            order_id: None,
        };

        let intent = match action.as_str() {
            "buy" => Intent::Buy,
            "sell" => Intent::Sell,
            _ => Intent::None,
        };

        let verdict = gate(
            &GateInput {
                intent,
                crypto,
                market_open: snapshot.open,
                held,
                open_positions,
                cooled_down: engine.cooled_down(&symbol),
                equity: snapshot.equity,
                paper: session_paper,
                notional,
            },
            &config,
        );

        match verdict {
            Verdict::Skip(reason) => {
                decision.action = "skip".to_string();
                decision.reason = reason.to_string();
            }
            Verdict::Propose => {
                // The action column already says `propose`; repeating "dry run"
                // in the reason only steals width from the signal text.
                decision.action = "propose".to_string();
                if intent == Intent::Sell {
                    decision.qty = Some(held);
                } else {
                    decision.notional = Some(notional);
                }
            }
            Verdict::Send => {
                let result = if intent == Intent::Sell {
                    match close_symbol(state, &symbol).await {
                        Ok(_) => {
                            decision.qty = Some(held);
                            Ok(())
                        }
                        Err(err) => Err(err),
                    }
                } else {
                    match place(state, &symbol, "buy", notional).await {
                        Ok(order_id) => {
                            decision.notional = Some(notional);
                            decision.order_id = order_id;
                            Ok(())
                        }
                        Err(err) => Err(err),
                    }
                };

                match result {
                    Ok(()) => {
                        engine.mark_order(&symbol);
                        if intent == Intent::Sell {
                            open_positions = open_positions.saturating_sub(1);
                        } else {
                            open_positions += 1;
                        }
                    }
                    Err(err) => {
                        decision.action = "error".to_string();
                        decision.reason = err.to_string();
                    }
                }
            }
        }

        journal(state, &decision, config.dry_run);
        engine.push(decision);
    }

    Ok(())
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

fn symbols_for(state: &Arc<AppState>, config: &LoopConfig) -> Vec<String> {
    if !config.symbols.is_empty() {
        return config.symbols.clone();
    }
    state
        .storage()
        .and_then(|storage| storage.watchlist().ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn loop_status(state: State<'_, Arc<AppState>>) -> Ipc<LoopStatus> {
    let paper = state.session().map(|session| session.paper).unwrap_or(false);
    Ok(state.loop_engine().status(paper))
}

#[tauri::command]
pub async fn loop_start(
    state: State<'_, Arc<AppState>>,
    config: Option<LoopConfig>,
) -> Ipc<LoopStatus> {
    let engine = state.loop_engine();
    let inner_state: Arc<AppState> = state.inner().clone();
    let engine_for_task = engine.clone();

    let mut config = config.unwrap_or_default().validate()?;

    // The loop needs a universe. The watchlist is the natural one; an empty
    // watchlist is a user-facing sentence, not a silent no-op.
    let symbols = symbols_for(&inner_state, &config);
    if symbols.is_empty() {
        return Err("add symbols to the watchlist first".to_string());
    }
    config.symbols = symbols;

    let paper = state
        .session()
        .map(|session| session.paper)
        .unwrap_or(false);
    if !paper {
        // A live account is proposed to, never traded by a background loop.
        config.dry_run = true;
    }

    engine.halt("restarted");
    {
        let mut inner = engine.lock();
        inner.running = true;
        inner.halted = None;
        inner.started_at = Some(Utc::now().to_rfc3339());
        inner.ticks = 0;
        inner.errors = 0;
        inner.config = config.clone();
        inner.decisions.clear();
        inner.last_order.clear();
        inner.next_tick = Some(Instant::now() + Duration::from_secs(config.interval_secs));
    }

    let task = {
        let engine = engine_for_task;
        let inner_state = inner_state.clone();
        tauri::async_runtime::spawn(async move {
            let interval = Duration::from_secs(engine.lock().config.interval_secs);
            loop {
                tokio::time::sleep(interval).await;
                if !engine.lock().running {
                    break;
                }
                {
                    let mut inner = engine.lock();
                    inner.next_tick = Some(Instant::now() + interval);
                }
                match tick(&inner_state, &engine).await {
                    Ok(()) => {
                        let mut inner = engine.lock();
                        inner.ticks += 1;
                        inner.errors = 0;
                    }
                    Err(err) => {
                        let reason = err.to_string();
                        let decision = Decision {
                            at: Utc::now().to_rfc3339(),
                            symbol: "loop".to_string(),
                            action: "error".to_string(),
                            reason: reason.clone(),
                            price: None,
                            qty: None,
                            notional: None,
                            order_id: None,
                        };
                        engine.push(decision);
                        let mut inner = engine.lock();
                        inner.errors += 1;
                        inner.ticks += 1;
                        let errors = inner.errors;
                        drop(inner);
                        // A disconnected session is not a transient error: waiting
                        // three ticks to stop would hide that nothing can trade.
                        if reason.contains("not connected") {
                            engine.halt("Disconnected");
                        } else if errors >= MAX_TICK_ERRORS {
                            engine.halt(format!("Stopped after {errors} tick errors"));
                        }
                    }
                }
            }
        })
    };

    {
        let mut inner = engine.lock();
        inner.task = Some(task);
    }

    let paper = state
        .session()
        .map(|session| session.paper)
        .unwrap_or(false);
    Ok(state.loop_engine().status(paper))
}

#[tauri::command]
pub fn loop_stop(state: State<'_, Arc<AppState>>) -> Ipc<LoopStatus> {
    let engine = state.loop_engine();
    engine.halt("Stopped");
    let paper = state.session().map(|session| session.paper).unwrap_or(false);
    Ok(engine.status(paper))
}

#[tauri::command]
pub fn loop_log(state: State<'_, Arc<AppState>>, limit: Option<usize>) -> Ipc<Value> {
    let Some(storage) = state.storage() else {
        return Ok(Value::Array(Vec::new()));
    };
    let rows = storage
        .loop_decisions(limit.unwrap_or(40).clamp(1, 200))
        .map_err(|err| err.to_string())?;
    Ok(serde_json::to_value(rows).unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Bar;

    fn bars(closes: &[f64]) -> Vec<Bar> {
        closes
            .iter()
            .enumerate()
            .map(|(index, close)| Bar {
                time: 1_700_000_000 + index as i64 * 86_400,
                open: *close,
                high: *close + 0.5,
                low: *close - 0.5,
                close: *close,
                volume: 1_000.0,
            })
            .collect()
    }

    fn config() -> LoopConfig {
        LoopConfig {
            fast: 2,
            slow: 3,
            ..Default::default()
        }
    }

    #[test]
    fn a_rising_series_signals_a_buy_when_flat() {
        let series = bars(&[10.0, 10.0, 10.0, 11.0, 12.0, 13.0]);
        let (action, _, price) = evaluate(&series, &config(), 0.0);
        assert_eq!(action, "buy");
        assert_eq!(price, Some(13.0));
    }

    #[test]
    fn a_falling_series_signals_a_sell_when_holding() {
        let series = bars(&[13.0, 12.0, 12.0, 11.0, 10.0, 9.0]);
        let (action, _, _) = evaluate(&series, &config(), 10.0);
        assert_eq!(action, "sell");
    }

    #[test]
    fn the_same_signal_holds_an_existing_position() {
        let series = bars(&[10.0, 10.0, 10.0, 11.0, 12.0, 13.0]);
        let (action, _, _) = evaluate(&series, &config(), 10.0);
        assert_eq!(action, "hold");
    }

    #[test]
    fn a_flat_series_has_no_signal() {
        let series = bars(&[10.0; 8]);
        let (action, reason, _) = evaluate(&series, &config(), 0.0);
        assert_eq!(action, "hold");
        assert_eq!(reason, "No signal");
    }

    #[test]
    fn short_history_is_skipped_not_guessed() {
        let series = bars(&[10.0, 11.0]);
        let (action, reason, price) = evaluate(&series, &config(), 0.0);
        assert_eq!(action, "skip");
        assert_eq!(reason, "Not enough bars");
        assert_eq!(price, None);
    }

    #[test]
    fn config_validation_rejects_unsafe_windows_and_sizes() {
        let bad = LoopConfig {
            fast: 50,
            slow: 20,
            ..Default::default()
        };
        assert!(bad.validate().is_err());

        let too_fast = LoopConfig {
            interval_secs: 1,
            ..Default::default()
        };
        assert!(too_fast.validate().is_err());

        let tiny = LoopConfig {
            notional: 1.0,
            ..Default::default()
        };
        assert!(tiny.validate().is_err());

        assert!(LoopConfig::default().validate().is_ok());
    }


    fn gate_input(intent: Intent) -> GateInput {
        GateInput {
            intent,
            crypto: false,
            market_open: true,
            held: 0.0,
            open_positions: 0,
            cooled_down: true,
            equity: 100_000.0,
            paper: true,
            notional: 1_000.0,
        }
    }

    #[test]
    fn a_paper_buy_with_a_clean_gate_sends() {
        let config = LoopConfig {
            dry_run: false,
            ..config()
        };
        assert_eq!(gate(&gate_input(Intent::Buy), &config), Verdict::Send);
    }

    #[test]
    fn dry_run_proposes_instead_of_sending() {
        let config = config();
        assert_eq!(gate(&gate_input(Intent::Buy), &config), Verdict::Propose);
        let mut sell = gate_input(Intent::Sell);
        sell.held = 10.0;
        assert_eq!(gate(&sell, &config), Verdict::Propose);
    }

    #[test]
    fn a_live_account_is_never_sent() {
        let config = LoopConfig {
            dry_run: false,
            ..config()
        };
        let mut live = gate_input(Intent::Buy);
        live.paper = false;
        assert_eq!(
            gate(&live, &config),
            Verdict::Skip("Live account: signal only")
        );

        let mut sell = gate_input(Intent::Sell);
        sell.paper = false;
        sell.held = 10.0;
        assert_eq!(
            gate(&sell, &config),
            Verdict::Skip("Live account: signal only")
        );
    }

    #[test]
    fn the_first_failing_gate_names_the_reason() {
        let config = LoopConfig {
            dry_run: false,
            max_positions: 2,
            notional: 5_000.0,
            ..config()
        };

        let mut full = gate_input(Intent::Buy);
        full.open_positions = 2;
        full.cooled_down = false;
        // Max positions is checked before cooldown, so this must say why.
        assert_eq!(gate(&full, &config), Verdict::Skip("Max positions"));

        let mut cooling = gate_input(Intent::Buy);
        cooling.cooled_down = false;
        assert_eq!(gate(&cooling, &config), Verdict::Skip("Cooldown"));

        let mut poor = gate_input(Intent::Buy);
        poor.equity = 1_000.0;
        poor.notional = 5_000.0;
        assert_eq!(
            gate(&poor, &config),
            Verdict::Skip("Notional over equity")
        );
    }

    #[test]
    fn a_closed_market_only_blocks_equities() {
        let config = LoopConfig {
            dry_run: false,
            ..config()
        };
        let mut closed = gate_input(Intent::Buy);
        closed.market_open = false;
        assert_eq!(gate(&closed, &config), Verdict::Skip("Market closed"));

        closed.crypto = true;
        assert_eq!(gate(&closed, &config), Verdict::Send);
    }

    #[test]
    fn selling_nothing_is_skipped_before_any_cost_check() {
        let mut flat = gate_input(Intent::Sell);
        flat.held = 0.0;
        assert_eq!(gate(&flat, &config()), Verdict::Skip("Nothing held"));
    }

    #[test]
    fn no_signal_needs_no_gate() {
        assert_eq!(
            gate(&gate_input(Intent::None), &config()),
            Verdict::Skip("No signal")
        );
    }


    #[test]
    fn flat_sizing_sends_the_configured_notional() {
        let config = LoopConfig {
            notional: 2_500.0,
            ..LoopConfig::default()
        };
        assert_eq!(entry_notional(&config, 100_000.0, Some(3.0), 50.0), 2_500.0);
    }

    #[test]
    fn atr_sizing_keeps_the_dollar_risk_fixed() {
        let config = LoopConfig {
            atr_sizing: true,
            atr_mult: 2.0,
            risk_pct: 1.0,
            ..LoopConfig::default()
        };
        // 1 % of 100k = 1k risk, a stop 4 wide, so 250 units at 100 = 25k.
        assert_eq!(entry_notional(&config, 100_000.0, Some(2.0), 100.0), 25_000.0);
        // The same risk on a more volatile name buys less.
        assert!(entry_notional(&config, 100_000.0, Some(8.0), 100.0) < 25_000.0);
    }

    #[test]
    fn atr_sizing_never_sends_more_than_half_the_account() {
        let config = LoopConfig {
            atr_sizing: true,
            atr_mult: 0.5,
            risk_pct: 10.0,
            ..LoopConfig::default()
        };
        assert_eq!(entry_notional(&config, 10_000.0, Some(0.01), 100.0), 5_000.0);
    }

    #[test]
    fn atr_sizing_falls_back_when_volatility_is_missing() {
        let config = LoopConfig {
            atr_sizing: true,
            notional: 1_500.0,
            ..LoopConfig::default()
        };
        assert_eq!(entry_notional(&config, 100_000.0, None, 100.0), 1_500.0);
        assert_eq!(entry_notional(&config, 100_000.0, Some(0.0), 100.0), 1_500.0);
    }

    #[test]
    fn a_dust_size_is_floored_so_the_order_is_legal() {
        let config = LoopConfig {
            atr_sizing: true,
            atr_mult: 10.0,
            risk_pct: 0.1,
            ..LoopConfig::default()
        };
        let size = entry_notional(&config, 1_000.0, Some(50.0), 10.0);
        assert!(size >= 10.0, "size was {size}");
    }

    #[test]
    fn halting_records_the_reason_and_stops_the_loop() {
        let engine = LoopEngine::default();
        {
            let mut inner = engine.lock();
            inner.running = true;
        }
        engine.halt("Daily loss 3.20% hit the 3.00% limit");
        let status = engine.status(true);
        assert!(!status.running);
        assert!(status
            .halted
            .unwrap_or_default()
            .contains("Daily loss"));
    }

    #[test]
    fn a_live_session_is_never_armed() {
        let engine = LoopEngine::default();
        {
            let mut inner = engine.lock();
            inner.config.dry_run = false;
        }
        // Paper account with dry_run off: armed. Live account: still not armed.
        assert!(engine.status(true).armed);
        assert!(!engine.status(false).armed);
    }

    #[test]
    fn decisions_are_kept_newest_first_and_capped() {
        let engine = LoopEngine::default();
        for index in 0..(KEEP_DECISIONS + 5) {
            engine.push(Decision {
                at: format!("t{index}"),
                symbol: "AAPL".to_string(),
                action: "hold".to_string(),
                reason: "No signal".to_string(),
                price: None,
                qty: None,
                notional: None,
                order_id: None,
            });
        }
        let status = engine.status(true);
        assert_eq!(status.decisions.len(), KEEP_DECISIONS);
        assert!(status.decisions[0].at.starts_with(&format!("t{}", KEEP_DECISIONS + 4)));
    }
}
