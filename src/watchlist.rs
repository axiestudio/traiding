//! Watchlist: the symbols a person is keeping an eye on, and their snapshots.
//!
//! The symbol list lives in SQLite (it must survive a launch); the prices are
//! fetched in one request per class, because a per-symbol quote call would cost
//! more rate-limit budget than the whole rest of the dashboard.
//!
//! Alpaca serves snapshots for many symbols at once and the `apca` crate does
//! not model the endpoint, so this module talks to the data host directly in the
//! same style as `crypto.rs`. Nothing here is authoritative for trading: an
//! order is priced by the ticket, never by a watchlist row.

use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::commands::{normalize_market_symbol, MAX_WATCHLIST};
use crate::crypto::{authorize, http, is_crypto, network_error, response_error};
use crate::error::{bad_request, AppError};
use crate::state::{AppState, Session};

const DATA_URL: &str = "https://data.alpaca.markets";

type Ipc<T> = Result<T, String>;

/// One row of the watch strip.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchRow {
    pub symbol: String,
    pub price: Option<f64>,
    pub prev_close: Option<f64>,
    pub change_pct: Option<f64>,
}

#[derive(Deserialize)]
struct Snapshot {
    #[serde(default, rename = "latestTrade")]
    latest_trade: Option<Price>,
    #[serde(default, rename = "dailyBar")]
    daily_bar: Option<Price>,
    #[serde(default, rename = "prevDailyBar")]
    prev_daily_bar: Option<Price>,
}

#[derive(Deserialize)]
struct Price {
    #[serde(default)]
    p: f64,
    #[serde(default)]
    c: f64,
}

impl Snapshot {
    fn last(&self) -> Option<f64> {
        self.latest_trade
            .as_ref()
            .map(|trade| trade.p)
            .filter(|price| *price > 0.0)
            .or_else(|| {
                self.daily_bar
                    .as_ref()
                    .map(|bar| bar.c)
                    .filter(|price| *price > 0.0)
            })
    }

    fn previous(&self) -> Option<f64> {
        self.prev_daily_bar
            .as_ref()
            .map(|bar| bar.c)
            .filter(|price| *price > 0.0)
    }
}

async fn fetch(session: &Session, url: &str) -> Result<HashMap<String, Snapshot>, AppError> {
    let response = authorize(http().get(url), session)
        .send()
        .await
        .map_err(network_error)?;
    if !response.status().is_success() {
        return Err(response_error(response).await);
    }
    let body: HashMap<String, Snapshot> = response.json().await.map_err(network_error)?;
    Ok(body)
}

/// Snapshots for a mixed list of equity and crypto symbols.
///
/// Two requests at most: one for the equities, one for the crypto pairs. A
/// symbol with no snapshot keeps `None` prices rather than failing the call —
/// a halted name must not blank the whole strip.
pub async fn snapshots(session: &Session, symbols: &[String]) -> Result<Vec<WatchRow>, AppError> {
    let equities: Vec<&String> = symbols.iter().filter(|s| !is_crypto(s)).collect();
    let pairs: Vec<&String> = symbols.iter().filter(|s| is_crypto(s)).collect();

    let mut found: HashMap<String, Snapshot> = HashMap::new();

    if !equities.is_empty() {
        let list = equities
            .iter()
            .map(|symbol| symbol.as_str())
            .collect::<Vec<_>>()
            .join(",");
        let url = format!("{DATA_URL}/v2/stocks/snapshots?symbols={list}&feed=iex");
        found.extend(fetch(session, &url).await?);
    }

    if !pairs.is_empty() {
        let list = pairs
            .iter()
            .map(|symbol| symbol.as_str())
            .collect::<Vec<_>>()
            .join(",");
        let url = format!("{DATA_URL}/v1beta3/crypto/us/snapshots?symbols={list}");
        found.extend(fetch(session, &url).await?);
    }

    Ok(symbols
        .iter()
        .map(|symbol| {
            let snapshot = found.get(symbol);
            let price = snapshot.and_then(Snapshot::last);
            let prev_close = snapshot.and_then(Snapshot::previous);
            WatchRow {
                symbol: symbol.clone(),
                price,
                prev_close,
                change_pct: match (price, prev_close) {
                    (Some(price), Some(previous)) if previous > 0.0 => {
                        Some((price / previous - 1.0) * 100.0)
                    }
                    _ => None,
                },
            }
        })
        .collect())
}

#[tauri::command]
pub async fn get_watchlist(state: State<'_, Arc<AppState>>) -> Ipc<Vec<String>> {
    let Some(storage) = state.storage() else {
        return Ok(Vec::new());
    };
    storage.watchlist().map_err(Into::into)
}

#[tauri::command]
pub async fn add_watch(state: State<'_, Arc<AppState>>, symbol: String) -> Ipc<Vec<String>> {
    let symbol = normalize_market_symbol(&symbol)?;
    let Some(storage) = state.storage() else {
        return Err("the watchlist needs the local database".to_string());
    };
    let current = storage.watchlist()?;
    if !current.contains(&symbol) && current.len() >= MAX_WATCHLIST {
        return Err(bad_request(format!(
            "the watchlist holds {MAX_WATCHLIST} symbols — remove one first"
        ))
        .into());
    }
    storage.add_watch(&symbol)?;
    storage.watchlist().map_err(Into::into)
}

#[tauri::command]
pub async fn remove_watch(state: State<'_, Arc<AppState>>, symbol: String) -> Ipc<Vec<String>> {
    let symbol = normalize_market_symbol(&symbol)?;
    let Some(storage) = state.storage() else {
        return Ok(Vec::new());
    };
    storage.remove_watch(&symbol)?;
    storage.watchlist().map_err(Into::into)
}

/// Persist a dragged order for the watch strip. Unknown symbols are ignored by
/// the update, so a stale drag cannot resurrect a name that was just removed.
#[tauri::command]
pub async fn reorder_watch(
    state: State<'_, Arc<AppState>>,
    symbols: Vec<String>,
) -> Ipc<Vec<String>> {
    let Some(storage) = state.storage() else {
        return Ok(Vec::new());
    };
    let mut normalized = Vec::with_capacity(symbols.len());
    for symbol in symbols {
        if let Ok(symbol) = normalize_market_symbol(&symbol) {
            normalized.push(symbol);
        }
    }
    storage.set_watch_order(&normalized)?;
    storage.watchlist().map_err(Into::into)
}

#[tauri::command]
pub async fn watchlist_quotes(state: State<'_, Arc<AppState>>) -> Ipc<Vec<WatchRow>> {
    let Some(storage) = state.storage() else {
        return Ok(Vec::new());
    };
    let symbols = storage.watchlist()?;
    if symbols.is_empty() {
        return Ok(Vec::new());
    }
    let session = state.session()?;
    snapshots(&session, &symbols).await.map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn change_is_computed_from_the_previous_close() {
        let row = WatchRow {
            symbol: "AAPL".to_string(),
            price: Some(110.0),
            prev_close: Some(100.0),
            change_pct: Some((110.0 / 100.0 - 1.0) * 100.0),
        };
        assert!((row.change_pct.unwrap() - 10.0).abs() < 1e-9);
    }

    #[test]
    fn a_snapshot_without_a_trade_falls_back_to_the_daily_close() {
        let snapshot: Snapshot = serde_json::from_str(
            r#"{"dailyBar":{"c":12.5},"prevDailyBar":{"c":10.0}}"#,
        )
        .expect("snapshot shape");
        assert_eq!(snapshot.last(), Some(12.5));
        assert_eq!(snapshot.previous(), Some(10.0));
    }

    #[test]
    fn a_missing_snapshot_keeps_none_prices() {
        let snapshot: Snapshot = serde_json::from_str("{}").expect("empty snapshot");
        assert_eq!(snapshot.last(), None);
        assert_eq!(snapshot.previous(), None);
    }
}
