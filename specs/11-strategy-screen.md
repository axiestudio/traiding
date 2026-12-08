# Strategy screen with an out-of-sample split

Status: implemented.

## Goal

Four strategies exist; the question a trader actually asks is *which one has an
edge on this symbol, and does it survive data it never saw?*

A single full-window backtest cannot answer that — it is the number that flatters
a rule. The screen answers it by splitting the window:

```
|-------------- test (70 %) --------------|---- holdout (30 %) ----|
                    ranked by ────────────────────────────────┘
```

## Contract

`screen_strategies(symbol, days = 730, splitPct = 70)`

| Rule | Value |
| --- | --- |
| Strategies | `sma`, `macd`, `rsi`, `bollinger`, same regimes as the backtest |
| Parameters | textbook defaults (20/50, 14, 30/70, 20/2σ) — the screen is not an optimiser |
| Costs | 5 bps fee + 5 bps slippage on both sides, so a rule cannot win on churn |
| Split | first `splitPct` of the bars are the test, the rest the holdout |
| Capital | resets at the split: the holdout run starts with the same cash |
| Rank | holdout Sharpe, then holdout return |
| Minimum | `2 × warmup + 10` bars, else `range too short to split` |

The capital reset is the important detail. Carrying the test-half gains into the
holdout would let a lucky first half pay for a losing second, which is exactly the
illusion the screen exists to break.

## Response

```json
{
  "symbol": "AAPL", "days": 730,
  "start": "2025-01-02", "end": "2026-12-08", "splitDate": "2026-04-14",
  "splitPct": 70, "fees": 5, "slippage": 5,
  "rows": [
    {
      "strategy": "macd", "label": "MACD",
      "metrics":   { "...": "full window" },
      "inSample":  { "...": "test half" },
      "outSample": { "...": "holdout — the column that matters" },
      "tradesIn": 8, "tradesOut": 3
    }
  ]
}
```

Rows arrive sorted; the UI does not re-sort.

## UI

The Backtest pane gains a `Compare` block under `Run backtest`:

- `Compare all` runs the screen for the selected symbol over at least two years.
- Table: `Strategy · Test · Holdout · Sharpe` (Sharpe is the holdout one).
- Caption: `Holdout from 2026-04-14 · 70% test`, and the cost line below the table.
- Clicking a strategy adopts it into the form above, so the next step is a real
  run or a manual replay — never a number taken on faith.

At 340 px the table fits four rows without scrolling; long strategy names are the
only thing that truncates, and they do not at the current copy.

## Acceptance

1. A split never overlaps or leaves a gap: `inside.last.time + 1 day == outside[0].time`.
2. `splitPct` of 50 and 90 cut at 100 and 180 bars of 200.
3. A three-bar series still yields a non-empty holdout.
4. Ranking puts a mediocre-in-sample rule above a brilliant-in-sample rule when
   its holdout Sharpe is better (the `trap` test).
5. Equal holdout Sharpe falls back to holdout return.
6. A range shorter than the minimum returns one sentence, not a partial table.
7. The pane renders the table and adopts a strategy on click.
8. `cargo test` (99 tests) and `npm run typecheck` clean.

## Non-goals

- Parameter optimisation over the holdout (that would re-overfit it).
- Walk-forward with rolling windows; the single split is the honest minimum.
- Re-ranking on live data automatically.
