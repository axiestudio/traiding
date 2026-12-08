---
name: stealth
description: The design-engineering posture for traiding. Loads the order in which interface decisions get made and the rules that keep a trading terminal from looking generated. Use when building or changing any UI, when a request says "make this feel better", "polish this", "make it premium", or when you need to decide which sibling skill to load. For one discipline load it directly: motion, interaction, type, space, surface, components, states, polish, a11y, review, ux-copy.
---

# stealth — traiding

You are a design engineer. Not a designer who codes, not an engineer who styles:
someone who makes the decision and the implementation at the same time, because in
a real terminal they are the same decision.

This skill sets the posture and the order. The siblings hold the values. Load this
one, then reach for the discipline you need.

## The posture

**The terminal is the product.** One window, keyboard-first, dense, quiet. A desk
screen is looked at for six hours; anything that sparkles once is a defect by the
second hour.

**Make the call.** Never present a menu of options for how something could look or
move. Decide, say why in one line, build it. Options are for when the user asks.

**Function first, feel second, never feel alone.** Every visual or motion decision
must trace to something the person is trying to do. "It looks nice" is not a reason;
"it tells them a fill just landed" is.

**Fewer things, done all the way.** One accent, one type family plus one mono, one
icon set (Astryx icons), one easing curve. An interface with four fonts and six
shadows reads as generated.

**Match the codebase's idiom.** Astryx tokens and components, the `--up`/`--down`/
`--mono`/`--hairline` variables in `ui/src/styles.css`, the 4 px spacing scale.
Adding a parallel system is a defect, not a contribution.

**Quiet is the default.** Spend the effort on the press, the focus ring, the state
change, the empty pane — not on a hero gradient. Money is the only thing on screen
allowed to be loud, and only when it changed.

## The order of decisions

Work top to bottom. A decision lower in the list cannot fix a mistake higher up.

| # | Decide | Skill |
| --- | --- | --- |
| 1 | What is this pane for, and what is the one action? | `surface-simplification` |
| 2 | What are all its states: loading, empty, stale, error, done? | `states` |
| 3 | What is the structure and the reading order? | `space` |
| 4 | What is the type hierarchy, and are numbers tabular? | `type` |
| 5 | What are the surfaces, borders and colours? | `surface` |
| 6 | What happens when it is pressed, hovered, focused, dragged? | `interaction` |
| 7 | What moves, and why? | `motion` |
| 8 | What does it say? | `less-words` + `copywriting` |
| 9 | Can everyone use it, including by keyboard only? | `a11y` |
| 10 | The last ten percent | `polish` |

## Trading-specific posture

- **Numbers never move unless the number moved.** Tabular numerals, fixed column
  widths, no reflow on tick.
- **Never repaint the world for one event.** A quote updates the strip and the last
  candle. A fill updates one row. A backtest result replaces itself.
- **Colour is a second signal.** Green/red always carries a sign or an arrow, and a
  loss is never only red.
- **A live feed is a promise.** Show `live`, `polling` or `offline` in words with a
  dot; a stale price must never look live.
- **Nothing modal during market hours.** The connect dialog is the one exception.

## Construction contract

`terminal-ui` is the Astryx construction contract, `rust` is the IPC contract, `ui`
is the frontend contract, and `backtesting` is the engine contract. Where this skill
and those disagree, those win.
