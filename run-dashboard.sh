#!/usr/bin/env bash
# Launches the Claude Team Dashboard from a normal shell so node-pty has access
# to forkpty() — Claude Desktop's sandbox blocks PTY allocation, so the embedded
# terminal only works when the server is started outside that sandbox.
#
# Usage:
#   ./run-dashboard.sh           # interactive account picker, foreground
#   ./run-dashboard.sh --bg      # interactive account picker, background

set -e

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$DIR"
PORT=3001

BG=0
case "${1:-}" in
  --bg)    BG=1 ;;
  "")      ;;
  -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
  *)       echo "unknown arg: $1" >&2; exit 1 ;;
esac

# Enumerate candidate Claude config dirs: primary plus any ~/.claude-* sibling.
LABELS=("primary (~/.claude)")
DIRS=("$HOME/.claude")
for d in "$HOME"/.claude-*; do
  [ -d "$d" ] || continue
  name="$(basename "$d")"
  name="${name#.claude-}"
  LABELS+=("$name (~/.claude-$name)")
  DIRS+=("$d")
done

echo "Pick an account for the Claude CLI the dashboard spawns:"
for i in "${!LABELS[@]}"; do
  printf "  %d) %s\n" $((i+1)) "${LABELS[$i]}"
done
printf "Choice [1]: "
read -r CHOICE
CHOICE="${CHOICE:-1}"
if ! [[ "$CHOICE" =~ ^[0-9]+$ ]] || (( CHOICE < 1 || CHOICE > ${#DIRS[@]} )); then
  echo "invalid choice: $CHOICE" >&2
  exit 1
fi
SELECTED="${DIRS[$((CHOICE-1))]}"

if [ "$SELECTED" = "$HOME/.claude" ]; then
  unset CLAUDE_CONFIG_DIR
  echo "→ using primary account (~/.claude)"
else
  export CLAUDE_CONFIG_DIR="$SELECTED"
  echo "→ using $SELECTED"
fi

cd "$APP_DIR"

# Kill only processes LISTENING on this port (not browser clients connected to it)
EXISTING=$(lsof -ti :"$PORT" -sTCP:LISTEN 2>/dev/null || true)
if [ -n "$EXISTING" ]; then
  echo "→ stopping existing server on port $PORT (pid $EXISTING)"
  kill "$EXISTING" 2>/dev/null || true
  sleep 1
  # Force-kill if still around
  STILL=$(lsof -ti :"$PORT" -sTCP:LISTEN 2>/dev/null || true)
  if [ -n "$STILL" ]; then
    kill -9 "$STILL" 2>/dev/null || true
    sleep 1
  fi
fi

# Make sure deps are installed
if [ ! -d node_modules ]; then
  echo "→ installing dependencies (one-time)"
  npm install
fi

if [ "$BG" = "1" ]; then
  LOG="$APP_DIR/dashboard.log"
  echo "→ starting in background → $LOG"
  nohup node start.js > "$LOG" 2>&1 &
  PID=$!
  disown "$PID" 2>/dev/null || true
  sleep 1
  echo "→ pid $PID, http://localhost:$PORT"
else
  echo "→ starting (Ctrl-C to stop) → http://localhost:$PORT"
  exec node start.js
fi
