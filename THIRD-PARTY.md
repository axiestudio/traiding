# Third-party code

Only what ships in the binary is listed. Versions are pinned in `Cargo.lock` and
`ui/package-lock.json`.

| Dependency | Version | Licence | Used for | Modifications |
| --- | --- | --- | --- | --- |
| [`ta`](https://github.com/greyblake/ta-rs) | 0.5.0 | MIT | RSI, MACD, ATR, Bollinger in `src/indicators.rs` | None. Wrapped in a thin adapter that adds warm-up masking only. |
| [`apca`](https://github.com/d-e-s-o/apca) | 0.31.0 | MIT | Alpaca Trading API client | None |
| [`lightweight-charts`](https://github.com/tradingview/lightweight-charts) | 5.x | Apache-2.0 | Candlestick and equity charts | None |
| [`@astryxdesign/core`](https://www.npmjs.com/package/@astryxdesign/core) | 0.7.x | See package | UI components and theme | None |
| [`rusqlite`](https://github.com/rusqlite/rusqlite) | 0.43 | MIT | Bundled SQLite storage | None |
| [`tauri`](https://github.com/tauri-apps/tauri) | 2.x | MIT/Apache-2.0 | Desktop shell and IPC | None |

## TradingView widget

The optional `TV` chart embeds `https://www.tradingview.com/widgetembed/` in an
iframe. It is not bundled and not modified. TradingView's terms require the
attribution link the component renders and forbid altering the widget UI; the spec
is [`specs/06-chart-tradingview.md`](specs/06-chart-tradingview.md).

## Alpaca CLI

`alpacahq/cli` v0.0.15 (Apache-2.0) is fetched at build time and shipped as a
binary resource, unmodified. See [`specs/05-alpaca-cli.md`](specs/05-alpaca-cli.md).

## Portfolio projects consulted, not vendored

The loop's shape (guard → gather → signal → gate → journal, daily-loss halt,
per-symbol cooldown) follows patterns visible in public Alpaca engines such as
`Amir-stu/alpaca-risk-agent` and `sfrbuilds/alpaca-trading-engine`. No code was
copied from them; the implementation is original and the differences are recorded
in [`specs/09-loop-engine.md`](specs/09-loop-engine.md).
