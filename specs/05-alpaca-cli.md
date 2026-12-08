# Alpaca CLI and reverse-engineering track

Status: proposed. Extends the sidecar rules in [01-realtime.md](01-realtime.md).

## Goal

Keep one authoritative, inspectable surface for "what the Trading API can do",
without turning the desktop app into a wrapper around a subprocess.

Three layers, in this order of authority:

| Layer | Role | Authority |
| --- | --- | --- |
| `apca` crate + in-process `reqwest` (`src/commands.rs`, `src/crypto.rs`) | Every live request the app makes | **Authoritative** |
| Bundled `alpaca` CLI (`binaries/alpaca`, `src/cli.rs`) | Agent tools, diagnostics, manual exploration | Read-only sidecar |
| `tools/alpaca-cli.sh` (this spec) | Developer shell helper, same binary | Dev only |

The app's trading path never shells out. If the CLI is missing, trading, streaming
and backtests still work; only the agent's CLI-backed helpers disappear.

## Upstream

- Repository: <https://github.com/alpacahq/cli> — Apache-2.0, Go, ~3 MB.
- Pinned version: **v0.0.15** in `tools/fetch-alpaca-cli.sh`.
- Release assets are `linux_amd64` / `linux_arm64`; the script verifies the release
  checksum before staging.
- Ships as a Tauri **resource** at `usr/lib/traiding/bin/alpaca`, never as an
  `externalBin`, so it cannot shadow a user's `alpaca` on `PATH`.

Refresh rule: bump `VERSION` only after diffing the release notes for breaking
flags, because `src/cli.rs` builds commands by string. A breaking change is a
code change, not a silent upgrade.

## What we reverse-engineer, and what we do not

Reverse-engineering here means **reading the CLI's declared surface**, not
disassembling the binary. Three sources, cheapest first:

1. `alpaca --help` and `alpaca <group> <cmd> --help` — the command tree and flags.
2. `alpaca spec-check` and the generated JSON schemas in the release — the
   request/response shapes, which mirror the OpenAPI spec.
3. `tools/alpaca-openapi.sh` — pulls the published OpenAPI document for a given
   API group so a new field can be typed in Rust before anything is written.

Never: decompile, patch, or redistribute a modified binary. The binary stays
unmodified and pinned.

## Developer helper

`tools/alpaca-cli.sh` runs the bundled binary with the repo's credentials, so a
new endpoint can be tried from a terminal before it becomes a command:

```bash
tools/alpaca-cli.sh account get
tools/alpaca-cli.sh data bars --symbol AAPL --start 2025-01-01 --timeframe 1Day --jq '.[0]'
tools/alpaca-cli.sh order submit --symbol AAPL --side buy --qty 1 --type market --dry-run
```

Rules, enforced by the script:

- Credentials come from `.env` (`APCA_API_KEY_ID`, `APCA_API_SECRET_KEY`) or the
  app-config `.env`; they are exported into the child only, never echoed.
- Paper is the default. `--live` must be passed explicitly and prints a warning.
- `--dry-run` maps to the CLI's preview where a command supports it; destructive
  groups (`position close-all`, `order cancel-all`, `wallet *`) refuse to run from
  this wrapper without `--confirm-destructive`.
- Output is JSON by default so it can be piped into `--jq` or `tools/…`.

## Parity contract

Every capability the agent is offered through `src/cli.rs` must satisfy:

1. **Read-only.** No `create`, `submit`, `cancel`, `close`, `replace`, `wallet`,
   `transfer` from the agent. Trading decisions come from the ticket, where the
   user sees the price and confirms.
2. **Bounded.** 20 s timeout, 64 KiB output cap, arguments built from a fixed
   allow-list of symbols/date filters — never from free-form model text.
3. **Secret-free.** The child receives credentials by environment; nothing is
   logged, returned or persisted by `cli.rs`.
4. **Optional.** A missing binary yields a typed `CliError::Missing` that the
   agent sees as one sentence, not a stack trace.

## Acceptance

1. `sh tools/fetch-alpaca-cli.sh` stages a binary whose `--version` is v0.0.15 and
   whose checksum matches the release.
2. With no keys set, every `tools/alpaca-cli.sh` call fails with one sentence and
   exit code 2.
3. `tools/alpaca-cli.sh account get` returns JSON for a paper key and never prints
   the secret.
4. From the app, an agent CLI tool answers while a live session runs, and a
   missing binary degrades to a sentence.
5. `cargo test` still passes with `binaries/` deleted (CLI absence is not fatal).

## Non-goals

- Making the CLI the app's transport.
- OAuth profile login from inside the app; the app's own connect dialog owns keys.
- Bundling the CLI for macOS/Windows before those targets exist.
