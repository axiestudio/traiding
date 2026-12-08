# Indicators and strategies

Status: implemented.

## Goal

More than one way to be right. The terminal now ships five strategies over one
signal definition, and the numbers behind them (RSI, MACD, ATR, Bollinger,
Donchian) are
computed by a library or a small rolling window instead of by hand.

## Dependency

| | |
| --- | --- |
| Crate | [`ta`](https://github.com/greyblake/ta-rs) v0.5.0 |
| Stars | ~880 |
| Licence | MIT (see [`THIRD-PARTY.md`](../THIRD-PARTY.md)) |
| Why | Incremental `Next` trait: one bar in, one value out, no rescan per tick |

`src/indicators.rs` is the only file that imports it. Swapping the library means
changing one file, because the rest of the app speaks `Option<f64>` series.

## Warm-up is ours

`ta` returns a value from the first bar. A 3-bar RSI is noise, so every series
masks its first N values and yields `Option<f64>`: `None` means "not ready". A
strategy can never trade on a half-formed indicator, and a pane can say
`Warming up` instead of printing a number that is not one.

| Series | Ready from |
| --- | --- |
| RSI | `period` |
| ATR | `period` |
| MACD | `slow + signal` (one bar conservative) |
| Bollinger | `period` |

## Strategies are regimes

`src/strategy.rs` defines one thing per strategy: a **regime series**.

`Some(true)` wants a long position on that bar, `Some(false)` wants flat, `None`
is warm-up. Two consumers, one definition:

- **Backtest** acts on transitions: `false → true` buys, `true → false` sells,
  filled at the next open.
- **Loop** acts on the last value: long or flat, so a cross that happened while
  the app was closed is not missed.

| Strategy | Long regime |
| --- | --- |
| `sma` | fast SMA above slow SMA |
| `macd` | MACD line above its signal line |
| `rsi` | entered at RSI ≤ oversold, left at RSI ≥ overbought (stateful) |
| `bollinger` | entered on a close below the lower band, left at the middle band |
| `donchian` | entered on a close above the prior N-bar high, left below the prior N-bar low (stateful) |

Stateful rules matter: an RSI threshold tested per bar flips on every print
between 30 and 70, which is not a strategy, it is a coin.

## Request

`run_backtest` gains two optional fields; older payloads keep working.

```json
{
  "symbol": "AAPL", "mode": "auto", "days": 365,
  "strategy": "rsi",
  "strategyParams": { "rsiPeriod": 14, "oversold": 30, "overbought": 70 },
  "initialCash": 10000, "feeBps": 0, "slippageBps": 0
}
```

`strategyParams` is optional and sanitized, not rejected: periods clamp,
`slow` is pushed above `fast`, thresholds outside 1–49 / 51–99 fall back to the
textbook values. A payload that cannot warm up (`bars < warmup + 2`) fails with
`not enough bars for that strategy`.

## Sizing (loop)

The loop can size from a flat notional or from volatility:

| Mode | Notional |
| --- | --- |
| `Notional` | the configured dollars, unchanged |
| `ATR risk` | `equity × risk% / (atrMult × ATR) × price`, clamped to `[10, equity/2]` |

The property that matters: the dollar loss at the stop (`atrMult × ATR` away) is
fixed, so a volatile symbol gets a smaller position instead of a bigger loss. A
missing ATR falls back to the flat notional rather than guessing.

## IPC

| Command | Returns |
| --- | --- |
| `get_technicals(symbol, days)` | `{ close, rsi, macd, macdSignal, macdHistogram, atr, atrPct, bbUpper, bbMiddle, bbLower, bars }` |

Served from the same 60 s bar cache as the backtest, so the strip costs no extra
request. The UI renders it as one line under the quote strip: `RSI · MACD · ATR ·
Bands`.

## Acceptance

1. A rising series reads RSI > 70, a falling one < 30, and every value is inside
   0–100.
2. ATR on a 2.00-wide bar series converges to 2.00 (±0.01).
3. MACD is `None` before `slow + signal` bars and non-`None` after.
4. The SMA regime of a flat series is `None` until the slow window fills.
5. Each strategy's regime series is the length of the input and is non-empty on
   real-shaped data.
6. RSI sizing keeps the dollar risk fixed as ATR changes, and never sends more
   than half the account.
7. `cargo test` (93 tests) and `npm run typecheck` clean.

## Non-goals

- A strategy editor or a plugin ABI.
- Shorting, pairs, or portfolio-level allocation.
- Optimisation over parameter grids.
