#!/bin/sh
# Run the bundled Alpaca CLI with this repo's credentials.
#
#   tools/alpaca-cli.sh account get
#   tools/alpaca-cli.sh data bars --symbol AAPL --start 2025-01-01 --timeframe 1Day
#   tools/alpaca-cli.sh --live account get
#   tools/alpaca-cli.sh --confirm-destructive position close-all
#
# Developer helper only. The app never calls this; it runs the same pinned
# binary through src/cli.rs with an allow-list and no destructive commands.
# See specs/05-alpaca-cli.md.

set -eu

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
BIN="$ROOT/binaries/alpaca"
LIVE=0
CONFIRM=0

while [ $# -gt 0 ]; do
  case "$1" in
    --live) LIVE=1; shift ;;
    --confirm-destructive) CONFIRM=1; shift ;;
    --) shift; break ;;
    *) break ;;
  esac
done

if [ ! -x "$BIN" ]; then
  echo "alpaca CLI not staged. Run: sh tools/fetch-alpaca-cli.sh" >&2
  exit 2
fi

# Load credentials from the repo .env or the app-config .env, in that order.
# Only these two names are read; nothing else is exported.
if [ -f "$ROOT/.env" ]; then
  KEY="$(sed -n 's/^APCA_API_KEY_ID=//p' "$ROOT/.env" | tail -1)"
  SECRET="$(sed -n 's/^APCA_API_SECRET_KEY=//p' "$ROOT/.env" | tail -1)"
fi
CONFIG_ENV="${XDG_CONFIG_HOME:-$HOME/.config}/traiding/.env"
if [ -z "${KEY:-}" ] && [ -f "$CONFIG_ENV" ]; then
  KEY="$(sed -n 's/^APCA_API_KEY_ID=//p' "$CONFIG_ENV" | tail -1)"
  SECRET="$(sed -n 's/^APCA_API_SECRET_KEY=//p' "$CONFIG_ENV" | tail -1)"
fi

if [ -z "${KEY:-}" ] || [ -z "${SECRET:-}" ]; then
  echo "No Alpaca key found. Connect once in the app, or set APCA_API_KEY_ID and APCA_API_SECRET_KEY." >&2
  exit 2
fi

case "$*" in
  *"position close-all"*|*"order cancel-all"*|*"wallet "*)
    if [ "$CONFIRM" -ne 1 ]; then
      echo "Refusing a destructive command without --confirm-destructive." >&2
      exit 3
    fi
    ;;
esac

if [ "$LIVE" -eq 1 ]; then
  echo "WARNING: live account. This is not paper." >&2
  export ALPACA_LIVE_TRADE=true
fi

ALPACA_API_KEY="$KEY" ALPACA_SECRET_KEY="$SECRET" exec "$BIN" "$@"
