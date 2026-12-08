# Backtesting studio

Status: proposed (supersedes the engine section of [02-backtesting.md](02-backtesting.md);
the request/response shapes there stay compatible).

## Goal

One backtest pane that answers three questions on the selected symbol:

1. **Would a rule have worked?** — *Auto*, the strategy simulator.
2. **Would I have been right?** — *Manual*, a human replay with rewind and forward.
3. **How bad was the worst stretch?** — the metric table, identical in both modes.

Both modes share one engine, one accounting model and one result shape. A number
in Auto must mean the same thing as the same number in Manual, or the pane lies.

## Product position

Follow the conventions desks already know, not a new vocabulary:

| Convention | Source we follow | Where it lands |
| --- | --- | | --- |
| Signal on close, fill next open | QuantConnect, TradingView Strategy Tester | Auto |
| Buy & hold benchmark, same cash | Portfolio Visualizer, Portfolio Backtester | Both |
| Costs both sides, slippage adversarial | Backtrader `setcommission`, Amibroker | Both |
| Sharpe, Sortino, Calmar, profit factor, expectancy, exposure | QuantConnect statistics, TradingView "Performance summary" | Both |
| Trade list with entry/exit, P/L, return %, holding days, MAE/MFE later | Backtrader analyzers | Both |
| Replay stepping with a visible "as of" cursor | TradingView Bar Replay, Thinkorswim OnDemand | Manual only |

We do **not** ship parameter optimisation, walk-forward, or a Python/notebook
escape hatch. Those are the reasons "backtesting is unscrupulous"; determinism and
honest fills are the answer, not more knobs.

## Modes

### Auto — strategy simulator

- SMA crossover over daily closes; fast/slow windows, defaults 20/50.
- Enter next open on a cross above, exit next open on a cross below.
- Long-only, one position, fully invested, fractional shares.
- Modes are a request field, default `auto`, so existing callers keep working.

### Manual — human replay

The engine never decides a trade; the user does, bar by bar.

- The pane shows bars up to a cursor. The user can **Rewind** and **Forward** one
  bar (or a page), always re-plotting only revealed bars.
- At the cursor the user **Buys** or **Sells**, at that bar's **close** — the price
  a human could have seen when deciding. Quantity and cash are derived and shown
  before the click; a size override is allowed but clamped to cash / held.
- A decision is recorded as `{ time, side, qty }`. Nothing is sent to Alpaca; this
  is a paper study, not an order.
- Rewinding past a decision **does not delete it**; it greys out the trade markers
  after the cursor and the position/equity readouts return to that bar's state.
  Forward past the end of recorded decisions simply does nothing.
- The pane reports the run **score** after the cursor reaches the last bar:
  the same metric set as Auto, plus `manualVsBenchmarkPct`.
- Every decision is a row in a decisions list; clicking a row moves the cursor to
  that bar.

Rewind is feasible because accounting is a pure fold: `state(t) = fold(bars[0..t],
decisions ≤ t)`. The engine exposes `replay(bars, decisions, upto) -> Snapshot`
returning equity, cash, qty, avg entry and the visible markers. The UI holds the
cursor and the decision list; it never computes equity.

## Request

`mode` selects the engine. Manual carries decisions.

```json
{
  "mode": "manual",
  "symbol": "AAPL",
  "days": 365,
  "initialCash": 10000,
  "feeBps": 0,
  "slippageBps": 0,
  "executions": [
    { "time": 1732051200, "side": "buy", "qty": 55 },
    { "time": 1733433600, "side": "sell", "qty": 55 }
  ]
}
```

Auto keeps `fast` and `slow` and ignores `executions`. Manual requires at least one
execution and rejects:

- a `time` with no matching bar,
- a `time` earlier than the previous execution,
- a side that would breach cash or held quantity,
- `qty` ≤ 0, or a non-finite value.

Rejections are returned, not swallowed: `rejections: [{ time, side, reason }]`.
A run with zero valid executions returns metrics with zero trades rather than an
error, so the pane can render an empty score honestly.

## Response

Superset of 02's shape. New fields are additive; `mode` and `metrics` are the
stable part the UI reads.

```json
{
  "mode": "manual",
  "symbol": "AAPL",
  "strategy": "Manual replay",
  "start": "2025-11-19",
  "end": "2026-11-18",
  "days": 365,
  "initialCash": 10000,
  "finalEquity": 11234.56,
  "metrics": {
    "totalReturnPct": 12.34, "benchmarkReturnPct": 9.88, "cagrPct": 12.1,
    "maxDrawdownPct": -8.12, "drawdownDays": 41, "sharpe": 1.21, "sortino": 1.84,
    "calmar": 1.49, "winRatePct": 62.5, "profitFactor": 2.31,
    "avgWinPct": 3.1, "avgLossPct": -1.4, "expectancyPct": 1.42,
    "exposurePct": 54.2, "longestWinStreak": 3, "longestLossStreak": 2,
    "trades": 8, "wins": 5, "losses": 3
  },
  "equityCurve": [{ "time": 1732051200, "equity": 10000, "benchmark": 10000 }],
  "closedTrades": [{ "entryTime": 0, "exitTime": 0, "entryPrice": 0, "exitPrice": 0,
                     "qty": 0, "pnl": 0, "returnPct": 0, "holdingDays": 0 }],
  "openPosition": null,
  "decisions": [{ "time": 0, "side": "buy", "qty": 0, "price": 0, "fee": 0,
                  "cashAfter": 0, "qtyAfter": 0, "equityAfter": 0 }],
  "rejections": [{ "time": 0, "side": "sell", "reason": "Nothing held" }],
  "manualVsBenchmarkPct": 2.46
}
```

Definitions of every metric live in
[`.agents/skills/backtesting/SKILL.md`](../.agents/skills/backtesting/SKILL.md)
and are not restated here. Percentages are percentage points.

## Fill model

| Bar | Auto | Manual |
| --- | --- | --- |
| Signal read | close of bar `i` | none (human) |
| Fill | open of bar `i+1` | close of bar `t` |
| Fee | `feeBps` on notional, both sides | same |
| Slippage | buys `+slippageBps`, sells `−slippageBps` | same |
| Partial size | not allowed | allowed, clamped |

The asymmetry is deliberate and must be documented in the pane's tooltip
(`Fills next open` / `Fills at close`); it is the honest model for each actor.

## Storage

Reuse the `backtests` table (schema v2). `params_json` records the mode and, for
manual runs, the executions, so a stored run is reproducible from the row alone.
No migration is required. A run saved with more than 200 executions stores the
first 200 in `params_json` and sets `"executionsTruncated": true`; the result is
still complete.

## UI

The Backtest pane gains a two-option mode control at the top: `Auto | Manual`.

**Auto** — as today: range, fast, slow, starting cash, fee and slippage in
basis points, `Run backtest`, metric grid, equity chart, last trades, and a
`Recent` list of stored runs (click a row to reopen it from SQLite without
re-running anything).

**Manual** — top to bottom:

1. Mode control, range chip, `Starting cash`.
2. Replay strip: `◀ Back`, `Forward ▶`, a scrubber over the bar count, and
   `Bar 128 / 252 · 12 Mar 2026` in mono. A `Price | Equity` control swaps the
   chart for the run's equity curve up to the cursor.
3. Price chart of the revealed bars only, with buy/sell markers at decisions and
   the benchmark line faded.
4. Position row: `Long 55 @ 181.20` or `Flat`, cash, equity, vs benchmark.
5. `Buy` / `Sell` with a size field; disabled and explained when illegal.
6. `Score` block appears only at the last bar: the metric grid, labelled `Score`.
7. Decisions list: time, side, qty, price and realised P/L; click to jump. `Undo`
   removes the last decision and re-prices the rest.

Copy: `Auto`, `Manual`, `Back`, `Forward`, `Buy`, `Sell`, `Flat`, `Long`, `Score`,
`Decision`, `Bar`, `Rejections`, `At close`, `Next open`.

Keyboard: `←` / `→` step a bar, `Shift+←` / `Shift+→` a page (20 bars), `B` buy,
`S` sell, `R` reset to the first bar. Shortcuts act on the focused pane only, and
never on a typing field.

## Acceptance

1. Auto on AAPL/1Y returns a curve whose length equals the daily bars.
2. Auto's first crossover fills on the following bar's open (existing test).
3. Manual with the same entries as an Auto crossover run lands within one tick of
   the same final equity, and the difference is explained by open-vs-close fills.
4. Rewinding to bar 10 shows exactly the equity the run had at bar 10 (replay is a
   fold, not a truncation of the final number).
5. Selling more than held produces a rejection row and leaves the position
   unchanged.
6. Two identical manual requests return byte-identical results.
7. The score block is absent before the last bar and present at it.
8. `Refresh` after a manual run keeps the decisions and the cursor.
9. Pane renders at 1440×900 and 1080×720 without clipping.
10. `cargo test` and `npm run typecheck` clean.

## Non-goals

- Intraday bars, shorting, leverage, multi-symbol portfolio.
- Optimisation, walk-forward, Monte Carlo.
- Commission tiers beyond a flat basis-point fee.
- Sending replay decisions to Alpaca (that is the paper-trading ticket).
