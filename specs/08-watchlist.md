# Watchlist

Status: implemented.

## Goal

A short, pinned list of symbols next to the blotter, refreshed from one snapshot
request, so checking a name never means retyping it into the chart.

## Contract

| Part | Rule |
| --- | --- |
| Storage | `watchlist(symbol, added_at)` in SQLite, schema **v3** |
| Cap | `MAX_WATCHLIST = 12`; an add past it returns one sentence |
| Symbols | normalized by `normalize_market_symbol`, so `PAXG/USD` is legal |
| Quotes | `GET /v2/stocks/snapshots?feed=iex` + crypto `/v1beta3/crypto/us/snapshots` |
| Requests | at most two per refresh, whatever the number of symbols |
| Refresh | 20 s, only while the tab is visible and the window is not hidden |
| Price fallback | `latestTrade.p`, else `dailyBar.c`; never a zero |
| Change | `price / prevDailyBar.c − 1`, in percentage points |

A symbol with no snapshot keeps `null` prices and renders `—`: a halted name must
not blank the strip or fail the call.

## UI

The blotter gains a third tab: `Positions | Orders | Watch`.

- Rows: `Symbol · Last · Change · Remove {symbol}`; the active chart symbol is
  highlighted.
- Clicking a symbol loads the chart; nothing here can place an order.
- Empty state: `No symbols` + `Add {symbol}` for the symbol currently charted.
- When the charted symbol is already pinned, the action reads `{symbol} pinned`
  and is disabled.

The symbol picker (`Ctrl/Cmd+K`) puts watched names first with a `Watched` note,
then the static shortlist. That is the whole point of pinning: fewer keystrokes.

## Errors

| Case | Behaviour |
| --- | --- |
| No database | the tab says so in one line; trading is unaffected |
| No session | `watchlist_quotes` returns the session error; rows keep their last prices |
| Snapshot 4xx/5xx | one inline error under the table, rows keep their last prices |
| Symbol deleted from Alpaca | the row stays and shows `—` until removed |

## Acceptance

1. Adding the charted symbol shows it immediately at the end of the list.
2. A second add of the same symbol is a no-op, not a duplicate.
3. The list survives a relaunch (schema v3 migration is idempotent).
4. One refresh makes at most two network calls, verified in DevTools.
5. Removing the last symbol restores the empty state.
6. `cargo test` and `npm run typecheck` clean.

## Drag to reorder

A row can be dragged to a new slot. The pane reorders locally and calls
`reorder_watch`, which rewrites each row's `added_at` to a strictly increasing
stamp in the requested order — `added_at` is already the sort key, so no schema
change is needed. Unknown symbols in a stale drag are ignored by the update.

## Non-goals

- Sorting by a column (the order is manual, not derived).
- Alerts — those live beside the table and have their own spec
  ([`13-price-alerts.md`](13-price-alerts.md)).
- Streaming every watched symbol: the strip is a snapshot, the chart is the feed.
