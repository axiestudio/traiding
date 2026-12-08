# 14 — Parameter sweep

A backtest answers "how did *these* windows do?". A sweep answers the next
question: "which windows were worth running?" It tests a strategy's whole small
grid over one bar history and ranks the results.

## Why a fixed grid

A real optimiser would search continuously and overfit. A fixed, hand-picked
grid is small, deterministic and honest: it points a person at a promising corner,
and the number they keep is the one they re-run through `run_backtest`.

| Strategy | Grid | Sets |
| --- | --- | --- |
| SMA / MACD | fast ∈ {5,10,15,20,30,40} × slow ∈ {20,30,50,80,100,150}, fast < slow | 31 |
| RSI reversion | period ∈ {7,10,14,21} × oversold ∈ {20,25,30,35}, overbought = 100 − oversold | 16 |
| Bollinger | period ∈ {10,15,20,30,50} × multiplier ∈ {1.5,2,2.5,3} | 20 |
| Donchian | channel ∈ {10,15,20,30,40,55} | 6 |

## Contract

`src/backtest.rs`:

- `sweep_backtest(SweepReq)` fetches bars once, then runs the engine over each
  candidate in `sweep_rows`. **Nothing is stored** — a sweep is a look, not a run.
- A candidate is skipped when the bars cannot warm it up, and dropped from the
  list when it never traded (no strategy to speak of).
- Ranking: Sharpe desc, then total return; the list is capped at 12.
- `SweepRow.params` carries the whole `StrategyParams`, so the UI can adopt a row
  and re-run the real backtest with exactly those settings.

`sweep_rows` is a pure function over `(strategy, bars, base)` and is unit-tested
for ordering and idle-set removal; the command is a thin fetch-and-call wrapper.

## UI

The `Backtest` pane gains an `Optimise` button beside `Run backtest`. It renders
`SweepTable` (`Best by Sharpe`, `{n} tested`), columns label · Return · Sharpe ·
DD · Trades. Clicking a row mirrors its params into the form and runs the proper
backtest, so the result shown and stored is a first-class run.

## Non-goals

- Storing sweeps or comparing sweeps across symbols.
- Continuous/random search, walk-forward re-fit, or any out-of-sample split on the
  sweep — `Compare all` (`specs/11`) is the tool for honest holdout scoring.
