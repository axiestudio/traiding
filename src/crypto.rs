//! Alpaca crypto market data and orders.
//!
//! Alpaca serves crypto on the v1beta3 host, which the `apca` SDK does not
//! model: its REST endpoints are equity-only. The websocket happens to use the
//! same handshake, so the stream picks up a custom source in `stream.rs`; the
//! REST calls and crypto order shape live here.
//!
//! A crypto symbol contains a slash (`PAXG/USD`). Everything else is an
//! equity ticker and keeps using the SDK.

use std::collections::HashMap;
use std::sync::OnceLock;

use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::commands::{Bar, Quote};
use crate::error::AppError;
use crate::state::Session;

const DATA_URL: &str = "https://data.alpaca.markets";

/// Crypto trades around the clock, so the only marker needed is the slash.
pub fn is_crypto(symbol: &str) -> bool {
    symbol.contains('/')
}

pub(crate) fn http() -> &'static reqwest::Client {
    static HTTP: OnceLock<reqwest::Client> = OnceLock::new();
    HTTP.get_or_init(reqwest::Client::new)
}

pub(crate) fn authorize(
    request: reqwest::RequestBuilder,
    session: &Session,
) -> reqwest::RequestBuilder {
    let info = session.client.api_info();
    request
        .header("APCA-API-KEY-ID", &info.key_id)
        .header("APCA-API-SECRET-KEY", &info.secret)
}

pub(crate) fn network_error(err: reqwest::Error) -> AppError {
    AppError::Upstream(format!("network error: {err}"))
}

pub(crate) async fn response_error(response: reqwest::Response) -> AppError {
    let status = response.status().as_u16();
    let body = response.text().await.unwrap_or_default();
    let message = serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|value| {
            value
                .get("message")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| body.trim().trim_matches('"').to_string());
    let message = if message.is_empty() {
        format!("HTTP {status}")
    } else {
        message
    };

    // Alpaca uses 403 for order validation too (crypto minimums, buying power),
    // so only a 401 is an authentication failure.
    if status == 401 {
        AppError::Unauthorized(format!("Alpaca rejected the credentials: {message}"))
    } else {
        AppError::Upstream(message)
    }
}

#[derive(Deserialize)]
struct BarsResponse {
    #[serde(default)]
    bars: HashMap<String, Vec<CryptoBar>>,
}

#[derive(Deserialize)]
struct CryptoBar {
    t: String,
    o: f64,
    h: f64,
    l: f64,
    c: f64,
    #[serde(default)]
    v: f64,
}

/// One OHLCV page. The five chart ranges never exceed the 10 000 bar cap, so a
/// single request is complete; the caller still receives the same `Bar` shape
/// as the equity path.
pub async fn bars(
    session: &Session,
    symbol: &str,
    timeframe: &str,
    start: DateTime<Utc>,
    end: DateTime<Utc>,
) -> Result<Vec<Bar>, AppError> {
    let start = start.to_rfc3339();
    let end = end.to_rfc3339();
    let response = authorize(
        http().get(format!("{DATA_URL}/v1beta3/crypto/us/bars")),
        session,
    )
    .query(&[
        ("symbols", symbol),
        ("timeframe", timeframe),
        ("start", start.as_str()),
        ("end", end.as_str()),
        ("limit", "10000"),
    ])
    .send()
    .await
    .map_err(network_error)?;

    if !response.status().is_success() {
        return Err(response_error(response).await);
    }

    let payload: BarsResponse = response
        .json()
        .await
        .map_err(|err| AppError::Upstream(format!("unexpected bars response: {err}")))?;

    let mut rows: Vec<Bar> = payload
        .bars
        .get(symbol)
        .or_else(|| payload.bars.values().next())
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let time = DateTime::parse_from_rfc3339(&row.t)
                .map(|stamp| stamp.timestamp())
                .ok()?;
            if !row.o.is_finite()
                || !row.h.is_finite()
                || !row.l.is_finite()
                || !row.c.is_finite()
                || row.c <= 0.0
            {
                return None;
            }
            let (high, low) = sane_wicks(row.o, row.c, row.h, row.l);
            Some(Bar {
                time,
                open: row.o,
                high,
                low,
                close: row.c,
                volume: if row.v.is_finite() { row.v } else { 0.0 },
            })
        })
        .collect();

    rows.sort_by_key(|bar| bar.time);
    Ok(rows)
}

#[derive(Deserialize)]
struct QuotesResponse {
    #[serde(default)]
    quotes: HashMap<String, CryptoQuote>,
}

#[derive(Deserialize)]
struct CryptoQuote {
    #[serde(default)]
    bp: f64,
    #[serde(default)]
    bs: f64,
    #[serde(default)]
    ap: f64,
    #[serde(rename = "as", default)]
    ask_size: f64,
    #[serde(default)]
    t: String,
}

/// Latest two-sided quote for a crypto pair. Crypto has no IEX/SIP split, so a
/// single endpoint is live around the clock.
pub async fn quote(session: &Session, symbol: &str) -> Result<Quote, AppError> {
    let response = authorize(
        http().get(format!("{DATA_URL}/v1beta3/crypto/us/latest/quotes")),
        session,
    )
    .query(&[("symbols", symbol)])
    .send()
    .await
    .map_err(network_error)?;

    if !response.status().is_success() {
        return Err(response_error(response).await);
    }

    let payload: QuotesResponse = response
        .json()
        .await
        .map_err(|err| AppError::Upstream(format!("unexpected quote response: {err}")))?;

    let quote = payload
        .quotes
        .get(symbol)
        .or_else(|| payload.quotes.values().next())
        .ok_or_else(|| AppError::Upstream(format!("no quote returned for {symbol}")))?;

    let bid = if quote.bp.is_finite() { quote.bp } else { 0.0 };
    let ask = if quote.ap.is_finite() { quote.ap } else { 0.0 };
    let mid = match (bid > 0.0, ask > 0.0) {
        (true, true) => (bid + ask) / 2.0,
        (true, false) => bid,
        (false, true) => ask,
        (false, false) => 0.0,
    };

    let time = DateTime::parse_from_rfc3339(&quote.t)
        .map(|stamp| stamp.with_timezone(&Utc).to_rfc3339())
        .unwrap_or_else(|_| quote.t.clone());

    Ok(Quote {
        symbol: symbol.to_string(),
        time,
        bid,
        ask,
        bid_size: quote.bs.max(0.0).round() as u64,
        ask_size: quote.ask_size.max(0.0).round() as u64,
        mid,
        spread_bps: crate::commands::Quote::spread_bps(bid, ask, mid),
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn create_order(
    session: &Session,
    symbol: &str,
    side: &str,
    order_type: &str,
    time_in_force: &str,
    qty: Option<f64>,
    notional: Option<f64>,
    limit_price: Option<f64>,
    stop_price: Option<f64>,
) -> Result<Value, AppError> {
    let mut body = json!({
        "symbol": symbol,
        "side": side,
        "type": order_type,
        "time_in_force": time_in_force,
    });

    // Alpaca takes decimal strings for crypto amounts and prices; sending f64
    // would reintroduce binary artefacts and can be rejected for precision.
    if let Some(qty) = qty {
        body["qty"] = json!(qty.to_string());
    }
    if let Some(notional) = notional {
        body["notional"] = json!(notional.to_string());
    }
    if let Some(price) = limit_price {
        body["limit_price"] = json!(price.to_string());
    }
    if let Some(price) = stop_price {
        body["stop_price"] = json!(price.to_string());
    }

    let base = session.client.api_info().api_base_url.as_str().trim_end_matches('/');
    let response = authorize(http().post(format!("{base}/v2/orders")), session)
        .json(&body)
        .send()
        .await
        .map_err(network_error)?;

    if !response.status().is_success() {
        return Err(response_error(response).await);
    }

    response
        .json()
        .await
        .map_err(|err| AppError::Upstream(format!("unexpected order response: {err}")))
}

/// Delete a crypto position by symbol. The SDK's position endpoint only takes
/// equity symbols, so the slash is percent-encoded and sent directly.
pub async fn close_position(session: &Session, symbol: &str) -> Result<Value, AppError> {
    let encoded = symbol.replace('/', "%2F");
    let base = session.client.api_info().api_base_url.as_str().trim_end_matches('/');
    let response = authorize(
        http().delete(format!("{base}/v2/positions/{encoded}")),
        session,
    )
    .send()
    .await
    .map_err(network_error)?;

    if !response.status().is_success() {
        return Err(response_error(response).await);
    }

    let body = response.text().await.unwrap_or_default();
    Ok(serde_json::from_str(&body).unwrap_or_else(|_| json!({ "symbol": symbol })))
}

/// Clamp a wick that printed far outside the candle body.
///
/// Alpaca's crypto tape has bad prints: PAXG shows a 5000 high on a 1820 candle
/// and a 421 low on a 1695 candle. Those wicks are not tradable prices and they
/// wreck autoscale for the whole range, so each wick is limited to 15 % beyond
/// the body midpoint. The open and close, and therefore the return, never move.
fn sane_wicks(open: f64, close: f64, high: f64, low: f64) -> (f64, f64) {
    let anchor = (open + close) / 2.0;
    if !anchor.is_finite() || anchor <= 0.0 {
        return (high, low);
    }

    let body_high = open.max(close);
    let body_low = open.min(close);
    let high = high.min(anchor * 1.15).max(body_high);
    let low = low.max(anchor * 0.85).min(body_low);
    (high, low)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slash_marks_a_crypto_pair() {
        assert!(is_crypto("PAXG/USD"));
        assert!(is_crypto("BTC/USD"));
        assert!(!is_crypto("AAPL"));
    }

    #[test]
    fn absurd_crypto_wicks_are_clamped_but_bodies_are_kept() {
        let (high, low) = sane_wicks(1818.12, 1827.46, 5000.0, 1816.0);
        assert!(high < 2_100.0, "high was {high}");
        assert_eq!(low, 1816.0, "a normal low is preserved");

        let (high, low) = sane_wicks(1667.17, 1695.08, 1776.0, 421.0);
        assert_eq!(high, 1776.0, "normal high is preserved");
        assert!(low > 1_400.0, "low was {low}");

        assert_eq!(sane_wicks(100.0, 110.0, 112.0, 99.0), (112.0, 99.0));
    }
}
