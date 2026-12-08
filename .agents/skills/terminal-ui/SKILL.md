---
name: terminal-ui
description: The Astryx construction contract for traiding's frontend (ui/src). Load before writing or editing any pane, row, control, tooltip or copy. Enforces Astryx as the only control kit, Lightweight Charts v5 as the only chart engine, single-line rows, the copy law, semantic HTML, and the one-stylesheet rule.
---

# terminal-ui — the construction contract

Applies to every user-facing surface in `ui/src`. This skill is the short form an
agent loads before touching a screen. The `astryx` skill holds the real props from
`node_modules/@astryxdesign/core/dist/*.d.ts`; `ui` holds the data-flow contract.

## Non-negotiables

1. **Astryx is the only control kit.** Import per component:
   `import { Button } from '@astryxdesign/core/Button'`. Before using a prop, read
   its declaration in `ui/node_modules/@astryxdesign/core/dist/`. Never guess.
2. **Lightweight Charts v5 is the only chart engine.** `addSeries(CandlestickSeries,
   …)`, not `addCandlestickSeries`. Never build a chart from SVG or divs.
3. **No second icon set.** Astryx icons; an icon-only control carries a label.
4. **Fewer words, more hierarchy.** Label carries the unit; a consequence is one
   `Tooltip` beside the label; a sentence about the screen is a defect. Read
   `less-words`. Labels ≤ 2 words, helper text ≤ 12 words.
5. **Tokens only.** Colour comes from Astryx and `ui/src/styles.css`
   (`--up`, `--down`, `--flat`, `--mono`, `--hairline`). No new hex literal that
   duplicates a token.
6. **One stylesheet.** `ui/src/styles.css` is imported once from `main.tsx`. No
   per-component CSS files, no `<link>`, no inline `<style>`.

## Pane anatomy

- A pane starts with a one-row head: what it is on the left, the symbol or range
  chip on the right. No paragraph under a head.
- One primary action per pane. Secondary actions are icon buttons with labels.
- Measured numbers sit in a compact metric row of label/value pairs, values
  tabular and right-aligned.
- The right rail stacks three panes (`Trade | Backtest | Agent`) in the same
  column; all stay mounted so switching tabs never discards ticket state or a
  finished backtest.

## Rows

- **One line per item**: label, value or control, action. Never `flex-col`.
- **Density**: blotter and trade rows 28–32 px; inputs 32 px; group spacing
  16 px between fields, 24 px between sections.
- **No nested rows.** Detail belongs in a tooltip or the pane below.
- **One action per row.** Cancel is the only row action; Close arms on first
  click and sends on the second, disarming after 4 s.
- **Numbers tabular and right-aligned. Text left-aligned.** One height, one
  baseline per row.
- **Truncate, don't wrap.** A long symbol or label truncates with a tooltip.

## Controls and semantic HTML

- A control is a real control. `<div onClick>` is a bug: use `Button`,
  `IconButton`, `Link`, or the kit's item primitive.
- A link that navigates is an `<a>`; an action is a `<button>`.
- Icon-only controls need an accessible name that says what it does.
- Forms: label + control + error, inline. No placeholder-as-label.
- Overlays: Astryx `Dialog` for the connect dialog and nothing else. Trading
  surfaces are never modal.
- Landmarks: the shell owns `<header>` and `<main>`; a pane does not add another.

## States

Every data region defines all six states before it is done:

| State | traiding |
|---|---|
| Loading, first time | skeleton in the final layout, 3–5 rows |
| Loading, again | keep the data, quiet indicator in the pane head |
| Empty | one line + one action (`No runs yet` + `Run backtest`) |
| Partial | what we have, plus an explicit edge (`open` position) |
| Error | one sentence, inline, with the retry on the control itself |
| Stale / offline | the data, marked (`polling` / `offline` in the quote strip) |

- A spinner belongs on the button that caused the wait, never over the pane body.
- An error says what happened and what to do, one sentence. Never a Rust `Debug`
  dump, never raw JSON.

## Chart contract

- Candlesticks with volume in a 72 px lower pane; crosshair legend with OHLCV.
- Fit content only when the bar window signature changes (first time, last time,
  length) — never on a tick.
- Re-apply the volume pane height after resize (see `memory/gotchas.md` 12).
- `chart.remove()` on unmount, or the ResizeObserver leaks across HMR.
- When a TradingView widget is mounted instead, it lives in its own subcomponent
  and never shares state with the Lightweight chart.

## Before you ship

- **Scan test**: understood in three seconds without reading every line?
- **Row test**: does any row wrap, or contain another row?
- **Copy test**: remove one word from every label; keep it removed if the meaning
  survives.
- **Control test**: any raw `<button>`, `<input>`, `<select>` where Astryx has the
  component?
- **Number test**: are all prices, quantities and P/L tabular?
- **Render test**: screenshot at 1440×900 and 1080×720 with
  `sh tools/shots/shoot.mjs`, and look at the image. A green typecheck is not
  evidence the pane renders.
