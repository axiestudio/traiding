# Chart surfaces: Lightweight Charts and the TradingView embed

Status: proposed.

## Goal

Two chart surfaces, one job each:

| Surface | Job | Engine |
| --- | --- | --- |
| **Chart** (default) | The app's own candles, trades, markers, replay and backtest overlays. Offline-capable, Alpaca data, event-driven. | `lightweight-charts` v5 (open-source, TradingView) |
| **TV chart** (opt-in) | Research depth: 100+ indicators, drawings, crosshair readouts, TradingView's own symbol database. | TradingView's Advanced Chart widget |

The default stays ours. The TradingView widget is a research surface someone turns
on, not a replacement for the chart the app already draws. Reasons: it is a network
dependency, its data is TradingView's (delayed for many symbol/exchange pairs), it
cannot be driven by our tick stream, and it cannot hold replay markers.

## Embed format — choose the iframe, not the loader script

TradingView ships two formats (see their *Widget formats* page): iframe-based, and
web-component/ES-module. For a Tauri webview with a strict CSP we take the
**iframe URL form**, which needs **no third-party script in our document**:

```
https://www.tradingview.com/widgetembed/?symbol=NASDAQ%3AAAPL&interval=D
  &theme=dark&style=1&locale=en&timezone=exchange&hidesidetoolbar=1
  &symboledit=1&saveimage=0&withdateranges=1&hide_legend=0&allow_symbol_change=1
```

The standard snippet (`<script src="https://s3.tradingview.com/external-embedding/
embed-widget-advanced-chart.js">`) is **not** used: it injects a script into our
page, which forces `script-src` to trust a third party and gives the widget DOM
access to the app shell. A single `<iframe>` keeps that boundary.

## CSP change — minimal and explicit

`tauri.conf.json`, `app.security.csp`, gains exactly one directive:

```diff
- "csp": "default-src 'self'; script-src 'self'; …"
+ "csp": "default-src 'self'; script-src 'self'; frame-src https://www.tradingview.com; …"
```

Rules:

- `script-src` stays `'self'`. Nothing third-party executes in the app document.
- No `connect-src` change: the iframe talks to TradingView from its own origin.
- `frame-src` is the only relaxation, and it is one origin.
- If the embed ever needs more than `frame-src`, the answer is "we do not ship it".

## Component contract

`ui/src/components/TvChart.tsx`

- Props: `symbol`, `interval` (`D` default), `theme` (`dark`), `onOpenExternal`.
- A symbol maps to a TradingView symbol: `AAPL → NASDAQ:AAPL` when the exchange is
  known, otherwise the bare ticker; `BTC/USD → COINBASE:BTCUSD`;
  `PAXG/USD → OANDA:XAUUSD` (gold proxy, labelled `Gold`).
  Mapping lives in one function, `tvSymbol(symbol)`, unit-tested.
- The iframe is keyed by `symbol + interval` so a symbol change remounts it; the
  widget does not support a reliable in-iframe symbol change without postMessage,
  and we do not take a postMessage bridge for a research surface.
- `sandbox="allow-scripts allow-same-origin allow-popups"` and
  `referrerpolicy="no-referrer"`.
- Attribution is visible: a `Chart by TradingView` footer link, opened in the
  system browser through `tauri-plugin-opener` (never inside the webview).
- The mounted chart never shares state with `PriceChart`. Switching back to
  `Chart` disposes the iframe.

## Errors and offline

| State | What the pane shows |
| --- | --- |
| Loading | The pane's normal skeleton; no spinner over the iframe |
| Offline / blocked | One line: `Chart offline` + `Open in browser`; the `Chart` tab still works |
| Symbol unmapped | Widget loads the bare ticker; if TradingView cannot resolve it, the offline line shows |
| Rate-limited by TradingView | Same as offline; never a modal |

The app must stay usable with the widget broken: no code path may depend on the
iframe loading, and no app state lives inside it.

## Toggle and persistence

- The chart pane head gains a two-item control: `Chart | TV`.
- The choice persists in `ui_state` (`chartEngine: "lwc" | "tv"`), default `lwc`.
- Keyboard: `Ctrl/Cmd+T` toggles. Copy stays two words.

## Acceptance

1. With `chartEngine: "lwc"`, the app renders as today and no network request to
   TradingView is made (verify in DevTools → Network).
2. Switching to `TV` mounts exactly one iframe from `www.tradingview.com`, and the
   app's own pulse (price, feed badge) keeps updating.
3. Navigating to `PAXG/USD` maps to `OANDA:XAUUSD` and the pane labels it `Gold`.
4. With networking disabled, `TV` shows `Chart offline` and switching back to
   `Chart` restores candles without a restart.
5. `npm run typecheck` clean; screenshots at 1440×900 and 1080×720.
6. `tauri.conf.json` diff contains only `frame-src` and nothing else.

## Licensing notes

- Lightweight Charts is Apache-2.0, bundled, no attribution required (we render it
  ourselves anyway).
- The TradingView widget is governed by TradingView's terms: attribution required,
  no modification of the widget UI, no removal of the logo. That is why the footer
  link is part of the component, not an option.

## Non-goals

- TradingView Charting Library (the self-hosted paid product). If we ever want
  drawings offline, that is a licensing conversation, not a code change.
- Syncing our replay markers into their chart.
- Any TradingView data feeding orders, P/L or the backtest engine.
