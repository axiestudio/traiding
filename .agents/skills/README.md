# Skills

Load the one that matches the task. Nothing here is optional reading for a task
that touches its area — a green build with the wrong contract is still wrong.

## Repo contracts (authoritative — these win)

| Skill | Load when |
| --- | --- |
| [terminal-ui](terminal-ui/SKILL.md) | Any edit under `ui/src`: pane, row, control, tooltip. Astryx + Lightweight Charts only. |
| [ui](ui/SKILL.md) | Frontend data flow: IPC boundary, polling, chart lifecycle, verification. |
| [rust](rust/SKILL.md) | Any edit under `src/`: commands, session, errors, decimals, IPC naming. |
| [backtesting](backtesting/SKILL.md) | `src/backtest.rs`, strategies, metrics, manual replay, result shape. |
| [loop-engine](loop-engine/SKILL.md) | `src/loop_engine.rs`: tick phases, safety invariants, journal, halt paths. |
| [copywriting](copywriting/SKILL.md) | Any user-facing string. Shipped strings live there. |
| [less-words](less-words/SKILL.md) | Adding a helper line, tooltip or empty state. |
| [surface-simplification](surface-simplification/SKILL.md) | Designing or reviewing a pane, tab or form. |
| [astryx](astryx/SKILL.md) | Astryx setup, theming, mixin/build failures, token list. |

## Design engineering (from studio, adapted)

| Skill | Load when |
| --- | --- |
| [stealth](stealth/SKILL.md) | Posture and decision order. Start here for "make it feel better". |
| [space](space/SKILL.md) | Layout, density, spacing, scroll containers. |
| [type](type/SKILL.md) | Size scale, weights, tabular numerals, mono for data. |
| [surface](surface/SKILL.md) | Borders, elevation, dark-mode surfaces, colour roles. |
| [interaction](interaction/SKILL.md) | Press, hover, focus, drag, latency, feedback. |
| [motion](motion/SKILL.md) | Anything that animates, and why most of it should not. |
| [states](states/SKILL.md) | Loading, empty, partial, error, stale, done for a data region. |
| [components](components/SKILL.md) | New reusable control, state matrix, library choice. |
| [a11y](a11y/SKILL.md) | Keyboard order, names, focus, contrast, live regions. |
| [polish](polish/SKILL.md) | Before a release; the last ten percent checklist. |
| [ux-copy](ux-copy/SKILL.md) | Micro-copy beyond the shipped catalog. |
| [review](review/SKILL.md) | Self-review of a diff before handing it over. |

## Engineering practice

| Skill | Load when |
| --- | --- |
| [test-driven-development](test-driven-development/SKILL.md) | Engine or contract change; write the failing test first. |
| [debugging-and-error-recovery](debugging-and-error-recovery/SKILL.md) | Something renders or returns wrong twice in a row. |
| [performance-optimization](performance-optimization/SKILL.md) | Tick handling, chart redraw, bundle size, SQLite hotspots. |
| [security-and-hardening](security-and-hardening/SKILL.md) | Credentials, IPC surface, sidecar process, CSP changes. |
| [observability-and-instrumentation](observability-and-instrumentation/SKILL.md) | `tracing` spans, stream health, storage warnings. |
| [api-design](api-design/SKILL.md) / [api-and-interface-design](api-and-interface-design/SKILL.md) | Shaping a new IPC request/response or error envelope. |
| [documentation-and-adrs](documentation-and-adrs/SKILL.md) | A decision worth writing down in `memory/decisions.md`. |
| [code-simplification](code-simplification/SKILL.md) | Refactors; deleting a parallel system. |
| [consistency-coordination](consistency-coordination/SKILL.md) | Same change landing in Rust, IPC, types and UI. |
| [mermaid-diagrams](mermaid-diagrams/SKILL.md) | Diagrams in specs and memory pages. |

## Domain

| Skill | Load when |
| --- | --- |
| [alpaca-trading-backtest](alpaca-trading-backtest/SKILL.md) | Running a reproducible backtest through the bundled CLI. |
| [alpaca-trading-paper-trading](alpaca-trading-paper-trading/SKILL.md) | Paper order lifecycle, any SDK. |
| [alpaca-trading-paper-trading-cli](alpaca-trading-paper-trading-cli/SKILL.md) | Paper orders through `binaries/alpaca`. |
| [alpaca-trading-paper-trading-mcp](alpaca-trading-paper-trading-mcp/SKILL.md) | Paper orders through the Alpaca MCP server. |
| [agent-ui](agent-ui/SKILL.md) | The `Agent` pane: assistant-ui elements, tool cards, streaming. |

## Provenance

Ported from `Projects/studio/.agents/skills` on 2026-06 and rewritten for this
repo: `stealth`, `less-words`, `surface-simplification`, and `studio-ui` →
`terminal-ui`. Copied as-is because they contain no repo-specific paths:
`motion interaction type space surface states components a11y polish review
api-design api-and-interface-design test-driven-development
debugging-and-error-recovery performance-optimization security-and-hardening
observability-and-instrumentation documentation-and-adrs code-simplification
consistency-coordination mermaid-diagrams ux-copy agent-ui`.

Deliberately **not** ported, because the domain does not exist here: 3D/model
skills, SEO and programmatic-SEO, mobile design and mobile-feel, booking and
editorial-service skills, Stripe and payment skills, Android, DNS/globe, and the
studio `rule/` + `plans/` trees. `tools/skills/audit.ts` still validates every
skill's frontmatter:

```bash
bun tools/skills/audit.ts .agents/skills
```
