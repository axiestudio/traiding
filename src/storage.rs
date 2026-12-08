//! Local-only persistence.
//!
//! SQLite is the right fit here: one embedded file, real transactions, indexed
//! time-series queries, and no server. The database lives in Tauri's
//! app-local data directory, never in the repo and never next to credentials.
//!
//! Writes are intentionally best-effort at call sites: a locked or full disk
//! must not stop the terminal from showing live market data.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::commands::{Bar, Quote};
use crate::error::AppError;

const SCHEMA_VERSION: i64 = 5;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS bars (
    symbol    TEXT NOT NULL,
    timeframe TEXT NOT NULL,
    ts        INTEGER NOT NULL,
    open      REAL NOT NULL,
    high      REAL NOT NULL,
    low       REAL NOT NULL,
    close     REAL NOT NULL,
    volume    REAL NOT NULL,
    PRIMARY KEY (symbol, timeframe, ts)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS account_snapshots (
    id              INTEGER PRIMARY KEY,
    captured_at     TEXT NOT NULL,
    equity          REAL,
    buying_power    REAL,
    cash            REAL,
    portfolio_value REAL,
    raw_json        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS account_snapshots_time
    ON account_snapshots (captured_at);

CREATE TABLE IF NOT EXISTS position_snapshots (
    id          INTEGER PRIMARY KEY,
    captured_at TEXT NOT NULL,
    symbol      TEXT NOT NULL,
    qty         REAL,
    avg_entry   REAL,
    market_value REAL,
    unrealized_pl REAL,
    raw_json    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS position_snapshots_time
    ON position_snapshots (captured_at);
CREATE INDEX IF NOT EXISTS position_snapshots_symbol
    ON position_snapshots (symbol, captured_at);

CREATE TABLE IF NOT EXISTS orders (
    id          TEXT PRIMARY KEY,
    symbol      TEXT NOT NULL,
    status      TEXT NOT NULL,
    side        TEXT,
    order_type  TEXT,
    qty         REAL,
    filled_qty  REAL,
    updated_at  TEXT NOT NULL,
    raw_json    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS orders_symbol
    ON orders (symbol, updated_at);

CREATE TABLE IF NOT EXISTS quotes (
    symbol     TEXT PRIMARY KEY,
    time       TEXT NOT NULL,
    bid        REAL,
    ask        REAL,
    mid        REAL,
    updated_at TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS backtests (
    id          INTEGER PRIMARY KEY,
    created_at  TEXT NOT NULL,
    symbol      TEXT NOT NULL,
    strategy    TEXT NOT NULL,
    params_json TEXT NOT NULL,
    result_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS backtests_symbol_time
    ON backtests (symbol, created_at);

CREATE TABLE IF NOT EXISTS watchlist (
    symbol   TEXT PRIMARY KEY,
    added_at TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS loop_decisions (
    id       INTEGER PRIMARY KEY,
    at       TEXT NOT NULL,
    symbol   TEXT NOT NULL,
    action   TEXT NOT NULL,
    reason   TEXT NOT NULL,
    price    REAL,
    qty      REAL,
    notional REAL,
    order_id TEXT,
    dry_run  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS loop_decisions_time ON loop_decisions (at);

CREATE TABLE IF NOT EXISTS alerts (
    id              INTEGER PRIMARY KEY,
    symbol          TEXT NOT NULL,
    direction       TEXT NOT NULL,
    price           REAL NOT NULL,
    created_at      TEXT NOT NULL,
    triggered_at    TEXT,
    triggered_price REAL
);

CREATE INDEX IF NOT EXISTS alerts_pending ON alerts (triggered_at, symbol);
"#;

/// Persisted shell preferences. Credentials and session data are never here.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UiState {
    pub symbol: String,
    pub range: String,
    pub blotter_tab: String,
    /// Pane sizes in CSS pixels. Saved so a dragged layout survives a launch.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rail_width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blotter_height: Option<f64>,
    /// Which chart surface the pane shows: `lwc` (bundled) or `tv` (widget).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chart_engine: Option<String>,
    /// Which right-rail pane was open, so a relaunch does not jump to Trade.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rail_tab: Option<String>,
    /// Which TradingView widget the research surface shows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tv_widget: Option<String>,
    /// `auto`, `component` or `frame`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tv_format: Option<String>,
    /// Widget option overrides, kept flat so a new knob needs no migration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tv_options: Option<HashMap<String, String>>,
}

impl Default for UiState {
    fn default() -> Self {
        Self {
            symbol: "AAPL".to_string(),
            range: "6M".to_string(),
            blotter_tab: "positions".to_string(),
            rail_width: None,
            blotter_height: None,
            chart_engine: None,
            rail_tab: None,
            tv_widget: None,
            tv_format: None,
            tv_options: None,
        }
    }
}

impl UiState {
    /// Values come back from disk, so treat them as untrusted input.
    pub fn sanitized(mut self) -> Self {
        let symbol = self.symbol.trim().to_ascii_uppercase();
        let valid_equity = (1..=10).contains(&symbol.len())
            && symbol
                .chars()
                .next()
                .is_some_and(|first| first.is_ascii_alphabetic())
            && symbol
                .chars()
                .all(|character| character.is_ascii_alphanumeric() || character == '.');
        // Crypto pairs use a slash (`PAXG/USD`) and never the equity rules.
        let valid_crypto = (3..=21).contains(&symbol.len())
            && symbol.split_once('/').is_some_and(|(base, quote)| {
                !base.is_empty()
                    && !quote.is_empty()
                    && !quote.contains('/')
                    && base.chars().all(|character| character.is_ascii_alphanumeric())
                    && quote
                        .chars()
                        .all(|character| character.is_ascii_alphanumeric())
            });
        self.symbol = if valid_equity || valid_crypto {
            symbol
        } else {
            "AAPL".to_string()
        };

        if !matches!(self.range.as_str(), "1D" | "1M" | "6M" | "1Y" | "5Y") {
            self.range = "6M".to_string();
        }

        if !matches!(self.blotter_tab.as_str(), "positions" | "orders") {
            self.blotter_tab = "positions".to_string();
        }

        self.chart_engine = Some(match self.chart_engine.as_deref() {
            Some("tv") => "tv".to_string(),
            _ => "lwc".to_string(),
        });

        if let Some(tab) = self.rail_tab.as_deref()
            && !matches!(tab, "trade" | "backtest" | "loop" | "agent")
        {
            self.rail_tab = None;
        }

        // The widget id is an opaque slug; only the shape is checked here, since
        // the catalogue that knows the real ids lives in the UI.
        self.tv_widget = self.tv_widget.filter(|id| {
            !id.is_empty()
                && id.len() <= 48
                && id
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric() || character == '-')
        });

        self.tv_format = match self.tv_format.as_deref() {
            Some("component") => Some("component".to_string()),
            Some("frame") => Some("frame".to_string()),
            _ => None,
        };

        self.tv_options = self.tv_options.map(|options| {
            options
                .into_iter()
                .filter(|(key, value)| {
                    !key.is_empty()
                        && key.len() <= 60
                        && value.len() <= 200
                        && key.chars().all(|character| {
                            character.is_ascii_alphanumeric()
                                || character == '-'
                                || character == '_'
                        })
                        && !value.chars().any(char::is_control)
                })
                .take(24)
                .collect()
        });

        self.rail_width = self
            .rail_width
            .filter(|value| value.is_finite())
            .map(|value| value.clamp(280.0, 560.0));
        self.blotter_height = self
            .blotter_height
            .filter(|value| value.is_finite())
            .map(|value| value.clamp(140.0, 520.0));

        self
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    pub id: i64,
    pub symbol: String,
    /// `above` or `below`: the side the price must reach to fire.
    pub direction: String,
    pub price: f64,
    pub created_at: String,
    /// Set once the alert has fired; `None` while it is still watching.
    pub triggered_at: Option<String>,
    pub triggered_price: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStats {
    pub path: String,
    pub bytes: u64,
    pub bars: i64,
    pub accounts: i64,
    pub positions: i64,
    pub orders: i64,
    pub quotes: i64,
    pub backtests: i64,
}

pub struct Storage {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl Storage {
    /// Open or create the database and apply the schema.
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, AppError> {
        let path = path.into();
        if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
            fs::create_dir_all(parent).map_err(io_error)?;
        }
        let conn = Connection::open(&path).map_err(db_error)?;
        Self::from_connection(conn, path)
    }

    #[cfg(test)]
    fn open_in_memory() -> Result<Self, AppError> {
        let conn = Connection::open_in_memory().map_err(db_error)?;
        Self::from_connection(conn, PathBuf::from(":memory:"))
    }

    fn from_connection(conn: Connection, path: PathBuf) -> Result<Self, AppError> {
        conn.busy_timeout(Duration::from_secs(5))
            .map_err(db_error)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        )
        .map_err(db_error)?;

        let storage = Self {
            conn: Mutex::new(conn),
            path,
        };
        storage.migrate()?;
        Ok(storage)
    }

    fn migrate(&self) -> Result<(), AppError> {
        let conn = self.conn();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .map_err(db_error)?;
        if version < SCHEMA_VERSION {
            conn.execute_batch(SCHEMA).map_err(db_error)?;
            conn.pragma_update(None, "user_version", SCHEMA_VERSION)
                .map_err(db_error)?;
        }
        Ok(())
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn ui_state(&self) -> Result<UiState, AppError> {
        let conn = self.conn();
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'ui_state'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(db_error)?;

        Ok(raw
            .and_then(|json| serde_json::from_str::<UiState>(&json).ok())
            .unwrap_or_default()
            .sanitized())
    }

    pub fn save_ui_state(&self, state: &UiState) -> Result<(), AppError> {
        let clean = state.clone().sanitized();
        let json = serde_json::to_string(&clean).map_err(json_error)?;
        let conn = self.conn();
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('ui_state', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )
        .map_err(db_error)?;
        Ok(())
    }

    /// Upsert one request's candles; re-fetching a range is idempotent.
    pub fn save_bars(&self, symbol: &str, timeframe: &str, bars: &[Bar]) -> Result<usize, AppError> {
        let mut conn = self.conn();
        let tx = conn.transaction().map_err(db_error)?;
        {
            let mut statement = tx
                .prepare_cached(
                    "INSERT INTO bars
                        (symbol, timeframe, ts, open, high, low, close, volume)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT(symbol, timeframe, ts) DO UPDATE SET
                        open = excluded.open, high = excluded.high,
                        low = excluded.low, close = excluded.close,
                        volume = excluded.volume",
                )
                .map_err(db_error)?;
            for bar in bars {
                statement
                    .execute(params![
                        symbol,
                        timeframe,
                        bar.time,
                        bar.open,
                        bar.high,
                        bar.low,
                        bar.close,
                        bar.volume
                    ])
                    .map_err(db_error)?;
            }
        }
        tx.commit().map_err(db_error)?;
        Ok(bars.len())
    }

    /// Keep one point-in-time account row and one row per open position.
    pub fn record_overview(
        &self,
        account: Option<&Value>,
        positions: Option<&Value>,
        orders: Option<&Value>,
    ) -> Result<(), AppError> {
        let mut conn = self.conn();
        let captured_at = Utc::now().to_rfc3339();
        let tx = conn.transaction().map_err(db_error)?;

        if let Some(account) = account {
            tx.execute(
                "INSERT INTO account_snapshots
                    (captured_at, equity, buying_power, cash, portfolio_value, raw_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    captured_at,
                    number(account, "equity"),
                    number(account, "buying_power"),
                    number(account, "cash"),
                    number(account, "portfolio_value"),
                    account.to_string()
                ],
            )
            .map_err(db_error)?;
        }

        if let Some(Value::Array(rows)) = positions {
            for row in rows {
                let symbol = text(row, "symbol").unwrap_or_default();
                if symbol.is_empty() {
                    continue;
                }
                tx.execute(
                    "INSERT INTO position_snapshots
                        (captured_at, symbol, qty, avg_entry, market_value, unrealized_pl, raw_json)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        captured_at,
                        symbol,
                        number(row, "qty").or_else(|| number(row, "quantity")),
                        number(row, "avg_entry_price")
                            .or_else(|| number(row, "average_entry_price")),
                        number(row, "market_value"),
                        number(row, "unrealized_pl")
                            .or_else(|| number(row, "unrealized_gain_total")),
                        row.to_string()
                    ],
                )
                .map_err(db_error)?;
            }
        }

        if let Some(Value::Array(rows)) = orders {
            for row in rows {
                upsert_order(&tx, row, &captured_at).map_err(db_error)?;
            }
        }

        tx.commit().map_err(db_error)?;
        Ok(())
    }

    pub fn save_order(&self, order: &Value) -> Result<(), AppError> {
        let conn = self.conn();
        upsert_order(&conn, order, &Utc::now().to_rfc3339()).map_err(db_error)
    }

    pub fn save_quote(&self, quote: &Quote) -> Result<(), AppError> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO quotes (symbol, time, bid, ask, mid, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(symbol) DO UPDATE SET
                time = excluded.time, bid = excluded.bid, ask = excluded.ask,
                mid = excluded.mid, updated_at = excluded.updated_at",
            params![
                quote.symbol,
                quote.time,
                quote.bid,
                quote.ask,
                quote.mid,
                Utc::now().to_rfc3339()
            ],
        )
        .map_err(db_error)?;
        Ok(())
    }

    /// Save one completed backtest. The JSON is kept whole so a future UI can
    /// reopen a run without migrating a dozen result columns.
    pub fn record_backtest(
        &self,
        symbol: &str,
        strategy: &str,
        params_json: &str,
        result_json: &str,
    ) -> Result<(), AppError> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO backtests (created_at, symbol, strategy, params_json, result_json)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                Utc::now().to_rfc3339(),
                symbol,
                strategy,
                params_json,
                result_json
            ],
        )
        .map_err(db_error)?;
        Ok(())
    }

    /// The pane's history list: one light row per run, newest first.
    pub fn list_backtests(
        &self,
        limit: usize,
    ) -> Result<Vec<crate::backtest::BacktestSummary>, AppError> {
        let conn = self.conn();
        let mut statement = conn
            .prepare(
                "SELECT id, created_at, symbol, strategy, result_json
                 FROM backtests ORDER BY id DESC LIMIT ?1",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map(params![limit as i64], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                ))
            })
            .map_err(db_error)?;

        let mut out = Vec::new();
        for row in rows {
            let (id, created_at, symbol, strategy, json) = row.map_err(db_error)?;
            // A row written by an older schema still lists; it just shows the
            // fields it has, and opening it reports the mismatch honestly.
            let parsed: Value = serde_json::from_str(&json).unwrap_or(Value::Null);
            let metrics = &parsed["metrics"];
            out.push(crate::backtest::BacktestSummary {
                id,
                created_at,
                symbol,
                strategy,
                mode: parsed["mode"].as_str().unwrap_or("auto").to_string(),
                days: parsed["days"].as_i64().unwrap_or(0),
                total_return_pct: metrics["totalReturnPct"].as_f64().unwrap_or(0.0),
                max_drawdown_pct: metrics["maxDrawdownPct"].as_f64().unwrap_or(0.0),
                trades: metrics["trades"].as_u64().unwrap_or(0) as usize,
            });
        }
        Ok(out)
    }

    /// The stored result JSON for one run.
    pub fn backtest_result(&self, id: i64) -> Result<Option<String>, AppError> {
        let conn = self.conn();
        conn.query_row(
            "SELECT result_json FROM backtests WHERE id = ?1",
            params![id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(db_error)
    }

    /// One loop decision, traded or not. The journal is the loop's memory of
    /// why it did (or did not) do something, so it is written for every symbol
    /// on every tick.
    pub fn record_loop_decision(
        &self,
        decision: &crate::loop_engine::Decision,
        dry_run: bool,
    ) -> Result<(), AppError> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO loop_decisions
                (at, symbol, action, reason, price, qty, notional, order_id, dry_run)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                decision.at,
                decision.symbol,
                decision.action,
                decision.reason,
                decision.price,
                decision.qty,
                decision.notional,
                decision.order_id,
                i64::from(dry_run)
            ],
        )
        .map_err(db_error)?;
        Ok(())
    }

    /// Newest loop decisions, camelCase for the wire.
    pub fn loop_decisions(&self, limit: usize) -> Result<Vec<Value>, AppError> {
        let conn = self.conn();
        let mut statement = conn
            .prepare(
                "SELECT at, symbol, action, reason, price, qty, notional, order_id, dry_run
                 FROM loop_decisions ORDER BY id DESC LIMIT ?1",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map(params![limit as i64], |row| {
                Ok(serde_json::json!({
                    "at": row.get::<_, String>(0)?,
                    "symbol": row.get::<_, String>(1)?,
                    "action": row.get::<_, String>(2)?,
                    "reason": row.get::<_, String>(3)?,
                    "price": row.get::<_, Option<f64>>(4)?,
                    "qty": row.get::<_, Option<f64>>(5)?,
                    "notional": row.get::<_, Option<f64>>(6)?,
                    "orderId": row.get::<_, Option<String>>(7)?,
                    "dryRun": row.get::<_, i64>(8)? != 0,
                }))
            })
            .map_err(db_error)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)
    }

    /// Pinned symbols, oldest first so the list does not jump on add.
    pub fn watchlist(&self) -> Result<Vec<String>, AppError> {
        let conn = self.conn();
        let mut statement = conn
            .prepare("SELECT symbol FROM watchlist ORDER BY added_at, symbol")
            .map_err(db_error)?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(db_error)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)
    }

    /// Add one symbol. Idempotent: a second add keeps the original position.
    pub fn add_watch(&self, symbol: &str) -> Result<(), AppError> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO watchlist (symbol, added_at) VALUES (?1, ?2)
             ON CONFLICT(symbol) DO NOTHING",
            params![symbol, Utc::now().to_rfc3339()],
        )
        .map_err(db_error)?;
        Ok(())
    }

    pub fn remove_watch(&self, symbol: &str) -> Result<(), AppError> {
        let conn = self.conn();
        conn.execute("DELETE FROM watchlist WHERE symbol = ?1", params![symbol])
            .map_err(db_error)?;
        Ok(())
    }

    /// Replace the watch order. `added_at` is the sort key, so a reorder rewrites
    /// it to strictly increasing stamps in the requested order.
    pub fn set_watch_order(&self, symbols: &[String]) -> Result<(), AppError> {
        let conn = self.conn();
        let now = Utc::now();
        for (index, symbol) in symbols.iter().enumerate() {
            let stamp = (now + chrono::Duration::milliseconds(index as i64)).to_rfc3339();
            conn.execute(
                "UPDATE watchlist SET added_at = ?2 WHERE symbol = ?1",
                params![symbol, stamp],
            )
            .map_err(db_error)?;
        }
        Ok(())
    }

    // ---- price alerts ----------------------------------------------------

    /// Every alert, pending first then newest, so the pane lists what still watches.
    pub fn alerts(&self) -> Result<Vec<Alert>, AppError> {
        let conn = self.conn();
        let mut statement = conn
            .prepare(
                "SELECT id, symbol, direction, price, created_at, triggered_at, triggered_price
                 FROM alerts
                 ORDER BY (triggered_at IS NOT NULL), created_at DESC",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map([], alert_from_row)
            .map_err(db_error)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)
    }

    /// Pending alerts only, for the check pass.
    pub fn pending_alerts(&self) -> Result<Vec<Alert>, AppError> {
        let conn = self.conn();
        let mut statement = conn
            .prepare(
                "SELECT id, symbol, direction, price, created_at, triggered_at, triggered_price
                 FROM alerts WHERE triggered_at IS NULL ORDER BY created_at",
            )
            .map_err(db_error)?;
        let rows = statement
            .query_map([], alert_from_row)
            .map_err(db_error)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(db_error)
    }

    pub fn add_alert(&self, symbol: &str, direction: &str, price: f64) -> Result<Alert, AppError> {
        let conn = self.conn();
        let created_at = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO alerts (symbol, direction, price, created_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![symbol, direction, price, created_at],
        )
        .map_err(db_error)?;
        Ok(Alert {
            id: conn.last_insert_rowid(),
            symbol: symbol.to_string(),
            direction: direction.to_string(),
            price,
            created_at,
            triggered_at: None,
            triggered_price: None,
        })
    }

    pub fn remove_alert(&self, id: i64) -> Result<(), AppError> {
        let conn = self.conn();
        conn.execute("DELETE FROM alerts WHERE id = ?1", params![id])
            .map_err(db_error)?;
        Ok(())
    }

    /// Mark one alert fired at a price. Only fires once, even if called twice.
    pub fn trigger_alert(&self, id: i64, price: f64) -> Result<(), AppError> {
        let conn = self.conn();
        conn.execute(
            "UPDATE alerts SET triggered_at = ?2, triggered_price = ?3
             WHERE id = ?1 AND triggered_at IS NULL",
            params![id, Utc::now().to_rfc3339(), price],
        )
        .map_err(db_error)?;
        Ok(())
    }

    pub fn stats(&self) -> Result<StorageStats, AppError> {
        let conn = self.conn();
        let count = |table: &str| -> Result<i64, AppError> {
            conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                row.get(0)
            })
            .map_err(db_error)
        };

        let bytes = file_bytes(&self.path)
            + file_bytes(&sibling(&self.path, "-wal"))
            + file_bytes(&sibling(&self.path, "-shm"));

        Ok(StorageStats {
            path: self.path.display().to_string(),
            bytes,
            bars: count("bars")?,
            accounts: count("account_snapshots")?,
            positions: count("position_snapshots")?,
            orders: count("orders")?,
            quotes: count("quotes")?,
            backtests: count("backtests")?,
        })
    }
}

fn alert_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Alert> {
    Ok(Alert {
        id: row.get(0)?,
        symbol: row.get(1)?,
        direction: row.get(2)?,
        price: row.get(3)?,
        created_at: row.get(4)?,
        triggered_at: row.get(5)?,
        triggered_price: row.get(6)?,
    })
}

fn upsert_order(conn: &Connection, order: &Value, captured_at: &str) -> rusqlite::Result<()> {
    let id = text(order, "id").unwrap_or_default();
    let symbol = text(order, "symbol").unwrap_or_default();
    if id.is_empty() || symbol.is_empty() {
        return Ok(());
    }

    conn.execute(
        "INSERT INTO orders
            (id, symbol, status, side, order_type, qty, filled_qty, updated_at, raw_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
            symbol = excluded.symbol, status = excluded.status, side = excluded.side,
            order_type = excluded.order_type, qty = excluded.qty,
            filled_qty = excluded.filled_qty, updated_at = excluded.updated_at,
            raw_json = excluded.raw_json",
        params![
            id,
            symbol,
            text(order, "status").unwrap_or_else(|| "unknown".to_string()),
            text(order, "side"),
            text(order, "order_type").or_else(|| text(order, "type")),
            number(order, "qty"),
            number(order, "filled_qty"),
            text(order, "updated_at").unwrap_or_else(|| captured_at.to_string()),
            order.to_string()
        ],
    )?;
    Ok(())
}

fn text(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn number(value: &Value, key: &str) -> Option<f64> {
    value.get(key).and_then(|field| {
        field
            .as_f64()
            .or_else(|| field.as_str().and_then(|raw| raw.parse().ok()))
    })
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    PathBuf::from(format!("{}{suffix}", path.display()))
}

fn file_bytes(path: &Path) -> u64 {
    fs::metadata(path).map(|metadata| metadata.len()).unwrap_or(0)
}

fn db_error(error: rusqlite::Error) -> AppError {
    AppError::Internal(format!("local storage: {error}"))
}

fn io_error(error: std::io::Error) -> AppError {
    AppError::Internal(format!("local storage: {error}"))
}

fn json_error(error: serde_json::Error) -> AppError {
    AppError::Internal(format!("local storage: {error}"))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn store() -> Storage {
        Storage::open_in_memory().expect("in-memory database")
    }

    #[test]
    fn ui_state_round_trips_and_sanitizes() {
        let storage = store();
        let saved = UiState {
            symbol: "msft".to_string(),
            range: "1Y".to_string(),
            blotter_tab: "orders".to_string(),
            ..UiState::default()
        };

        storage.save_ui_state(&saved).unwrap();
        let loaded = storage.ui_state().unwrap();

        assert_eq!(loaded.symbol, "MSFT");
        assert_eq!(loaded.range, "1Y");
        assert_eq!(loaded.blotter_tab, "orders");

        storage
            .save_ui_state(&UiState {
                symbol: "<bad>".to_string(),
                range: "10Y".to_string(),
                blotter_tab: "wat".to_string(),
                ..UiState::default()
            })
            .unwrap();
        let fallback = storage.ui_state().unwrap();
        assert_eq!(fallback.symbol, "AAPL");
        assert_eq!(fallback.range, "6M");
        assert_eq!(fallback.blotter_tab, "positions");
    }

    #[test]
    fn file_database_survives_reopen() {
        let path = std::env::temp_dir().join(format!("traiding-test-{}.db", std::process::id()));
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(sibling(&path, "-wal"));
        let _ = fs::remove_file(sibling(&path, "-shm"));

        let storage = Storage::open(&path).expect("file database");
        storage
            .save_ui_state(&UiState {
                symbol: "TSLA".to_string(),
                range: "1D".to_string(),
                blotter_tab: "orders".to_string(),
                ..UiState::default()
            })
            .unwrap();
        drop(storage);

        let reopened = Storage::open(&path).expect("reopen file database");
        assert_eq!(reopened.ui_state().unwrap().symbol, "TSLA");
        assert_eq!(reopened.stats().unwrap().path, path.display().to_string());

        drop(reopened);
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(sibling(&path, "-wal"));
        let _ = fs::remove_file(sibling(&path, "-shm"));
    }

    #[test]
    fn ui_state_keeps_crypto_pairs_and_clamps_pane_sizes() {
        let state = UiState {
            symbol: "paxg/usd".to_string(),
            rail_width: Some(9_999.0),
            blotter_height: Some(1.0),
            ..UiState::default()
        }
        .sanitized();

        assert_eq!(state.symbol, "PAXG/USD");
        assert_eq!(state.rail_width, Some(560.0));
        assert_eq!(state.blotter_height, Some(140.0));
    }

    #[test]
    fn ui_state_uses_camel_case_on_the_wire() {
        let value = serde_json::to_value(UiState::default()).unwrap();
        assert_eq!(value["blotterTab"], "positions");
        assert!(
            value.get("blotter_tab").is_none(),
            "ui_state fields are camelCase in IPC and on disk"
        );
    }

    #[test]
    fn ui_state_keeps_only_a_sane_tradingview_surface() {
        let mut options = HashMap::new();
        options.insert("theme".to_string(), "light".to_string());
        options.insert("style".to_string(), "1".to_string());
        options.insert("bad key".to_string(), "x".to_string());
        options.insert("symbol".to_string(), "NASDAQ:AAPL".to_string());
        options.insert("control".to_string(), "a\u{7}b".to_string());

        let state = UiState {
            tv_widget: Some("advanced-chart".to_string()),
            tv_format: Some("nonsense".to_string()),
            tv_options: Some(options),
            ..UiState::default()
        }
        .sanitized();

        assert_eq!(state.tv_widget.as_deref(), Some("advanced-chart"));
        assert_eq!(state.tv_format, None, "an unknown format falls back to auto");

        let kept = state.tv_options.expect("options survive");
        assert_eq!(kept.get("theme").map(String::as_str), Some("light"));
        assert_eq!(kept.get("symbol").map(String::as_str), Some("NASDAQ:AAPL"));
        assert!(!kept.contains_key("bad key"), "keys are attribute-shaped");
        assert!(!kept.contains_key("control"), "control characters never persist");
    }

    #[test]
    fn ui_state_rejects_a_widget_id_it_could_not_show() {
        let state = UiState {
            tv_widget: Some("../../etc/passwd".to_string()),
            ..UiState::default()
        }
        .sanitized();
        assert_eq!(state.tv_widget, None);
    }

    #[test]
    fn bars_are_upserted_not_duplicated() {
        let storage = store();
        let bar = Bar {
            time: 1_700_000_000,
            open: 10.0,
            high: 11.0,
            low: 9.5,
            close: 10.5,
            volume: 1000.0,
        };

        storage.save_bars("AAPL", "1Day", &[bar]).unwrap();
        let updated = Bar {
            time: 1_700_000_000,
            close: 12.0,
            ..bar
        };
        storage.save_bars("AAPL", "1Day", &[updated]).unwrap();

        assert_eq!(storage.stats().unwrap().bars, 1);
    }

    #[test]
    fn backtests_are_counted_in_storage_stats() {
        let storage = store();
        storage
            .record_backtest("AAPL", "SMA crossover", "{}", "{}")
            .unwrap();
        storage
            .record_backtest("MSFT", "SMA crossover", "{}", "{}")
            .unwrap();

        assert_eq!(storage.stats().unwrap().backtests, 2);
    }

    #[test]
    fn overview_writes_one_snapshot_set_and_upserts_orders() {
        let storage = store();
        let account = json!({
            "equity": "100000.00",
            "buying_power": "50000.00",
            "cash": "25000.00",
            "portfolio_value": "100000.00"
        });
        let positions = json!([{
            "symbol": "AAPL",
            "qty": "10",
            "avg_entry_price": "180.00",
            "market_value": "2000.00",
            "unrealized_pl": "200.00"
        }]);
        let orders = json!([{
            "id": "order-1",
            "symbol": "AAPL",
            "status": "new",
            "side": "buy",
            "order_type": "limit",
            "qty": "1"
        }]);

        storage
            .record_overview(Some(&account), Some(&positions), Some(&orders))
            .unwrap();

        let stats = storage.stats().unwrap();
        assert_eq!(stats.accounts, 1);
        assert_eq!(stats.positions, 1);
        assert_eq!(stats.orders, 1);
    }
}

#[cfg(test)]
mod watch_tests {
    use super::*;

    fn temp_storage(name: &str) -> Storage {
        let path = std::env::temp_dir().join(format!(
            "traiding-watch-{}-{name}.db",
            std::process::id()
        ));
        let _ = fs::remove_file(&path);
        Storage::open(path).expect("storage opens")
    }

    #[test]
    fn watchlist_adds_once_and_removes() {
        let storage = temp_storage("add-remove");
        storage.add_watch("AAPL").unwrap();
        storage.add_watch("AAPL").unwrap();
        storage.add_watch("PAXG/USD").unwrap();

        assert_eq!(storage.watchlist().unwrap(), vec!["AAPL", "PAXG/USD"]);

        storage.remove_watch("AAPL").unwrap();
        assert_eq!(storage.watchlist().unwrap(), vec!["PAXG/USD"]);
    }

    #[test]
    fn watchlist_survives_a_reopen() {
        let first = temp_storage("reopen");
        first.add_watch("NVDA").unwrap();
        let path = first.path().to_path_buf();
        drop(first);

        let reopened = Storage::open(path).expect("reopen");
        assert_eq!(reopened.watchlist().unwrap(), vec!["NVDA"]);
    }

    #[test]
    fn stored_backtests_list_newest_first_with_metrics() {
        let storage = temp_storage("history");
        let result = r#"{"mode":"auto","days":365,"metrics":{"totalReturnPct":12.5,
            "maxDrawdownPct":-4.0,"trades":3}}"#;
        storage
            .record_backtest("AAPL", "SMA crossover", "{}", result)
            .unwrap();
        storage
            .record_backtest("MSFT", "SMA crossover", "{}", result)
            .unwrap();

        let runs = storage.list_backtests(10).unwrap();
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].symbol, "MSFT");
        assert_eq!(runs[0].trades, 3);
        assert!((runs[1].total_return_pct - 12.5).abs() < 1e-9);

        let id = runs[0].id;
        let json = storage.backtest_result(id).unwrap().expect("stored result");
        assert!(json.contains("totalReturnPct"));
        assert_eq!(storage.backtest_result(9_999).unwrap(), None);
    }

    #[test]
    fn alerts_persist_trigger_once_and_remove() {
        let storage = temp_storage("alerts");
        let alert = storage.add_alert("AAPL", "above", 200.0).unwrap();
        storage.add_alert("NVDA", "below", 100.0).unwrap();

        assert_eq!(storage.pending_alerts().unwrap().len(), 2);

        storage.trigger_alert(alert.id, 201.5).unwrap();
        // A second trigger is a no-op, so a re-poll cannot move the fill price.
        storage.trigger_alert(alert.id, 250.0).unwrap();

        let pending = storage.pending_alerts().unwrap();
        assert_eq!(pending.len(), 1, "only the untriggered alert stays pending");

        let all = storage.alerts().unwrap();
        let fired = all.iter().find(|row| row.id == alert.id).unwrap();
        assert_eq!(fired.triggered_price, Some(201.5));
        assert!(fired.triggered_at.is_some());

        storage.remove_alert(alert.id).unwrap();
        assert_eq!(storage.alerts().unwrap().len(), 1);
    }

    #[test]
    fn reordering_rewrites_the_watch_order() {
        let storage = temp_storage("reorder-watch");
        storage.add_watch("AAPL").unwrap();
        storage.add_watch("NVDA").unwrap();
        storage.add_watch("SPY").unwrap();

        storage
            .set_watch_order(&["SPY".to_string(), "AAPL".to_string(), "NVDA".to_string()])
            .unwrap();
        assert_eq!(storage.watchlist().unwrap(), vec!["SPY", "AAPL", "NVDA"]);
    }
}
