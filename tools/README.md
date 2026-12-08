# tools

Local developer tools. Nothing here ships; only `fetch-alpaca-cli.sh` produces an
app artifact. See [`specs/07-tooling.md`](../specs/07-tooling.md).

| Tool | Command | Job |
| --- | --- | --- |
| Alpaca CLI fetcher | `sh tools/fetch-alpaca-cli.sh` | Stage the pinned CLI (v0.0.15) into `binaries/` |
| Alpaca CLI shell | `tools/alpaca-cli.sh account get` | Explore the Trading API with repo credentials |
| Context7 | `tools/context7/ctx7 docs /rusqlite/rusqlite --topic "WAL"` | Real library docs from a terminal |
| Screenshots | `node tools/shots/shoot.mjs --mock live --out tmp/shots/a` | 1440×900 + 1080×720 captures over CDP |
| Skill audit | `bun tools/skills/audit.ts .agents/skills` | Frontmatter and activation-cue check |
| Comment strip | `node tools/comments/strip.ts <file>` | Remove comment noise before review |
| UI mock | `tools/ui-mock/mock-tauri.js` | Drive the UI with no keys (installed by `main.tsx` in dev) |

## Alpaca CLI

`fetch-alpaca-cli.sh` downloads the pinned release from
[`alpacahq/cli`](https://github.com/alpacahq/cli), verifies the checksum and stages
it for the bundle. It runs automatically from `npm run dev` and `npm run build`,
and is idempotent — delete `binaries/alpaca` to force a refresh.

`alpaca-cli.sh` runs that same binary with `.env` credentials for hand
exploration. Paper is the default; `--live` is explicit and prints a warning;
destructive groups (`position close-all`, `order cancel-all`, `wallet *`) need
`--confirm-destructive`. The app's own code never calls either script: `src/cli.rs`
runs the binary directly, read-only, from the agent's tools. Trading, streaming
and backtests use the in-process `apca`/`reqwest` client.

The binary ships as a **resource** (`bundle.resources`), not an `externalBin`:
Tauri installs `externalBin` to `/usr/bin`, which would put `alpaca` on the system
`PATH` and shadow any copy the user installed. As a resource it lands in
`usr/lib/traiding/bin/alpaca` and is invisible outside the app.

## Context7

Query [Context7](https://context7.com) instead of guessing an API from memory.

```bash
tools/context7/ctx7 libs rusqlite
tools/context7/ctx7 docs /rusqlite/rusqlite --topic "WAL mode" --tokens 3000
tools/context7/ctx7 "How do I stream a response with Axum?"
```

- `search <query>` / bare `<query>` — find library ids.
- `libs <name>` — shortlist matching libraries.
- `docs <library-id>` — fetch a topic-specific docs slice.
- `--json` prints the raw response for scripts.
- `CONTEXT7_API_KEY` overrides the built-in key.

The API key is hardcoded on purpose for this single-user workspace. Rotate it
before making the file public.

## Screenshots

A green typecheck proves nothing about rendering. Serve the UI with the mock and
capture both sizes from one run:

```bash
npm --prefix ui run dev &
google-chrome --remote-debugging-port=9222 --user-data-dir=/tmp/chrome-shots &
node tools/shots/shoot.mjs --mock live --out tmp/shots/after
node tools/shots/shoot.mjs --mock connect --width 1080 --height 720 --out tmp/shots/connect
```

`--mock live | connect | empty` selects the dev states; `--debug` prints console
errors and the first 400 characters of body text; `--scrollbottom .blotter__body`
scrolls a pane to its end before the shot (useful for content below the fold).
Then look at the images.
