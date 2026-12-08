---
name: loop-engine
description: The supervised tick contract for traiding's background loop. Use when changing src/loop_engine.rs, adding a gate, a signal or a halt path, wiring loop commands, or debugging "why did the loop buy/skip". Holds the tick phases, the safety invariants and the journal shape.
---

# loop-engine

One tick, five phases, one journal row per symbol. Spec:
[`specs/09-loop-engine.md`](../../../specs/09-loop-engine.md).

```
src/loop_engine.rs   LoopEngine (state) + tick() (one pass) + commands
specs/09-loop-engine.md
ui/src/components/LoopPanel.tsx
```

## The loop you are editing

```
Guard → Gather → Signal → Gate → Journal
```

Never reorder these. A gate that runs before the gather is a gate on stale data;
a journal that runs after the execution can lose the reason when execution fails.

## Invariants — do not relax

| # | Invariant | Where enforced |
| --- | --- | --- |
| 1 | Dry run is the default | `LoopConfig::default().dry_run = true` |
| 2 | A live session is never armed | `loop_start` forces `dry_run = true` when `!session.paper` |
| 3 | One halt path | `LoopEngine::halt(reason)` for stop, daily loss, disconnect, 3 errors |
| 4 | A gather failure fails the tick | `gather()` returns `Err`, never an empty position map |
| 5 | Orders use the shared helpers | `commands::place_market_notional`, `commands::close_symbol` |
| 6 | Cooldown per symbol | `LoopEngine::mark_order` / `cooled_down` |
| 7 | Journal every symbol every tick | `journal()` before `push()` |

**Never** add an override that lets a live account be armed. If someone asks for
unattended live trading, the answer is a different product with different
safeguards, not a flag here.

## Adding a gate

Gates live in one pure function, `gate(&GateInput, &LoopConfig) -> Verdict`.

1. Add the rule to the `Intent::Buy` or `Intent::Sell` arm, **in priority order** —
   the first failing rule is the reason the journal shows.
2. Return `Verdict::Skip("Reason")` with a reason the user can act on
   (`Max positions`, `Cooldown`, `Notional over equity`).
3. Add a unit test in `mod tests` that asserts the verdict *and* that an earlier
   rule still wins when two fail at once.
4. Add the reason to `specs/09-loop-engine.md`'s journal table.

Never put a gate inside `tick()`: it needs a session there and stops being
testable. If a gate needs new data, add it to `GateInput`.

## Adding a signal

`evaluate(bars, config, held) -> (action, reason, price)` is the only signal
surface. It delegates to `strategy::Regimes`, the same series the backtest runs,
so a loop can never trade a rule the backtest does not describe.

- Read the regime's **last value** (long or flat), not a transition, so a cross
  that happened while the app was closed is not missed.
- `Skip` with `Warming up` / `Not enough bars` when the series is short; never
  guess with a partial window.

## Sizing

`entry_notional(config, equity, atr, price)` decides how much to send, and is pure
and tested:

| Mode | Rule |
| --- | --- |
| flat | the configured notional |
| ATR risk | `equity × risk% / (atrMult × ATR) × price`, clamped to `[10, equity/2]` |

The gate checks the **computed** notional (`GateInput.notional`), not the config,
so a volatility-sized entry cannot slip past the "over equity" rule. A missing ATR
falls back to the flat notional rather than guessing a size.

## Debugging "why did it skip"

Read the journal first — every branch writes a reason:

```bash
sqlite3 ~/.local/share/dev.traiding.terminal/storage/traiding.db \
  "SELECT at, symbol, action, reason FROM loop_decisions ORDER BY id DESC LIMIT 20;"
```

The reasons are exhaustive by construction. If a skip has no reason, that is a
bug in `tick()`, not a missing log line.

## Tests that must keep passing

`cargo test loop_engine` covers 15 cases: buy on a rising series when flat, sell
when holding into a falling series, hold when aligned, skip on short history,
config validation, halt recording, live-never-armed, the decision cap, and one
test per gate branch (send, propose, live, max-positions-before-cooldown,
cooldown, notional-over-equity, closed-market-only-blocks-equities,
nothing-held, no-signal).

## Do not

- Put trading logic in the UI. The pane edits a config and renders the journal.
- Persist config in the webview. It arrives in `loop_start` and lives in Rust.
- Emit one event per symbol. The pane polls one status document.
- Let the loop outlive a disconnect: it already halts with `Disconnected`.
