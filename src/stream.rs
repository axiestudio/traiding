//! Alpaca websocket bridges.
//!
//! Market data and order updates are opened inside the Rust process and bridged
//! to the webview as Tauri events. The credentials stay in `Session`; the
//! payloads below contain prices and order JSON only.
//!
//! The market loop subscribes to exactly one symbol at a time. A watch channel
//! carries symbol changes to the loop so switching tickers does not tear down
//! the socket. Both loops reconnect with bounded backoff, and every state
//! transition is reported through `stream:status`.

use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};
use std::time::Duration;

use apca::api::v2::updates::OrderUpdates;
use apca::data::v2::stream::{self, CustomUrl, Data, IEX, MarketData, RealtimeData};
use futures::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;
use tokio::time::sleep;
use tracing::{debug, warn};

use crate::state::Session;

/// Handle for the market feed. Dropping the sender ends the watch channel, but
/// the state always aborts the task explicitly on disconnect.
pub struct MarketStream {
    pub symbol_tx: watch::Sender<String>,
    pub task: tauri::async_runtime::JoinHandle<()>,
}

pub struct OrdersStream {
    pub task: tauri::async_runtime::JoinHandle<()>,
}

const MIN_BACKOFF: Duration = Duration::from_secs(2);
const MAX_BACKOFF: Duration = Duration::from_secs(30);
const EVENT_QUOTE: &str = "market:quote";
const EVENT_TRADE: &str = "market:trade";
const EVENT_ORDER: &str = "trade:update";
const EVENT_STATUS: &str = "stream:status";
static MARKET_STATE: AtomicU8 = AtomicU8::new(0);
static ORDERS_STATE: AtomicU8 = AtomicU8::new(0);

/// Current feed states, readable without waiting for an event.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedStatus {
    pub market: &'static str,
    pub orders: &'static str,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuoteEvent {
    symbol: String,
    time: String,
    bid: f64,
    ask: f64,
    bid_size: f64,
    ask_size: f64,
    mid: f64,
    spread_bps: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TradeEvent {
    symbol: String,
    time: String,
    price: f64,
    size: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OrderEvent {
    event: serde_json::Value,
    order: serde_json::Value,
}

#[derive(Clone, Serialize)]
struct StreamStatus {
    channel: &'static str,
    state: &'static str,
}

fn code(state: &str) -> u8 {
    match state {
        "live" => 2,
        "connecting" => 1,
        _ => 0,
    }
}

fn state(code: u8) -> &'static str {
    match code {
        2 => "live",
        1 => "connecting",
        _ => "offline",
    }
}

fn status(app: &AppHandle, channel: &'static str, state: &'static str) {
    let slot = if channel == "market" {
        &MARKET_STATE
    } else {
        &ORDERS_STATE
    };
    slot.store(code(state), Ordering::Relaxed);

    if let Err(err) = app.emit(
        EVENT_STATUS,
        StreamStatus {
            channel,
            state,
        },
    ) {
        debug!(%err, channel, state, "stream status not delivered");
    }
}

pub fn feed_state() -> FeedStatus {
    FeedStatus {
        market: state(MARKET_STATE.load(Ordering::Relaxed)),
        orders: state(ORDERS_STATE.load(Ordering::Relaxed)),
    }
}

/// Alpaca's crypto feed uses the same handshake and message protocol as the
/// equity stream, but lives on its own v1beta3 URL. `CustomUrl` lets the SDK
/// connect to it without a second websocket implementation.
#[derive(Default)]
struct CryptoUrl;

impl ToString for CryptoUrl {
    fn to_string(&self) -> String {
        "wss://stream.data.alpaca.markets/v1beta3/crypto/us".into()
    }
}

fn market_data(symbol: &str) -> MarketData {
    let mut data = MarketData::default();
    data.set_quotes(vec![symbol.to_string()]);
    data.set_trades(vec![symbol.to_string()]);
    data
}

fn number(value: &num_decimal::Num) -> f64 {
    value.to_string().parse().unwrap_or_default()
}

/// Market quotes and trades for one symbol, reconnecting forever until aborted.
pub async fn market_loop(
    app: AppHandle,
    session: Arc<Session>,
    mut symbol_rx: watch::Receiver<String>,
) {
    let mut backoff = MIN_BACKOFF;

    loop {
        status(&app, "market", "connecting");
        let mut symbol = symbol_rx.borrow().clone();

        let pair = if symbol.contains('/') {
            session
                .client
                .subscribe::<RealtimeData<CustomUrl<CryptoUrl>>>()
                .await
        } else {
            session.client.subscribe::<RealtimeData<IEX>>().await
        };

        let (mut stream, mut subscription) = match pair {
            Ok(pair) => pair,
            Err(err) => {
                warn!(%err, "market stream could not connect");
                status(&app, "market", "offline");
                sleep(backoff).await;
                backoff = (backoff * 2).min(MAX_BACKOFF);
                continue;
            }
        };

        let want = market_data(&symbol);
        match stream::drive(Box::pin(subscription.subscribe(&want)), &mut stream).await {
            Ok(Ok(Ok(()))) => {}
            Ok(Ok(Err(err))) => {
                warn!(%err, "market subscription rejected");
                status(&app, "market", "offline");
                sleep(backoff).await;
                backoff = (backoff * 2).min(MAX_BACKOFF);
                continue;
            }
            Ok(Err(err)) => {
                warn!(%err, "market subscription transport failed");
                status(&app, "market", "offline");
                sleep(backoff).await;
                backoff = (backoff * 2).min(MAX_BACKOFF);
                continue;
            }
            Err(message) => {
                warn!(?message, "market stream dropped during subscription");
                status(&app, "market", "offline");
                sleep(backoff).await;
                backoff = (backoff * 2).min(MAX_BACKOFF);
                continue;
            }
        }

        status(&app, "market", "live");
        backoff = MIN_BACKOFF;

        let mut pending_symbol: Option<String> = None;
        loop {
            tokio::select! {
                changed = symbol_rx.changed() => {
                    if changed.is_err() {
                        return;
                    }
                    let next = symbol_rx.borrow().clone();
                    if next != symbol {
                        pending_symbol = Some(next);
                    }
                }
                message = stream.next() => {
                    match message {
                        Some(Ok(Ok(Data::Quote(quote)))) => {
                            let bid = number(&quote.bid_price);
                            let ask = number(&quote.ask_price);
                            let mid = match (bid > 0.0, ask > 0.0) {
                                (true, true) => (bid + ask) / 2.0,
                                (true, false) => bid,
                                (false, true) => ask,
                                (false, false) => 0.0,
                            };
                            let event = QuoteEvent {
                                symbol: quote.symbol,
                                time: quote.timestamp.to_rfc3339(),
                                bid,
                                ask,
                                bid_size: number(&quote.bid_size),
                                ask_size: number(&quote.ask_size),
                                mid,
                                spread_bps: crate::commands::Quote::spread_bps(bid, ask, mid),
                            };
                            if let Err(err) = app.emit(EVENT_QUOTE, event) {
                                debug!(%err, "quote event not delivered");
                            }
                        }
                        Some(Ok(Ok(Data::Trade(trade)))) => {
                            let event = TradeEvent {
                                symbol: trade.symbol,
                                time: trade.timestamp.to_rfc3339(),
                                price: number(&trade.trade_price),
                                size: number(&trade.trade_size),
                            };
                            if let Err(err) = app.emit(EVENT_TRADE, event) {
                                debug!(%err, "trade event not delivered");
                            }
                        }
                        Some(Ok(Ok(Data::Bar(_)))) => {}
                        Some(Ok(Ok(_))) => {}
                        Some(Ok(Err(err))) => {
                            warn!(%err, "market message could not be parsed");
                        }
                        Some(Err(err)) => {
                            warn!(%err, "market stream closed");
                            break;
                        }
                        None => {
                            warn!("market stream ended");
                            break;
                        }
                    }
                }
            }

            let Some(next) = pending_symbol.take() else {
                continue;
            };

            // One socket is either equities or crypto. Switching class needs a
            // fresh connect against the other source, so fall out to the
            // reconnect loop instead of sending an invalid subscription.
            if next.contains('/') != symbol.contains('/') {
                break;
            }

            let old = market_data(&symbol);
            let _ = stream::drive(Box::pin(subscription.unsubscribe(&old)), &mut stream).await;

            let want = market_data(&next);
            match stream::drive(Box::pin(subscription.subscribe(&want)), &mut stream).await {
                Ok(Ok(Ok(()))) => {
                    symbol = next;
                    status(&app, "market", "live");
                }
                _ => {
                    warn!(symbol = %next, "market symbol change rejected");
                    status(&app, "market", "offline");
                    break;
                }
            }
        }

        status(&app, "market", "offline");
        sleep(backoff).await;
        backoff = (backoff * 2).min(MAX_BACKOFF);
    }
}

/// Order updates for the current account, reconnecting forever until aborted.
pub async fn orders_loop(app: AppHandle, session: Arc<Session>) {
    let mut backoff = MIN_BACKOFF;

    loop {
        status(&app, "orders", "connecting");

        match session.client.subscribe::<OrderUpdates>().await {
            Ok((mut stream, _subscription)) => {
                status(&app, "orders", "live");
                backoff = MIN_BACKOFF;

                while let Some(message) = stream.next().await {
                    match message {
                        Ok(Ok(update)) => {
                            let event = OrderEvent {
                                event: serde_json::to_value(update.event)
                                    .unwrap_or(serde_json::Value::Null),
                                order: serde_json::to_value(&update.order)
                                    .unwrap_or(serde_json::Value::Null),
                            };
                            if let Err(err) = app.emit(EVENT_ORDER, event) {
                                debug!(%err, "order event not delivered");
                            }
                        }
                        Ok(Err(err)) => {
                            warn!(%err, "order update could not be parsed");
                        }
                        Err(err) => {
                            warn!(%err, "order stream closed");
                            break;
                        }
                    }
                }
            }
            Err(err) => {
                warn!(%err, "order stream could not connect");
            }
        }

        status(&app, "orders", "offline");
        sleep(backoff).await;
        backoff = (backoff * 2).min(MAX_BACKOFF);
    }
}
