# Backtesting

Two modes, one engine, one result shape. Spec: [`specs/04-backtesting-studio.md`](../specs/04-backtesting-studio.md).
Contract: [`.agents/skills/backtesting`](../skills/backtesting/SKILL.md).

| Field | Value |
| --- | --- |
| Engine | `src/backtest.rs`, pure function over bars |
| Commands | `run_backtest` (stores), `replay_backtest` (does not store) |
| Bar fetch | `commands::daily_bars`, cached 60 s in `AppState` for replay |
| Storage | existing `backtests` table, `params_json` carries `mode` + `executions` |
| Auto fill | signal on close `i`, fill at open `i+1` |
| Manual fill | user decision at close `t` |
| Metrics | `Metrics` struct, one definition each; `alphaPct` = return minus benchmark |

## Why the modes differ on fill price

Auto reads a signal from a bar it was not allowed to trade; filling next open is
the only honest choice. Manual replays a person who already saw the close, so
filling at that close is what they would have got. The pane says which one with a
tooltip (`Next open` / `At close`); the difference is real and must not be hidden.

## Rewind is a fold, not a truncation

`equityCurve[i]` is the account marked to bar `i`, and every `Decision` carries
`cashAfter`, `qtyAfter` and `equityAfter`. The pane therefore reads state at the
cursor from data the engine already returned — it never recomputes equity in
TypeScript. That is what makes rewind exact and cheap.

## Rejections, not silence

Manual decisions that cannot execute come back in `rejections[]` with one of
`No bar`, `Out of order`, `Above cash`, `Nothing held`. The pane prints the last
two; the decision list keeps the rest. A rejected decision never moves the account.

## Known limits

- Daily bars only, long-only, one position, no leverage.
- Percentages mark to closes, so an intraday wick never shows as drawdown.
- Profit factor is `0` when there are no losing trades; the pane prints `—`
  instead, which is the truthful rendering of "undefined".
