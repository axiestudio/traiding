# Developer tooling

Status: accepted.

## Goal

The same short list of tools in every session, so verification is a command and
not a decision. Ported from `Projects/studio` and cut down to what this repo has.

| Tool | Path | Job |
| --- | --- | --- |
| Alpaca CLI fetcher | `tools/fetch-alpaca-cli.sh` | Stage the pinned sidecar (already wired into `npm run dev`/`build`) |
| Alpaca CLI shell | `tools/alpaca-cli.sh` | Explore the Trading API by hand; refuses destructive groups |
| Context7 CLI | `tools/context7/ctx7` | Real library docs before writing an API call |
| UI mock | `tools/ui-mock/mock-tauri.js` | Drive the UI without keys |
| Screenshot harness | `tools/shots/shoot.mjs` | 1440×900 + 1080×720 captures from a CDP Chrome |
| Skill auditor | `tools/skills/audit.ts` | Frontmatter and activation-cue check for `.agents/skills` |
| Comment stripper | `tools/comments/strip.ts` | Remove generated comment noise before review |

Not ported from studio, on purpose: `code-integrity` (its oxlint/knip configs target
a pnpm monorepo), `dev/stack.ts` and `console/` (they serve HTTP apps), `browser/`
and `login/` (cookie-jar automation for web services), `reui`/`stealth` installers
(another component kit), `seo`/`shots/public` (no public site).

## Screenshot harness

The one rule the repo already states: **a green build is not evidence a pane
renders.** The harness exists to make that cheap.

```bash
npm --prefix ui run dev &
google-chrome --remote-debugging-port=9222 --user-data-dir=/tmp/chrome-shots &
node tools/shots/shoot.mjs --mock live --out tmp/shots/after
node tools/shots/shoot.mjs --mock connect --width 1080 --height 720 --out tmp/shots/connect
```

It connects over CDP, so no browser is bundled and no download happens in CI. The
UI must be served by Vite (`:1420`) with `mockTauri` installed; `--mock live`,
`--mock connect` and `--mock empty` select the dev states the UI already supports.

For a single glance, `agent-browser` is fine; for a before/after pair, use the
harness so both sizes come from the same run.

## Skill auditor

```bash
bun tools/skills/audit.ts .agents/skills
```

Fails when a skill has no frontmatter `name`, an unusable description, no
activation cue ("Use when …"), or is missing from `.agents/skills/README.md`.
The three vendored `alpaca-trading-*` skills are known findings; they ship upstream
descriptions and are left untouched.

## Adding a tool

1. One directory per tool under `tools/`, with a header comment stating what it is
   and what it is not.
2. No network by default; not part of `npm run build` unless it produces a shipped
   artifact (only `fetch-alpaca-cli.sh` does).
3. Never prints a secret; read credentials by name from `.env`.
4. Add the row to the table above in the same commit.

## Acceptance

1. Every path in the table exists and runs with `node`/`bun`/`sh` only.
2. `node tools/shots/shoot.mjs --help`-less invocation prints its usage clearly on a
   missing `--out`/`--url`.
3. `bun tools/skills/audit.ts .agents/skills` exits 0 (with the three documented
   findings excluded) after a skill edit.
4. Nothing under `tools/` is imported by `src/` or `ui/src/`.
