# Chart surfaces: Lightweight Charts and the TradingView widgets

Status: implemented.

The vendored documentation this spec follows is in
`docs/tradingview-widgets/` (120 pages). See its `README.md` for provenance.

## Goal

Two chart surfaces, one job each:

| Surface | Job | Engine |
| --- | --- | --- |
| **Chart** (default) | The app's own candles, trades, markers, replay and backtest overlays. Offline-capable, Alpaca data, event-driven. | `lightweight-charts` v5 (open-source, TradingView) |
| **TV** (opt-in) | Research depth: every TradingView widget — charts, watchlists, tickers, heatmaps, screeners, symbol details, news, calendars, economics. | TradingView's published widgets |

The default stays ours. The TradingView surface is research someone turns on,
not a replacement for the chart the app already draws. Reasons: it is a network
dependency, its data is TradingView's (delayed for many symbol/exchange pairs),
it cannot be driven by our tick stream, and it cannot hold replay markers.

## Formats — both, with a mode

TradingView publishes most widgets twice (see their *Widget formats* page). We
ship both and let the user choose:

| Mode | What mounts | Notes |
| --- | --- | --- |
| **Auto** (default) | The Web Component when TradingView publishes one, else the legacy iframe | Matches their recommendation |
| **Component** | `<tv-*>` custom element from `www.tradingview-widget.com/w/en/tv-*.js` | Live attribute updates, shared loader, CSS tokens |
| **Iframe** | `www.tradingview.com/widgetembed/?…` when the widget serves that URL, else `s3.tradingview.com/external-embedding/embed-widget-*.js` with the JSON config as the script body | Their original embed, fully isolated document |

A component that fails to load does not leave an empty box: it falls back to
that same widget's iframe form, which is the same widget by their own
documentation. Only a widget with no iframe form reports `offline`. The module
failure is reported straight away rather than after the timeout, so the
fallback is immediate.

The scope decision is deliberate: this repo now renders third-party JavaScript in
its own document, which `specs/` previously refused. That was a product call to
carry the whole catalogue rather than the eighteen widgets that exist only in
iframe form. The boundary that still holds is below.

## CSP — what is relaxed, and the one line that is not

`tauri.conf.json`, `app.security.csp`:

| Directive | Added | Why it is needed |
| --- | --- | --- |
| `script-src` | `https://www.tradingview-widget.com`, `https://s3.tradingview.com` | The Web Component module and the legacy loader are scripts |
| `frame-src` | `https://www.tradingview.com`, `https://*.tradingview-widget.com`, `https://s3.tradingview.com` | The injected iframes |
| `connect-src` | the same tradingview hosts | Web Components fetch their own data from the host document |
| `img-src`, `font-src` | the same tradingview hosts, `fonts.bunny.net` | Logos, symbol icons, widget typeface |
| `worker-src` | `'self' blob:` | Their chart workers |

Rules that are **not** negotiable:

- Credentials never reach the webview. Nothing here reads `api.ts` state, and no
  widget option ever carries a key.
- No TradingView number feeds an order, a position, P/L or the backtest engine.
- Attribution stays visible: the pane footer links to `tradingview.com` and is
  not an option.
- Widget symbol links open in the system browser through `tauri-plugin-opener`
  (`tv-link-open`), never inside the webview — a navigation there would unmount
  the terminal.

## Component contract

```
ui/src/tv/symbol.ts      tvSymbol(symbol)          Alpaca → TradingView symbol, unit-tested
ui/src/tv/catalog.ts     TV_WIDGETS[]              one entry per documented widget
ui/src/tv/mount.ts       mountTv / watchSymbolLinks DOM lifecycle for both formats
ui/src/components/TvPane.tsx           picker, format switch, footer
ui/src/components/TvWidgetSurface.tsx  one mounted widget, its states, the fallback
```

Mount order, first available wins:

1. `frameUrl(config)` — a plain `<iframe>` on their URL form. No third-party
   script runs in our document, so this is the cheapest path; the advanced chart
   has one.
2. `tag` — the Web Component module, attributes applied to the custom element.
3. `embed` — the legacy loader script with the JSON config.


- `tvSymbol`: `AAPL → NASDAQ:AAPL` when the exchange is known, otherwise the
  bare ticker; `BTC/USD → COINBASE:BTCUSD`; `PAXG/USD → OANDA:XAUUSD` (gold
  proxy).
- A catalogue entry holds `tag` (Web Component), `embed` (legacy loader), and
  `wc(ctx)` / `frame(ctx)` config builders. The two are separate on purpose: the
  formats disagree on small things (`theme` against `colorTheme`) and one shared
  map renders widgets with the wrong colours.
- Attributes: `true` becomes an empty attribute, `false` disappears, arrays
  become comma lists — HTML presence semantics, which is how their boolean
  options read.
- A Web Component is reconfigured in place: symbol and interval changes are
  attribute writes, so the frame never flashes. A legacy embed is remounted,
  because its config is baked into the script on load.
- Modules are imported once per tag and cached; a failed import is evicted so
  Retry works.
- The container is `position: absolute; inset: 0` with the widget filling it.
  Their sizing guide is explicit that the host element, not the widget, owns the
  size.
- Widget tokens (`--tv-widget-*`) are remapped onto our palette in `styles.css`,
  so a widget sits in the terminal instead of looking pasted on.

## Coverage

39 entries across their nine categories: Charts (4), Watchlists (7), Tickers (7),
Heatmaps (7), Screeners (3), Symbol (6), News (2), Calendars (2), Economics (1).
Legacy pages are separate entries, labelled `· legacy`, because they are separate
widgets with different options — not duplicates to hide.

## Control surface

The surface is **one row**: the widget picker, the attribution, `Options`. There
is no footer and no format switch on the face — a research pane does not spend a
row on configuration.

`Options` opens a **panel over the widget**, not a layout row: it costs the
widget zero height, and at 1080×720 that height is the difference between 245 px
and 278 px of chart. `Escape` closes it; the trigger carries `aria-expanded` and
`aria-controls`. The panel is a grid of fields:

| Scope | Control | Notes |
| --- | --- | --- |
| Panel | Format | `Auto` / `Component` / `Iframe` — configuration, not a decision |
| Every widget | Symbol | Text; empty falls back to the mapped Alpaca symbol |
| Multi-symbol widgets | Symbols | Comma separated; empty falls back to the mapped symbol plus reference names |
| Every widget | Theme, Locale, Transparent | `dark`/`light`, their locale code, background pass-through |
| Charting widgets | Interval | The widget's own code (`1`,`5`,`15`,`60`,`240`,`D`,`W`,`M`), defaulting to what the app's range implies |
| Every widget | Links | `This terminal` or `TradingView` — where a symbol click goes |
| Widget-declared | `options[]` in the catalogue | Style, timezone, heatmap market and grouping, screener market, tape direction and density, technical-analysis mode, calendar importance, and the advanced chart's toggles |
| Panel foot | Copy, Open, Docs, Reset | Actions on the widget, not on the layout |

A widget's options are declared in `catalog.ts`, never inferred: a control the
builder does not read is a lie in the UI, so the list stays short and true.
`buildConfig` applies them last, after the builder's names and the shared
context, with `frameKey` covering the places the two formats spell a name
differently (`hide-side-toolbar` against `hide_side_toolbar`).

`Reset` clears that widget's options and leaves the shared ones alone.

## Copy and open

`Copy` puts the embed snippet for what is on screen on the clipboard, in the
format that is on screen; it reports `Snippet copied` or `Clipboard blocked`,
never a silent no-op. `Open` is the symbol on tradingview.com, `Docs` the
mounted widget's page, and the attribution link sits in the head where it costs
no height.

## Persistence

`ui_state` gains three optional fields, so a relaunch reopens the same widget:

```
tvWidget:  "advanced-chart"        a slug the UI owns
tvFormat:  "auto" | "component" | "frame"
tvOptions: { "theme": "light", "symbol": "NASDAQ:AAPL", ... }
```

`tv_options` is a flat string map on purpose: it needs no migration when a
widget gains a knob, and an unknown key is ignored by `buildConfig`. Rust
sanitises all three as untrusted input — the id must be a slug (≤48 chars,
alphanumeric and `-`), the format must be one of the three, and options are
capped at 24 entries with attribute-shaped keys and control-character-free
values. Tests cover each rejection.

## Symbol clicks drive the terminal

Every Web Component fires `tv-link-open` with a `context.symbol` before it
navigates. The pane listens, and by default turns that click into a real symbol
change: clicking `AAPL` inside a heatmap or a screener sets the terminal's
symbol, so the ticket, positions and the bundled chart all follow.

That is only safe because the mapping is **stricter going in than coming out**.
`alpacaSymbol(tv)` accepts a US venue (`NASDAQ`, `NYSE`, `AMEX`, `ARCA`,
`NYSEARCA`, `BATS`, `OTC`), a crypto venue whose ticker ends in `USD`/`USDT`/
`USDC`, or `OANDA:XAUUSD` for gold. Everything else — an index like `SPX500`, a
future, a foreign listing — returns `null` and the click falls through to the
system browser instead, because forcing an untradable symbol would leave every
pane downstream polling for an asset that does not exist.

`Links → TradingView` turns the adoption off and sends every click to the
browser. Both behaviours are verified by dispatching `tv-link-open` directly:
`NASDAQ:NVDA` switches the terminal to `NVDA`, `SPX500` is ignored, and
`COINBASE:BTCUSD` becomes `BTC/USD`.

## Errors and offline

| State | What the pane shows |
| --- | --- |
| Loading | `loading…`, in the widget's final box |
| Ready | The widget, no chrome around it |
| Component blocked, iframe form exists | Silent fallback to the iframe |
| Offline / blocked / retired asset | `{widget} offline` + `Retry`, one line |
| Format unavailable | The picker falls back to the format the widget publishes |

The app must stay usable with the widget broken: no code path may depend on it
loading, and no app state lives inside it.

## Toggle and persistence

- The chart pane head keeps the two-item control: `Chart | TV`.
- The choice persists in `ui_state` (`chartEngine: "lwc" | "tv"`), default `lwc`.
- The selected widget and format are session state, not persisted: they are
  research config and adding them to the IPC contract buys nothing yet.

## Acceptance

1. With `chartEngine: "lwc"`, no request to TradingView is made.
2. `TV` mounts one widget, and the app's own pulse (price, feed badge) keeps
   updating.
3. The picker lists every category and every widget, and picks mount without a
   reload.
4. `Auto` picks the component where one exists; `Iframe` switches an
   advanced-chart entry to the URL-form iframe and back.
5. When the component host is unreachable, the advanced chart still renders
   through its iframe form and never shows `offline`.
5. `PAXG/USD` maps to `OANDA:XAUUSD`.
6. With networking disabled, the widget shows `offline` and `Chart` still draws.
7. `cargo check --all-targets`, `cargo test`, `npm run typecheck` clean.
8. Screenshots at 1440×900 and 1080×720 with `sh tools/shots/shoot.mjs`.
9. Changing a control reaches the widget: picking `Style → Line` puts `style=2`
   in the iframe URL and remounts it; the option survives a relaunch.
10. The options panel never shrinks the widget: `stage` height is identical with
    it open and closed, and is 278 px at 1080×720.
11. `Copy` puts the snippet on the clipboard or says it could not, and the
    snippet is for the format **on screen**: a component that fell back to its
    iframe copies the iframe embed, not a component tag that may not load.
12. `Escape` closes the options panel.
13. `Open` goes to their canonical symbol page (`/symbols/NASDAQ-AAPL/`), not a
    bare ticker that resolves against their search.
14. A symbol click inside a widget sets the terminal symbol when Alpaca trades
    it, and opens the browser when it does not.
15. The `Interval` control changes the widget's interval without touching the
    app's range.

## Licensing notes

- Lightweight Charts is Apache-2.0, bundled, no attribution required.
- The widgets are governed by TradingView's terms: attribution required, no
  modification of the widget UI, no removal of the logo. That is why the footer
  link is part of the component, not an option.
- We do not proxy, cache or re-serve their data.

## Non-goals

- TradingView Charting Library (the self-hosted paid product).
- Syncing our replay markers into their chart.
- Any TradingView data feeding orders, P/L or the backtest engine.
- A per-widget option editor. Their constructor is the option reference; we ship
  sensible defaults and the symbol/interval/theme that the rest of the app owns.
