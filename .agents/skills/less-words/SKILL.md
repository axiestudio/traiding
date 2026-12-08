---
name: less-words
description: traiding's copy law for forms and panes. Labels carry their unit, consequences go in a tooltip beside the label, panes start at the first control, and sentences that describe the screen are deleted. Use when writing or reviewing any UI text, adding a helper line, or when a form feels wordy.
---

# less-words — traiding

A control that needs a paragraph is a control that is wrong. Fix the label or the
element; do not explain the screen to the person using it.

Budget, already enforced in `AGENTS.md`: **labels ≤ 2 words, helper text ≤ 12
words.** `copywriting` holds the shipped strings; this skill is the procedure.

## Order of work

1. Make the label carry the fact, then delete the helper line.
2. Put what is left of the consequence in a tooltip beside the label.
3. Keep only what blocks the task inline.
4. Write new copy last, and only if something is still unanswered.

## The label is the explanation

Put the unit in the label and the helper line disappears:

| Not this | This |
|---|---|
| `Qty` + "Number of shares to buy." | `Qty` (the placeholder says `10`) |
| `Fast` + "Fast moving average window in days." | `Fast SMA` |
| `Starting cash` + "Cash available at the first bar." | `Starting cash` |
| `Limit` + "Your order will not fill above this price." | `Limit price` |
| `Range` + "How far back to fetch candles." | `Range` + `1Y` options |

Sentence case, nouns, no colon. An example belongs in the placeholder, not in a
sentence: `AAPL`, `10`, `190.50`.

## Where consequences live

Astryx `Tooltip` on the label's info affordance. One sentence, no full stop needed:

- `Market hours only` beside extended-hours.
- `Buys at the next open` beside a backtest entry rule.
- `Paper account` beside the mode chip rather than a banner.

Never restate something the screen already shows. "Prices update in real time" is a
sentence about the screen; delete it.

## Banned

- Paragraph helper text under an input.
- Empty states longer than one line plus one action: `No runs yet` + `Run backtest`.
- Explaining a table column in the header (`Qty (shares you hold)`).
- Buttons that describe the click instead of the outcome (`Click to submit`).
- Multiple exclamation marks, emoji, "Oops", "Uh oh", "Let's get started".
- Numbers spelled out (`ten trades`) — always digits.

## Check before shipping

```bash
grep -rn "helper\|description=" ui/src/components ui/src/agent | head
```

Every hit must be ≤ 12 words and must add a fact the label cannot carry.
