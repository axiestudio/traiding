# Backtest report and bracket orders

Status: implemented.

Two additions that take the terminal closer to what a trading/backtesting desk
expects: a report that explains a backtest result visually, and the exit legs a
discretionary trader attaches to an entry.

## 1. Backtest report

The pane used to end at a metric grid and an equity line. It now explains *where*
the return came from and *when* it hurt.

### Engine additions (`src/backtest.rs`)

`BacktestResult` gains two curves, both computed in Rust so the webview never
re-derives money:

| Field | Shape | Meaning |
| --- | --- | --- |
| `drawdownCurve` | `[{time, pct}]` | Underwater curve, one point per equity bar, always `<= 0` |
| `monthlyReturns` | `[{year, month, pct}]` | Calendar-month return, from the prior month's close (or starting cash) |

`Metrics` gains `avgHoldDays`, `bestTradePct`, `worstTradePct`. All are
`#[serde(default)]`, so a run stored before the fields existed still loads.

The drawdown baseline is the starting cash, not the first bar's equity, so a
first-day loss is visible. Monthly returns use the same rule, which makes the
first month a real number rather than a blank cell.

### Pane (`ui/src/components/BacktestPanel.tsx`)

A finished run is split into three views behind a segmented control, so the pane
never becomes one long scroll:

- **Summary** — metrics grid, equity curve, underwater curve, open position.
- **Trades** — `Avg hold / Best / Worst`, then the full closed-trade log
  (`TradesTable`, newest first, scrolls in place). The old pane showed only the
  last four trades.
- **Monthly** — `MonthlyReturns`: a row per month with a magnitude bar and the
  exact percent, grouped by year with a YTD line. A 12-column heatmap cannot show
  legible numbers at the 340 px rail width, so rows win over cells.

`UnderwaterChart` is a Lightweight Charts area series (`AreaSeries`), red, with a
percent axis and zero at the top.

### Acceptance

1. `drawdown_curve_tracks_the_distance_below_the_peak` — a known equity series
   yields `0, 0, -25, …` and never a positive point.
2. `monthly_returns_roll_over_calendar_months` — three month-end closes compound
   `+10, -10, +10`.
3. `a_run_carries_the_drawdown_and_monthly_curves` — a real run fills both.
4. The pane renders Summary/Trades/Monthly with the underwater canvas and the
   trade log present (was verified by DOM assertion and screenshot at 1440 and
   1080).

## 2. Bracket orders (`src/commands.rs`, `ui/src/components/OrderTicket.tsx`)

The ticket can attach a take-profit and stop-loss to an entry. Alpaca models this
as `order_class=bracket` with a `take_profit` limit leg and a `stop_loss` stop
leg; `apca` exposes it as `Class::Bracket` + `TakeProfit::Limit` +
`StopLoss::Stop`.

`build_equity_order` is a pure function (no session) so the mapping is unit
tested. Rules it enforces before the request leaves the app:

| Rule | Message |
| --- | --- |
| Both legs or neither | `a bracket needs both a take profit and a stop loss` |
| Quantity, not notional | `a bracket needs a quantity, not a notional` |
| Market or limit entry only | `a bracket entry must be market or limit` |
| Market hours only | `brackets trade in market hours only` |
| Prices positive | `bracket prices must be greater than zero` |
| Buy: TP above SL; sell: TP below SL | `take profit must be above the stop loss` |
| No crypto brackets | `brackets are not available for crypto` |

The ticket shows a `Bracket` switch only when it can be honoured (`qty`, equities,
market/limit). Toggling reveals `Take profit` and `Stop loss` price fields. The
orientation check is repeated client-side for an instant message; the backend is
still the authority.

### Trailing stop

The type selector also offers `Trailing`. It maps to `Type::TrailingStop` with a
`trail_percent` (0 < p ≤ 100) and no limit/stop price. It is hidden for crypto,
where Alpaca has no trailing stop.

### Acceptance

1. `a_plain_order_is_class_simple` — a normal order stays `Simple`.
2. `a_bracket_order_sets_both_exit_legs` — `Class::Bracket` with both legs.
3. `a_bracket_rejects_a_swapped_buy` — take profit below stop fails.
4. `a_bracket_needs_a_quantity_and_both_legs` — notional and one-leg both fail.
5. `a_trailing_stop_carries_a_trail_percent` and `…needs_a_valid_percent`.

## 3. Small ticket and blotter additions

- **Quick size** — `25% / 50% / Max` chips set the quantity from buying power
  (buys) or the held position (sells); fractional for crypto, whole shares for
  equities.
- **Extended hours** — a switch, shown only on a limit + day order, sets
  `extendedHours`.
- **Exposure** — the positions summary adds invested value as a share of equity.
- **Chart MA overlay** — an `MA` toggle draws SMA 20 / 50 on the price pane. This
  is a display overlay computed in `PriceChart`; the backtest engine never reads
  it, so it cannot affect a result.
- **Donchian breakout** — a fifth strategy (see spec 10).

## Non-goals

- OCO / OTO orders, editing a working bracket leg, or trail-price (dollar) trails.
- Intraday or multi-position backtests; monthly returns are calendar, not
  trading-day.
- PDF export (a run downloads as CSV from the report header).
