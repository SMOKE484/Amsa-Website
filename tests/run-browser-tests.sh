#!/bin/bash
# Runs tests/test-fixes.html in headless Chrome and prints the summary and any failures.
# Usage (from anywhere):  bash tests/run-browser-tests.sh
# Needs: Python 3 (static server), Node 22+ and Google Chrome. Exit code 0 only when every test passes.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-5599}"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"

python -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT
sleep 1

# Real time, not --virtual-time-budget: see the comment at the top of run-browser-tests.mjs.
node "$ROOT/tests/run-browser-tests.mjs" "http://127.0.0.1:$PORT/tests/test-fixes.html" "$CHROME"
