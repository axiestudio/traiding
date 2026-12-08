# Decisions

## Tauri 2, IPC only — not a local server

The previous version was an axum server on `127.0.0.1:8080` serving a
hand-written 1769-line HTML page. Rejected keeping it because:

- a listening port is an attack surface on a machine holding trading keys;
- `curl` scripts and browser tabs are the wrong shape for a desktop tool;
- bundled assets + IPC remove CORS, port conflicts and orphaned server processes.

Cost: no remote/curl API. Accepted — this is a local terminal, not a service.

## Astryx (`@astryxdesign/core`) — not Tailwind, not shadcn

Chosen because it ships **prebuilt CSS + JS**, so no build plugin and no
StyleX compiler config; and it carries real data components (`Table`,
`SegmentedControl`, `Selector`, `Toast`) that a trading dashboard needs.

Known risk: it is **Beta** (v0.7.16). Mitigation: every prop is read from the
shipped `.d.ts` before use, and the failure modes are recorded in
[gotchas.md](gotchas.md). Tailwind was explicitly declined — no fallback layer.

## Lightweight Charts v5 — not a React chart wrapper

Apache-2.0, canvas, zero React coupling, ~45 KB. A React wrapper would add a
dependency for no gain since the chart is one imperative mount/unmount.

v5 API differs from v4: `chart.addSeries(CandlestickSeries, opts, paneIndex)`,
not `chart.addCandlestickSeries(...)`.

## `apca` crate — not hand-rolled HTTP

Handles auth headers, paper/live hosts, and typed endpoints (`orders`, `bars`,
`assets`, `last_quotes`). Its error type surfaces as
`HTTP status 422 …: {"code":…,"message":…}`, which `error.rs` unwraps to the
plain Alpaca sentence.

## SQLite via `rusqlite` (bundled) — not flat files

The app needs years of candles, order history and account snapshots on one
machine. SQLite gives one embedded file, transactions, indexed range queries and
WAL readers without a server. `rusqlite` with the `bundled` feature compiles
SQLite 3.54 into the binary (no system `libsqlite3` dependency); see
[storage.md](storage.md) for the schema.

Rejected: JSON/CSV files (no atomic multi-table writes or indexed queries),
Postgres (a server violates the single-binary rule), webview storage (history
would leave Rust). Credentials are never stored in the database; the Alpaca
pair lives only in the app-config `.env` at mode 0600.

## `num_decimal::Num` for prices

Prices arrive as JSON numbers (`f64`). Sending `f64` upstream risks
`0.30000000000000004`. Conversion is `f64 → decimal string → Num`, never
arithmetic, because `Num`'s `Display` is the exact decimal it holds.

## WebSocket in Rust, events into the webview

`apca::data::v2::stream::RealtimeData<IEX>` and `OrderUpdates` run in
`src/stream.rs`; the webview only receives Tauri events. That keeps credentials
out of the webview and avoids a second process or HTTP bridge. The market loop
holds one socket and repoints its subscription through a `watch` channel, so a
symbol change within a class does not reconnect. Backoff is 2–30 s; REST polling
at 15 s/20 s stays as a fallback. Crypto uses
`RealtimeData<CustomUrl<CryptoUrl>>`; equity ↔ crypto changes reconnect.

## Gold via PAXG/USD, not XAU/USD

Alpaca has no forex or spot-gold endpoint. `PAXG/USD` is a gold-backed token on
the v1beta3 crypto feed and trades 24/7; `GLD` and `IAU` are the equity-market
ETF alternatives. The crypto REST calls and raw `/v2/orders` live in
`src/crypto.rs` because the `apca` SDK only types US-equity endpoints. PAXG data
has bad wicks (a 5000 print on an 1820 candle), so `crypto::bars` clamps a wick to
15 % beyond the body midpoint; the open and close are never changed.

## SMA crossover backtest, no Python/sidecar

The backtest runs in Rust against daily `apca` bars and stores its result JSON in
SQLite. A Python/quant stack would add a runtime and a second data path for one
long-only strategy. Signals execute on the next bar's open; the benchmark is
buy-and-hold. The strategy set is intentionally one until the loop is proven.


## Feature parity, not a redesign

The port kept every behaviour of the old UI (5 ranges, same columns, same
validation) so the risk was in the stack, not in changed semantics. New
capabilities (watchlist, palette, autocomplete) are deliberately deferred.

## Rejected

| Option | Why not |
| --- | --- |
| Electron | ~100 MB runtime, separate Node process — the opposite of "one binary" |
| Tauri + HTTP loopback | keeps the port and CORS problems, gains nothing over IPC |
| Tailwind on top of Astryx | two styling systems; user preferred Astryx alone |
| Server-side rendering the UI | no benefit in a single-user local app |

## Backtesting: two modes over one engine — not two engines

Auto (SMA simulator) and Manual (human replay) share `Account`, metric
definitions and the `BacktestResult` shape. Rejected alternatives:

- **A separate replay engine in TypeScript.** Equity would then exist in two
  places and disagree the first time a fee changed. The pane owns the cursor;
  Rust owns the money.
- **Manual as "record then simulate".** That hides the fold structure rewind
  needs, and makes every rewind a full re-simulation of a moving window.
- **Accepting trades without a rejection channel.** Silently dropping an
  impossible order is how a backtest starts lying; `rejections[]` is rendered.

Fill asymmetry (next open for Auto, same close for Manual) is deliberate and
documented in the pane; see [backtesting.md](backtesting.md).

## TradingView: the iframe widget by URL — not the loader script

The widget's standard snippet pulls `s3.tradingview.com/external-embedding/…js`
into our document, which forces `script-src` to trust a third party and gives
that script DOM access to the app shell. We embed
`https://www.tradingview.com/widgetembed/?…` in an `<iframe>` instead, so the CSP
relaxation is exactly one directive: `frame-src https://www.tradingview.com`.

Cost: no postMessage bridge, so a symbol change remounts the iframe. Accepted for
a research surface that no app number depends on.

## The loop proposes; it does not decide for you

`src/loop_engine.rs` runs a supervised tick, and the defaults are the design:

- **`dry_run = true`.** Starting the loop proposes orders with a notional; it
  only sends when the user selects `Paper`. The reason is that a background task
  that trades on its own is a different product, one that needs its own audit
  story; this terminal is one where a human sees every order.
- **A live session is forced to dry run.** No flag overrides it. The pane says
  `Live account: signal only`. Unattended real-money trading is out of scope by
  decision, not by omission.
- **One halt path.** Stop, daily-loss breach, disconnect and three consecutive
  tick errors all end in `LoopEngine::halt(reason)`. Multiple "stop" mechanisms
  is how a loop keeps running after you thought it stopped.
- **One order code path.** The loop calls the same helpers the ticket and the
  blotter call, so a loop order cannot drift from a clicked one.
- **Journal every symbol every tick.** `loop_decisions` answers "why did it skip?"
  from the engine's own record, which is the only way an unattended process is
  reviewable after the fact.

## Indicators: the `ta` crate, wrapped, not reimplemented

`src/indicators.rs` depends on [`ta`](https://github.com/greyblake/ta-rs) (MIT,
~880★) instead of hand-rolling RSI/MACD/ATR/Bollinger. Reasons:

- its `Next` trait is incremental, which is what a live tick needs — a batch-only
  library would rescan history on every poll;
- the arithmetic is the part worth not owning: EMA seeding, Wilder smoothing and
  band multipliers have edge cases that a hand-rolled version gets subtly wrong.

Cost: no release since 2021. Mitigated by pinning the version and keeping the
import inside one file, so a swap is a rewrite of `indicators.rs` only, not of any
strategy.

The one thing the wrapper does add is **warm-up masking**: `ta` returns a value
from the first bar, and a 3-bar RSI is noise. Every series yields `Option<f64>`,
`None` until it is real. That is tested.

## Strategies are regimes, not two implementations

`src/strategy.rs` produces one `Option<bool>` per bar ("want long?"). The
backtest acts on transitions, the loop on the last value. Rejected alternative:
separate signal code in each, which is how a backtest starts describing something
the live system does not do.

RSI and Bollinger regimes are **stateful** (enter at a level, exit at another).
A per-bar threshold comparison produces a coin flip in the 30–70 band; the test
`the_rsi_strategy_buys_a_washout_and_exits_a_rally` pins the stateful behaviour.

## Sizing: ATR risk is opt-in, and the gate reads the computed size

Flat notional stays the default because it is what people expect when they type a
number. `ATR risk` divides a fixed dollar risk by the stop distance, so a volatile
name gets a smaller position instead of a bigger loss. The important part is where
the check lives: `gate()` receives the **computed** notional, so a volatility-sized
entry cannot bypass "notional over equity" by being derived after the check.

## The strategy screen resets capital at the split

`screen_strategies` splits the window at 70% and reports test, holdout and full
metrics for all four rules, ranked by **holdout** Sharpe.

Three decisions inside that are deliberate:

- **Reset the cash at the split.** Carrying test gains into the holdout lets a
  lucky first half pay for a losing second — the exact illusion the screen exists
  to break. Each half is its own run with the same starting cash.
- **Rank on the holdout, not the full window.** The full-window number is printed
  because people look for it, but ordering by it is how a screen becomes a
  marketing asset. `ranking_uses_out_of_sample_sharpe_first` pins the behaviour.
- **No parameter search.** The screen uses the textbook defaults and never tunes
  them. An optimiser over a holdout turns the holdout into training data, which
  makes the whole block dishonest.
