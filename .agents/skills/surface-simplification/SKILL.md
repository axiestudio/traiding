---
name: surface-simplification
description: traiding's simplification contract for panes, tabs and the containers that hold them — one pane, one intent, controls that need no explanatory copy, and the full backend contract kept behind the simple surface. Use when designing or reviewing a pane, tab, flow, form, result block or empty state, when a surface feels crowded or wordy, or when a feature's UI and IPC shape are being designed together.
---

# surface-simplification — traiding

**The pane is simple because the system is not. Complexity moves down, never out.**

A pane is not a place to display a data model. It is one decision a person came to
make, with the controls to make it and the state to trust it. Rust keeps the full
model, the rules and the history; the pane keeps only what that one decision needs.

Where this skill disagrees with `terminal-ui`, `less-words` or `copywriting`,
those win. This skill is the procedure; `terminal-ui` is the construction contract
and `rust` is the interface contract.

## Load first

| Load | Why |
|---|---|
| [`terminal-ui`](../terminal-ui/SKILL.md) | Component, pane-anatomy, row, state and semantic-HTML contract. |
| [`less-words`](../less-words/SKILL.md) + [`copywriting`](../copywriting/SKILL.md) | The copy law and the shipped strings. |
| [`rust`](../rust/SKILL.md) | The IPC contract behind the surface. |
| [`a11y`](../a11y/SKILL.md) | Every control, focus order, names and contrast. |
| [`backtesting`](../backtesting/SKILL.md) | The engine contract when the pane is a backtest. |

## The five laws

### 1. One pane, one intent

A pane exists to finish one job for one actor. A tab is a sub-pane, not a second
product. **Trade** places an order; **Backtest** answers "was this idea good on
this symbol"; **Agent** answers a question about the account. If a proposed control
serves none of those, it belongs somewhere else or nowhere.

### 2. The surface shows the decision, not the model

The Alpaca order has 40 fields. The ticket shows symbol, side, type, quantity,
price, TIF. Everything else is derived in Rust and returned only if the pane acts
on it. A field the pane never displays must not be an input.

### 3. Controls need no explanatory copy

If a control needs a sentence, the control is wrong. Rename it, split it, or move
the consequence into a tooltip. A screen that explains itself is a failed screen,
not a copy problem.

### 4. Keep the whole contract behind the surface

Simplification is about the face, not the engine. The backtest engine keeps fees,
slippage, same-bar rules and full metrics even when the pane shows six numbers.
Never delete a rule to simplify a form; expose it later, correctly.

### 5. Every state, once

A pane defines its loading, empty, partial, error, stale and done states in one
place, not one per control. Two spinners for one request is a defect.

## The pre-flight, for any new pane or control

1. **What is the one action?** Write it as a verb. If there are two, split the pane.
2. **What does the person already know?** Do not restate a price the header shows.
3. **What can be derived instead of asked?** Quantity from notional, benchmark
   from the first close, P/L from entry and last.
4. **What is the worst state?** Load it (no data, network down, stale feed) before
   writing the happy path.
5. **What is the second click?** Destructive or irreversible actions need an
   arming step, and arming needs a visible disarm.
6. **Does it survive 1080×720?** If it needs a modal, it is not a pane.

## Anti-patterns already rejected here

- A wizard for the order ticket. It is a form.
- A backtest results *modal*. It is a block in the rail.
- A "settings" tab for the backtest. Defaults are defaults.
- Explaining the SMA crossover in the pane. The bench has no time for it.
- A loading overlay on the chart. The chart shows the old bars and says `polling`.

## Before you ship

- **Intent test**: can the pane's job be stated in one verb?
- **Input test**: is every input displayed, and every displayed value used?
- **Copy test**: does any control still need a sentence beside it?
- **State test**: are all six states implemented, and are they exclusive?
- **Size test**: does it render at 1080×720 without clipping?
