//! Price alerts: a threshold per symbol that fires once when the tape reaches it.
//!
//! Alerts are stored in SQLite so they survive a launch and are checked against
//! the same batched snapshot the watch strip uses — one request per class, never
//! a poll per alert. An alert fires once (`triggered_at` is set) and stays listed
//! until the user clears it, so a hit is never silently lost.
//!
//! Nothing here can trade. A fired alert is a notification, not an order.

use std::collections::HashMap;
use std::sync::Arc;

use tauri::State;

use crate::commands::normalize_market_symbol;
use crate::error::bad_request;
use crate::state::AppState;
use crate::storage::Alert;
use crate::watchlist::snapshots;

type Ipc<T> = Result<T, String>;

const MAX_ALERTS: usize = 50;

fn parse_direction(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "above" | "over" => Ok("above"),
        "below" | "under" => Ok("below"),
        other => Err(bad_request(format!(
            "an alert fires `above` or `below`, not `{other}`"
        ))
        .into()),
    }
}

/// Did this alert's threshold get reached at `price`?
fn reached(direction: &str, target: f64, price: f64) -> bool {
    match direction {
        "above" => price >= target,
        "below" => price <= target,
        _ => false,
    }
}

#[tauri::command]
pub async fn list_alerts(state: State<'_, Arc<AppState>>) -> Ipc<Vec<Alert>> {
    let Some(storage) = state.storage() else {
        return Ok(Vec::new());
    };
    storage.alerts().map_err(Into::into)
}

#[tauri::command]
pub async fn add_alert(
    state: State<'_, Arc<AppState>>,
    symbol: String,
    direction: String,
    price: f64,
) -> Ipc<Vec<Alert>> {
    let symbol = normalize_market_symbol(&symbol)?;
    let direction = parse_direction(&direction)?;
    if !price.is_finite() || price <= 0.0 {
        return Err(bad_request("an alert price must be greater than zero").into());
    }
    let Some(storage) = state.storage() else {
        return Err("alerts need the local database".to_string());
    };
    if storage.pending_alerts()?.len() >= MAX_ALERTS {
        return Err(bad_request(format!(
            "{MAX_ALERTS} pending alerts — remove one first"
        ))
        .into());
    }
    storage.add_alert(&symbol, direction, price)?;
    storage.alerts().map_err(Into::into)
}

#[tauri::command]
pub async fn remove_alert(state: State<'_, Arc<AppState>>, id: i64) -> Ipc<Vec<Alert>> {
    let Some(storage) = state.storage() else {
        return Ok(Vec::new());
    };
    storage.remove_alert(id)?;
    storage.alerts().map_err(Into::into)
}

/// Check every pending alert against one batched snapshot. Returns the alerts
/// that fired on this pass so the UI can toast them; a no-op while disconnected.
#[tauri::command]
pub async fn check_alerts(state: State<'_, Arc<AppState>>) -> Ipc<Vec<Alert>> {
    let Some(storage) = state.storage() else {
        return Ok(Vec::new());
    };
    let pending = storage.pending_alerts()?;
    if pending.is_empty() {
        return Ok(Vec::new());
    }

    let Ok(session) = state.session() else {
        return Ok(Vec::new());
    };

    let mut symbols: Vec<String> = Vec::new();
    for alert in &pending {
        if !symbols.contains(&alert.symbol) {
            symbols.push(alert.symbol.clone());
        }
    }
    let prices: HashMap<String, f64> = snapshots(&session, &symbols)
        .await?
        .into_iter()
        .filter_map(|row| row.price.map(|price| (row.symbol, price)))
        .collect();

    let mut fired = Vec::new();
    for alert in pending {
        let Some(price) = prices.get(&alert.symbol).copied() else {
            continue;
        };
        if reached(&alert.direction, alert.price, price) {
            storage.trigger_alert(alert.id, price)?;
            fired.push(Alert {
                triggered_at: Some(chrono::Utc::now().to_rfc3339()),
                triggered_price: Some(price),
                ..alert
            });
        }
    }
    Ok(fired)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_above_alert_fires_at_or_above_its_price() {
        assert!(reached("above", 100.0, 100.0));
        assert!(reached("above", 100.0, 101.0));
        assert!(!reached("above", 100.0, 99.9));
    }

    #[test]
    fn a_below_alert_fires_at_or_below_its_price() {
        assert!(reached("below", 100.0, 100.0));
        assert!(reached("below", 100.0, 98.0));
        assert!(!reached("below", 100.0, 100.1));
    }

    #[test]
    fn direction_is_parsed_leniently() {
        assert_eq!(parse_direction("above").unwrap(), "above");
        assert_eq!(parse_direction("OVER").unwrap(), "above");
        assert_eq!(parse_direction("Below").unwrap(), "below");
        assert!(parse_direction("sideways").is_err());
    }
}
