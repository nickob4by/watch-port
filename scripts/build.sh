#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BLOOD="$(command -v blood || true)"
if [[ -z "$BLOOD" ]]; then
    BLOOD="$HOME/.blood/bin/blood"
fi
if [[ ! -x "$BLOOD" ]]; then
    echo "Error: blood compiler not found in PATH or $HOME/.blood/bin/blood" >&2
    exit 1
fi

echo "Checking JavaScript syntax..."
node --check "$ROOT/blood-server/static/app.js"

echo "Validating vercel.json..."
python3 -m json.tool "$ROOT/vercel.json" > /dev/null

echo "Checking, linting, testing, and building Blood server..."
cd "$ROOT/blood-server"
"$BLOOD" check
"$BLOOD" lint main.blood
"$BLOOD" test
"$BLOOD" build watch_port.main -o watch-port-server.new --release
./watch-port-server.new --export dist
chmod 644 dist/index.html dist/api/watches.json
mv watch-port-server.new watch-port-server

echo "Build and export complete."
