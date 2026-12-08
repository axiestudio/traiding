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
- Auto is long-only, one position, fully invested, fractional shares.
- Modes are a request field, default `auto`, so existing callers keep working.

### Manual — human replay

The engine never decides a trade; the user does, bar by bar.

- The pane shows bars up to a cursor. The user can **Rewind** and **Forward** one
  bar (or a page), or press **Play** to let the bars arrive, always re-plotting
  only revealed bars in a fixed right-pinned window.
- At the cursor the user goes **Long**, **Short** or **Close**, at that bar's
  **close** — the price a human could have seen when deciding.
- A decision carries an intent and one size, and the engine resolves the size at
  the fill price so the pane never computes equity:

  | size | open (`Long` / `Short`) | close (`Close`) |
  | --- | --- | --- |
  | `qty` | shares | shares |
  | `notional` | dollars of exposure | dollars of the position |
  | `percent` | percent of equity | percent of the position |
  | none | all the cash allows | the whole position |

- A short is **cash-secured**: proceeds land in cash, and the position can only be
  opened when that cash covers the notional. No leverage, no margin calls.
- Flips are two decisions. Opening against an open position is rejected with a
  reason (`Long held`, `Short held`) rather than silently reversing.
- Nothing is sent to Alpaca; this is a paper study, not an order.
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
    { "time": 1732051200, "side": "buy", "intent": "open", "qty": 55 },
    { "time": 1733433600, "side": "sell", "intent": "close", "percent": 50 },
    { "time": 1734048000, "side": "sell", "intent": "open", "notional": 5000 }
  ]
}
```

Auto keeps `fast` and `slow` and ignores `executions`. Manual requires at least one
execution and rejects:

- a `time` with no matching bar (`No bar`),
- a `time` earlier than the previous execution (`Out of order`),
- a size that would breach cash (`Above cash`) or the position (`Above position`),
- a close with nothing on that side (`Nothing long`, `Nothing short`),
- an open against an existing position (`Long held`, `Short held`),
- a resolved size below one ten-thousandth of a share (`Too small`),
- `qty` / `notional` / `percent` ≤ 0, non-finite, or a percent above 100.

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
4. Book row, two columns: `Position` (`-10 sh`, signed), `Avg entry`, `P&L`,
   `Cash`, `Equity`, `vs bench`.
5. `Qty | Notional | Percent` sizing with one amount field, a `≈ 10 sh · $2,215`
   preview at the cursor close, and `Long` / `Short` / `Close`.
6. `Score` block appears only at the last bar: the metric grid, labelled `Score`.
7. Decisions list: date, `Long` / `Short` / `Sell` / `Cover`, qty and realised P/L;
   click to jump. `Undo` removes the last decision and re-prices the rest.
8. The starting cash defaults to the connected account's equity, with a one-click
   `Use` beside the Alpaca value.

Copy: `Auto`, `Manual`, `Back`, `Play`, `Forward`, `Long`, `Short`, `Close`,
`Flat`, `Cover`, `Qty`, `Notional`, `Percent`, `Avg entry`, `vs bench`, `Score`,
`Undo`, `Reset`, `Alpaca`, `Use`.

Keyboard: `←` / `→` step a bar, `Shift+←` / `Shift+→` a page (20 bars), `Home` /
`End` jump to the ends, `Space` plays, `B` long, `S` short, `C` close, `R` reset,
`Backspace` / `Cmd+Z` undo. Shortcuts act on the focused pane only, never on a
typing field.

## Acceptance

1. Auto on AAPL/1Y returns a curve whose length equals the daily bars.
2. Auto's first crossover fills on the following bar's open (existing test).
3. Manual with the same entries as an Auto crossover run lands within one tick of
   the same final equity, and the difference is explained by open-vs-close fills.
4. Rewinding to bar 10 shows exactly the equity the run had at bar 10 (replay is a
   fold, not a truncation of the final number).
5. Closing more than held never flips the position: the fill clamps to the open
   size and the position ends flat, and closing with nothing open is a rejection.
6. Two identical manual requests return byte-identical results.
7. The score block is absent before the last bar and present at it.
8. `Refresh` after a manual run keeps the decisions and the cursor.
9. Pane renders at 1440×900 and 1080×720 without clipping.
10. `cargo test` and `npm run typecheck` clean.

## Non-goals

- Intraday bars, leverage, margin interest, borrow fees, multi-symbol portfolio.
  Auto stays long-only; a manual short is cash-secured.
- Optimisation, walk-forward, Monte Carlo.
- Commission tiers beyond a flat basis-point fee.
- Sending replay decisions to Alpaca (that is the paper-trading ticket).
