# Memory index

Wiki for `traiding`. Short pages, one topic each, kept current. Read the page
you need; do not read them all.

| Page | What it answers |
| --- | --- |
| [architecture.md](architecture.md) | How the pieces fit, why Tauri IPC instead of HTTP |
| [storage.md](storage.md) | SQLite choice, schema, paths, write rules |
| [decisions.md](decisions.md) | Why Astryx, why Lightweight Charts, what was rejected |
| [gotchas.md](gotchas.md) | Bugs already hit here, with symptoms and fixes |
| [glossary.md](glossary.md) | Alpaca + trading terms used in the code |
| [verification.md](verification.md) | How to prove a change renders, in the browser and the real webview |
| [backtesting.md](backtesting.md) | Auto + manual replay, fill rules, rewind as a fold, rejections |
| [../specs/README.md](../specs/README.md) | Realtime, backtesting, CLI, chart and tooling specs |

## Conventions

- One fact per line. No prose padding.
- If a page grows past ~80 lines, split it.
- A bug goes in `gotchas.md` **with the symptom**, so the next agent recognises it
  instead of rediscovering it.
- Numbers (sizes, timings, limits) are concrete, never "fast" or "small".

## Current state

- Version 0.2.0, single binary ≈ 7.7 MB stripped (bundled SQLite).
- IPC covers session, account, orders, bars/quotes, streams, backtests and storage.
- IEX quote/trade stream and order-update stream run in Rust behind Tauri events;
  REST polling remains the fallback. Crypto gold (`PAXG/USD`) uses a v1beta3
  stream and REST bars/quotes, plus raw crypto orders.
- SQLite schema v2: preferences, market data, snapshots, orders, quotes and
  backtests survive a restart. Pane sizes live in the `ui_state` settings row.
- The chart/blotter and chart/rail dividers drag (7 px hit target, arrows on
  focus); sizes persist. Price axis autoscales and cannot be detached by drag.
- BYOK agent: `src/agent.rs` streams OpenRouter, prepends a Rust-owned
  paper/live prompt and runs 10 read-only tools. Tool cards and run errors
  render inline; the key stays in Rust (Agent pane form).
- Alpaca + OpenRouter keys persist only in the app-config `.env` (0600) via
  `src/config.rs`; SQLite holds preferences, candles and snapshots.
- Verified 2026-11-19: v0.2.0 installed; connect saved `.env` (0600) and relaunch
  auto-connected; Agent key merged into the same file; NVDA restored from
  SQLite; pre-market IEX quote at 08:33 ET; 36 Rust tests, typecheck green.
- Backtest pane has two modes: Auto (SMA, fills next open) and Manual (human
  replay, fills at close, rewind by cursor). Twenty metrics, both modes.
- Chart pane toggles between the bundled Lightweight chart (`Chart`) and the
  TradingView widget (`TV`, iframe by URL; needs `frame-src` in the CSP).
- Skills ported from `Projects/studio` and rewritten for this repo; see
  [`.agents/skills/README.md`](../skills/README.md). New: `terminal-ui`,
  `backtesting`, `stealth`, `less-words`, `surface-simplification`.
- Watch tab (schema v3): pinned symbols with one snapshot request per class every
  20 s, click to load the chart, `Add {symbol}` from the ticker; the symbol picker
  lists watched names first. Price alerts live under the table (schema v5,
  `specs/13-price-alerts.md`). Spec: [`specs/08-watchlist.md`](../specs/08-watchlist.md).
- Backtest pane keeps a `Recent` list from SQLite (`list_backtests` /
  `get_backtest`), has a slippage input, and the replay has `Undo`, an `Equity`
  view and per-decision P/L.
- Rail tab and chart engine persist in `ui_state` (`railTab`, `chartEngine`).
- Loop pane (schema v4, `specs/09-loop-engine.md`): a supervised tick over the
  watchlist — guard, gather, signal, gate, journal — with dry run as the default,
  a daily-loss circuit breaker, per-symbol cooldown and one stop path. A live
  session is forced to signal-only. `loop_decisions` keeps the reason for every
  symbol on every tick.
- 99 Rust tests, typecheck green, `vite build` green; UI verified by screenshot at
  1440×900 and 1080×720 for chart, backtest, replay, watch and loop.
- Five strategies (SMA, MACD, RSI reversion, Bollinger, Donchian breakout) over
  one regime series
  shared by the backtest and the loop; indicators from the `ta` crate (MIT, 880★)
  with warm-up masking. Technicals strip under the quote strip. Loop sizing is
  flat notional or ATR risk. Spec: `specs/10-indicators-and-strategies.md`;
  attribution: `THIRD-PARTY.md`.
- Strategy screen: all five strategies scored over a 70/30 out-of-sample split,
  ranked by holdout Sharpe with capital reset at the split; clicking a row adopts
  it. Spec: `specs/11-strategy-screen.md`.
- Backtest report (`specs/12-backtest-report-and-brackets.md`): a finished run is
  split into `Summary | Trades | Monthly`. Rust adds `drawdownCurve` and
  `monthlyReturns` to `BacktestResult` and `avgHoldDays`/`bestTradePct`/
  `worstTradePct` to `Metrics` (all serde-default for old stored runs). Summary
  shows metrics + equity + a red underwater (`UnderwaterChart`) area chart;
  Trades shows the whole closed-trade log (`TradesTable`) with stats; Monthly
  shows a per-month bar/value list grouped by year (`MonthlyReturns`). A 12-col
  heatmap was rejected — illegible numbers at the 340 px rail.
- Bracket orders (`specs/12-…`): the ticket attaches take-profit + stop-loss via
  `Class::Bracket`; `commands::build_equity_order` is a pure, unit-tested mapper
  that enforces qty-not-notional, market/limit entry, market hours, TP/SL
  orientation and equities-only. The `Bracket` switch appears only when it can
  be honoured.
- Ticket extras: 25/50/Max quick-size chips (buying power for buys, held qty for
  sells), an `Extended hours` switch on limit-day orders and a `Trailing` stop
  type with a `Trail %`. Blotter summary adds `Exposure` (invested value / equity).
  Chart has an `MA` toggle overlaying SMA 20 / 50 — a display overlay only; the
  engine never reads it.
- Price alerts (schema v5, `specs/13-price-alerts.md`): a threshold per symbol in
  the `Watch` tab (`above`/`below`), stored in `alerts`, checked in one batched
  snapshot per pass. A fired alert is kept and marked (`hit 201.50`), never
  deleted, and `trigger_alert` is idempotent. `App` polls `check_alerts` every
  20 s and toasts each fire once. It cannot trade.
- Parameter sweep (`specs/14-parameter-sweep.md`): an `Optimise` button runs the
  strategy's fixed grid over one bar history (`sweep_backtest`, nothing stored),
  ranks by Sharpe and shows the top 12 in `SweepTable`; a click adopts a row and
  re-runs the real backtest. `sweep_rows` is pure and unit-tested.
- Quote strip adds `spr` — the bid-ask spread in bps of the mid, computed in Rust
  (`Quote::spread_bps`) for both the REST quote and the IEX stream event.
- Watch rows drag to reorder: `reorder_watch` rewrites `added_at` to increasing
  stamps so the chosen order persists; a faint grip appears on hover.
- `Alpha` metric card = total return minus buy & hold (`Metrics.alphaPct`), so a
  run states the edge it actually added.
- A finished run has a `CSV` button (`exportRunCsv`) that downloads metrics and
  every closed trade; numbers come from the Rust result, never recomputed.
- Positions summary has `Flatten`: a two-step (`Flatten` → `Sure?`, 3 s expiry)
  close of every open position at market, one failure not stopping the rest.
- 116 Rust tests, typecheck green. Not built: intraday/portfolio backtests,
  loop bracket orders or shorting, PDF export.
