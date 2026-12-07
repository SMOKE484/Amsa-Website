#!/bin/bash
# Runs tests/test-fixes.html in headless Chrome and prints the summary and any failures.
# Usage (from anywhere):  bash tests/run-browser-tests.sh
# Needs: Python 3 (static server) and Google Chrome. Exit code 0 only when every test passes.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-5599}"
CHROME="${CHROME:-/c/Program Files/Google/Chrome/Application/chrome.exe}"
TMP="$(mktemp -d)"

python -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null; rm -rf "$TMP"' EXIT
sleep 1

# A fresh profile each run, so Chrome never serves stale cached modules.
"$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir="$TMP/profile" \
  --virtual-time-budget=60000 --dump-dom "http://127.0.0.1:$PORT/tests/test-fixes.html" \
  2>/dev/null > "$TMP/result.html"

PYTHONIOENCODING=utf-8 python - "$TMP/result.html" <<'PY'
import sys, re, html
s = open(sys.argv[1], encoding="utf-8", errors="replace").read()
m = re.search(r'class="summary[^"]*">([^<]*)', s)
print(m.group(1) if m else "NO SUMMARY: the page did not finish (%d bytes of output)" % len(s))
failed = False
for block in re.split(r'<div class="test ', s)[1:]:
    if not block.startswith("fail"):
        continue
    failed = True
    name = re.search(r'test-name">([^<]*)', block)
    err = re.search(r'test-error">([^<]*)', block)
    print("FAIL", html.unescape(name.group(1)) if name else "?")
    if err:
        print("    ", html.unescape(err.group(1)).strip()[:500])
sys.exit(1 if failed or not m or "passed" not in m.group(1) or "/" in m.group(1) else 0)
PY
