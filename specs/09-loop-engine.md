# Loop engine

Status: implemented.

## Goal

A supervised tick that turns a signal into a **journaled decision** — repeatedly,
on a cadence, without a human in the inner loop — while keeping three things true:

1. nothing is sent unless the user armed it, on a paper account;
2. every symbol gets a reason on every tick, traded or not;
3. one stop path exists, and it is always one click away.

The shape follows how production trading loops are built (scan → signal → risk
gate → execute-or-propose → journal → repeat). The difference from a script is
that the gates and the journal are part of the engine, not the strategy.

## Tick phases

| # | Phase | What happens | Failure mode it prevents |
| --- | --- | --- | --- |
| 1 | Guard | session present, market clock open for equities, daily P/L above the limit | trading a closed book, trading through a bad day |
| 2 | Gather | account equity + `last_equity`, positions, cached daily bars | blind sizing, doubling a position |
| 3 | Signal | SMA fast/slow **state**, not a one-bar event | missing a cross that happened while the app was closed |
| 4 | Gate | `gate()` — market hours, max positions, cooldown, notional ≤ equity, live-vs-paper | over-concentration, order storms, live trading |
| 5 | Journal | one row per symbol per tick, with the reason | "why did it buy?" answered from its own record |

A gathering failure is **fatal for the tick**, not skipped: a position list error
must never be read as "flat".

## Configuration

| Field | Range | Default | Why |
| --- | --- | --- | --- |
| `intervalSecs` | 30–3600 | 60 | a sub-minute loop on daily bars is noise |
| `fast` / `slow` | 2–200 / 3–300, `fast < slow` | 20 / 50 | same windows as the backtest, so a loop can be checked against one |
| `notional` | 10–1,000,000 | 1000 | a floor Alpaca accepts, a ceiling that catches a typo |
| `maxPositions` | 1–12 | 4 | matches the watchlist cap |
| `maxDailyLossPct` | 0.5–50 | 3 | the circuit breaker |
| `dryRun` | bool | **true** | the default must not trade |
| `symbols` | empty ⇒ watchlist | — | one place to name the universe |

An empty universe is a sentence ("add symbols to the watchlist first"), not a
silent no-op loop.

## Safety invariants

1. **Dry run is the default.** `armed` is `!dryRun && paper`; the UI shows
   `Dry run` until both are true.
2. **A live account is never armed.** `loop_start` forces `dry_run = true` on a
   live session and the pane says `Live account: signal only`. There is no
   override, on purpose.
3. **One stop path.** The user's Stop, the daily-loss breach, a disconnect, and
   three consecutive tick errors all call `halt(reason)`, which clears the task
   and records why.
4. **Cooldown per symbol.** 120 s after an order for a symbol, that symbol is
   skipped (`Cooldown`), so a fast loop cannot stack orders into the same fill.
5. **One order code path.** The loop calls `commands::place_market_notional` and
   `commands::close_symbol` — the same helpers the ticket and the blotter use.
   A loop order cannot drift from a clicked one.
6. **No lookahead.** The signal reads daily closes up to *now*; nothing is
   computed from a bar that has not closed.

## Journal

`loop_decisions(id, at, symbol, action, reason, price, qty, notional, order_id,
dry_run)` — SQLite schema **v4**.

| Field | Values |
| --- | --- |
| `action` | `buy`, `sell`, `propose`, `hold`, `skip`, `halt`, `error` |
| `reason` | `SMA 20 > 50`, `Holding`, `No signal`, `Market closed`, `Max positions`, `Cooldown`, `Notional over equity`, `Live account: signal only`, the halt text, or the upstream error |

`propose` is a buy/sell in dry run: the pane shows it as a trade that *would*
have happened, with the notional, and it is never sent.

## IPC

| Command | Returns |
| --- | --- |
| `loop_status` | `LoopStatus`: running, halted, ticks, errors, `nextTickInSecs`, equity, `dayPlPct`, `armed`, `paper`, config, last 16 decisions |
| `loop_start(config)` | the same status, with the validated config (symbols resolved from the watchlist) |
| `loop_stop` | the same status, halted |
| `loop_log(limit)` | stored decisions, newest first |

The pane polls `loop_status` every 2 s **only while it is the visible tab**, and
falls back to `loop_log` when the loop is not running.

## Acceptance

1. Start with a dry-run config logs `propose` rows with a notional, and no order
   appears in Alpaca.
2. Start on a live session is forced to dry run; `armed` is false.
3. A day P/L below the limit halts the loop in the same tick with the numbers in
   the reason.
4. Removing the session halts with `Disconnected` on the next tick.
5. Two symbols with the same signal share one cooldown budget per symbol, not a
   global one.
6. Stop hides the countdown and leaves the journal readable.
7. `gate()` is pure and has one test per branch, including which reason wins when
   two rules fail at once.
8. `cargo test` and `npm run typecheck` clean.

## Non-goals

- Multiple strategies per loop, or a strategy editor.
- Shorting, bracket orders, or trailing stops from the loop.
- Running while the app is closed (there is no daemon by design).
