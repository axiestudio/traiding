---
name: backtesting
description: The backtest engine contract for traiding. Use when changing src/backtest.rs, adding a strategy, adding or redefining a metric, touching the manual replay mode, or debugging a result that looks wrong (lookahead, fees, sizing, benchmark). Holds the determinism rules, the two modes, the metric definitions and the test bar.
---

# backtesting

Two modes, one engine, one result shape. **Auto** is the strategy simulator; **Manual**
is a human replay. They must agree on accounting, or the numbers are a lie.

```
src/backtest.rs     engine: bars in → BacktestResult out. No network, no clock.
src/strategy.rs     regime series per strategy — shared by backtest and loop
src/indicators.rs   `ta` adapter: RSI, MACD, ATR, Bollinger, warm-up masked
src/commands.rs     daily_bars() fetch, shared with the chart
ui/src/components/  BacktestPanel (auto) + ReplayPanel (manual)
```

## Non-negotiable rules

1. **No lookahead.** A signal computed from a bar's close executes at the *next*
   bar's open. Never fill at the bar that generated the signal. Any strategy that
   reads bar `i` may only act on bar `i+1`.
2. **Determinism.** Same bars + same request ⇒ byte-identical result. No `now()`,
   no randomness, no map iteration order, no floating accumulation drift across
   platforms (sum in a fixed order).
3. **Costs are charged both sides.** `feeBps` on entry notional and on exit
   notional. Slippage is applied to the fill price, adversarially: buys fill
   higher, sells fill lower.
4. **Long-only, one position at a time, fully invested.** Fractional shares.
   Investing cash is `cash * (1 - feeRate)` at the fill price.
5. **Benchmark is buy & hold from the first close**, same starting cash, no costs.
6. **Partial liquidations are allowed in Manual only.** Auto stays all-in/all-out.

## Auto mode

Four strategies, one definition of "we want to be long".

Everything is a **regime series** in `src/strategy.rs`: `Some(true)` wants a long
position on that bar, `Some(false)` wants flat, `None` is warm-up.

- **Backtest** acts on transitions: `false → true` buys, `true → false` sells,
  both filled at the next open. A regime that was already long is not a new
  signal.
- **Loop** acts on the last value, so a cross that happened over a weekend is not
  missed.

| Strategy | Long regime | Warm-up |
| --- | --- | --- |
| `sma` | fast SMA above slow SMA | `slow + 1` |
| `macd` | MACD above its signal line | `slow + signal + 1` |
| `rsi` | entered at RSI ≤ oversold, left at RSI ≥ overbought | `rsi_period + 1` |
| `bollinger` | entered on a close below the lower band, left at the middle | `bb_period + 1` |

RSI and Bollinger are **stateful**: a per-bar threshold flips on every print
between the levels, which is a coin, not a strategy.

### Adding a strategy

1. Add a variant to `Strategy` and a label.
2. Add a `match` arm in `regime()` that returns one `Option<bool>` per bar, with
   `None` until the indicator is warm.
3. Add the warm-up to `StrategyParams::warmup_for`.
4. Test: the regime is `None` during warm-up, becomes `Some(true)` on the setup,
   and returns to `Some(false)` on the exit.

Do not add a second `simulate()`, and do not compute a signal inside `tick()` —
both consumers must read the same series or a backtest stops describing the loop.

### Indicators

`src/indicators.rs` wraps the `ta` crate (MIT, 880★) and is the only file that
imports it. It masks warm-up and returns `Option<f64>`: a signal may never fire
on a half-formed RSI. Tests assert bounds (RSI 0–100), MACD readiness, ATR against
a known bar range, and Bollinger symmetry.

## The screen (out-of-sample)

`screen_strategies` runs every strategy over the same window and splits it:

```
|-------------- test (70 %) --------------|---- holdout (30 %) ----|
```

Rules that must not change:

1. **Capital resets at the split.** The holdout starts with the same cash, so a
   lucky test half cannot pay for a losing holdout.
2. **Costs on both sides** (5 bps fee + 5 bps slippage), so churn cannot win.
3. **Rank by holdout Sharpe**, then holdout return. The full-window number is
   reported but never used for ordering — it is the flattering one.
4. **No optimisation on the holdout.** If you tune anything against it, it stops
   being a holdout and the screen becomes decoration.

`split_bars` and `rank` are pure and tested; add a case there, not inside the
command.

## Manual mode

The user is the signal. The engine never decides.

- **Input**: an ordered list of executions `{ time, side, qty | notional }` — each
  one happens at that bar's **close**, which is the price the user could see at the
  moment of the decision. Manual is a replay of decisions made *after* the bar
  closed, so close-fill is honest here; it would not be for a signal.
- **Order**: executions must be non-decreasing in `time` and must match an existing
  bar. Reject with a short sentence otherwise.
- **Rules**: cannot sell more than held, cannot buy more than cash allows (fee
  included). Rejected executions are returned in `rejections[]`, never silently
  dropped, so the UI can mark the bar.
- **Result**: the same `BacktestResult` shape, with `mode: "manual"`, plus
  `decisions[]` (one entry per execution: time, side, qty, price, fee, cash after,
  position after) so the UI can rewind without recomputing.

The UI owns the *stepping* (which bars are visible, cursor position). The engine
owns the *accounting*. Never compute equity in TypeScript.

## Metrics — exact definitions

Every one is computed on the daily equity series; percentages are percentage points.

| Field | Definition |
|---|---|
| `totalReturnPct` | `(finalEquity / initialCash − 1) × 100` |
| `benchmarkReturnPct` | `(initialCash × lastClose / firstClose / initialCash − 1) × 100` |
| `cagrPct` | `((finalEquity / initialCash)^(365 / daysElapsed) − 1) × 100`, `daysElapsed ≥ 1` |
| `maxDrawdownPct` | min over the curve of `(equity − runningPeak) / runningPeak × 100`, ≤ 0 |
| `drawdownDays` | longest run of bars in which equity stayed below its prior peak |
| `sharpe` | mean(dailyReturn) / stdev(dailyReturn) × √252; `0` when stdev is 0 |
| `sortino` | mean(dailyReturn) / stdev(negative dailyReturns) × √252 |
| `calmar` | `cagrPct / abs(maxDrawdownPct)`; `0` when drawdown is 0 |
| `winRatePct` | `wins / closedTrades × 100` |
| `profitFactor` | `grossProfit / abs(grossLoss)`; `0` when there is no loss |
| `avgWinPct`, `avgLossPct` | mean `returnPct` over winning / losing closed trades |
| `expectancyPct` | `(winRate × avgWin + (1 − winRate) × avgLoss)`, read as a percentage |
| `exposurePct` | bars holding a position / total bars × 100 |
| `longestWinStreak`, `longestLossStreak` | consecutive closed-trade runs |
| `trades`, `wins`, `losses` | counts; a flat trade (`pnl == 0`) is neither |

Do not invent a metric with a different name for an existing definition. If a firm
calls it "Ulcer index", we still ship the table above and say the source.

## Storage

Every successful run (both modes) goes to `backtests` best-effort:

```sql
params_json  { mode, days, fast, slow, initialCash, feeBps, slippageBps, executions? }
result_json  the full BacktestResult
```

A storage failure warns and never loses the result on screen.

## Test bar

`cargo test` must cover, for every engine change:

1. Signal fills on the following bar's open, never the signal bar.
2. Flat market ⇒ zero trades, zero drawdown, zero return.
3. A round trip books one win, and `maxDrawdownPct < 0`.
4. Fees reduce final equity and never change the trade count.
5. Manual: selling more than held is a rejection, not a negative position.
6. Manual: two identical requests produce identical results.
7. Metrics: a hand-built 3-bar curve yields the exact Sharpe/drawdown asserted.

## Known limitations — say them out loud

- Daily bars only; no intraday.
- No shorting, no leverage, no multi-symbol portfolio.
- Fill model is open/close plus fees; no partial fills, no queue position.
- Percentages come from daily closes, so an intraday 20 % wick never marks drawdown
  (Alpaca bars give high/low — a future improvement may mark to low).
