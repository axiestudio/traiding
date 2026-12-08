# Specs

Implementation specs for the terminal. Read in order for a fresh session; read
the one that matches the work otherwise.

| Spec | Scope | Status |
| --- | --- | --- |
| [01-realtime.md](01-realtime.md) | IEX quote/trade feed, order-update socket, lifecycle and events | accepted |
| [02-backtesting.md](02-backtesting.md) | Original SMA crossover engine, IPC shape, storage | accepted (engine superseded by 04) |
| [03-desktop-ui.md](03-desktop-ui.md) | Layout, right-rail tabs, feed feedback, responsive acceptance | accepted |
| [04-backtesting-studio.md](04-backtesting-studio.md) | Auto + Manual replay, full metric set, fill model, storage, pane | proposed |
| [05-alpaca-cli.md](05-alpaca-cli.md) | Bundled CLI, reverse-engineered surface, developer wrapper, parity rules | proposed |
| [06-chart-tradingview.md](06-chart-tradingview.md) | Lightweight Charts vs the TradingView widget, CSP, toggle | proposed |
| [07-tooling.md](07-tooling.md) | Ported tools, screenshot harness, skill auditor | accepted |
| [08-watchlist.md](08-watchlist.md) | Pinned symbols, snapshot refresh, the `Watch` tab | accepted |
| [09-loop-engine.md](09-loop-engine.md) | Supervised tick: guard → gather → signal → gate → journal, safety invariants | accepted |
| [10-indicators-and-strategies.md](10-indicators-and-strategies.md) | `ta` indicators, four strategy regimes, ATR sizing, technicals IPC | accepted |
| [11-strategy-screen.md](11-strategy-screen.md) | Score every strategy with an out-of-sample holdout, ranked honestly | accepted |
| [12-backtest-report-and-brackets.md](12-backtest-report-and-brackets.md) | Underwater + monthly curves, report tabs, trade log, bracket orders | accepted |
| [13-price-alerts.md](13-price-alerts.md) | Threshold alerts per symbol, one-shot fire, batched check, toasts | accepted |
| [14-parameter-sweep.md](14-parameter-sweep.md) | Fixed-grid sweep per strategy, ranked by Sharpe, adopt to re-run | accepted |

## Where the contracts live

Prose specs describe intent; the binding contracts are the skills, because that is
what an agent loads before editing code.

| Contract | Skill |
| --- | --- |
| Astryx components, panes, rows, states, copy | [`.agents/skills/terminal-ui`](../.agents/skills/terminal-ui/SKILL.md) |
| IPC boundary, polling, charts, verification | [`.agents/skills/ui`](../.agents/skills/ui/SKILL.md) |
| Tauri commands, errors, decimals, naming | [`.agents/skills/rust`](../.agents/skills/rust/SKILL.md) |
| Backtest engine, metrics, replay | [`.agents/skills/backtesting`](../.agents/skills/backtesting/SKILL.md) |
| Supervised loop, safety invariants, journal | [`.agents/skills/loop-engine`](../.agents/skills/loop-engine/SKILL.md) |
| Indicators, strategy regimes, warm-up | [`.agents/skills/backtesting`](../.agents/skills/backtesting/SKILL.md) |
| Copy law | [`.agents/skills/less-words`](../.agents/skills/less-words/SKILL.md) |

Non-negotiables still apply: one process, no credentials in the webview or SQLite,
camelCase wire names, Astryx props from typings, zero warnings. Alpaca keys persist
only in the app-config `.env` at mode 0600.
