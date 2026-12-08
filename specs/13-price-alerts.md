# 13 — Price alerts

A threshold per symbol that fires once when the tape reaches it. The point is to
let a name be watched without staring at it: a fired alert is a toast, and the
row stays listed as `hit` until cleared.

## Why not a server-side alert

Alpaca has no alert endpoint. Every alert app therefore polls a price, so the
question is only *how* it polls. One batched snapshot per class (the same call
the watch strip already makes) is the cheapest honest answer; a timer per alert
would burn the rate limit and drift.

## Storage

Schema v5 adds:

```sql
CREATE TABLE alerts (
    id              INTEGER PRIMARY KEY,
    symbol          TEXT NOT NULL,
    direction       TEXT NOT NULL,   -- 'above' | 'below'
    price           REAL NOT NULL,
    created_at      TEXT NOT NULL,
    triggered_at    TEXT,            -- NULL while watching
    triggered_price REAL
);
CREATE INDEX alerts_pending ON alerts (triggered_at, symbol);
```

A fired alert is **kept**, not deleted: the user asked to be told, so the record
of having been told must survive a poll. `trigger_alert` only updates a row while
`triggered_at IS NULL`, which makes a repeated check idempotent and stops a
re-poll from moving the fill price.

## Contract

`src/alerts.rs`:

| Command | Returns |
| --- | --- |
| `list_alerts` | every alert, pending first then newest |
| `add_alert(symbol, direction, price)` | the full list after insert |
| `remove_alert(id)` | the full list after delete |
| `check_alerts` | only the alerts that fired **on this pass** |

`check_alerts` reads pending rows, batches their symbols into one `snapshots`
call, and fires each whose `direction`/`price` is reached. It is a no-op while
disconnected, so the UI timer never raises. `above` fires at `price >= target`,
`below` at `price <= target` — both tested, and direction is parsed leniently
(`over`/`under` accepted).

`add_alert` normalises the symbol, rejects a non-positive price, and caps pending
alerts at 50. Nothing here can trade.

## UI

The alerts block sits under the watch table in the `Watch` tab (`WatchPanel`):

- an add row — `Fires` (Above/Below), `Price`, `Add` — targeting the chart symbol;
- a compact list — symbol, condition, state (`watching` / `hit 201.50`), remove.

`App` polls `check_alerts` every 20 s while connected and toasts each fired alert
once. The list refreshes on the same cadence as the watch values.

### On the chart

Each alert for the loaded symbol is a horizontal price line on the candle series
(`createPriceLine`): dashed green `above`, dashed red `below`, dotted/dim once
fired, with an `alert ▲/▼` axis badge. The candle series' `autoscaleInfoProvider`
extends the price range to include alert prices, so a threshold above the bars
still shows mid-chart instead of clipping to the top edge. `ChartPanel` polls
`list_alerts` (a local SQLite read) every 10 s to keep the lines in sync.

## Non-goals

- Alerts that place an order (that is the loop engine, which has its own gates).
- Percent-change or volume alerts; this is a price threshold only.
- Sound, or an OS notification — toasts keep the terminal self-contained.
