#!/usr/bin/env bash
# Regenerate docs/screenshot-*.png from a throwaway demo calendar (fictional people and plans).
# Runs its own API (:8001) and web app (:5174), so it never touches your local data.
# Needs Google Chrome; set CHROME=/path/to/chrome to use another Chromium.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
pids=()
cleanup() {
  for pid in ${pids[@]+"${pids[@]}"}; do kill "$pid" 2>/dev/null || true; done
  rm -rf "$tmp"
}
trap cleanup EXIT

password="$(openssl rand -hex 12)"
db="sqlite:///$tmp/demo.db"

echo "› building demo calendar"
(cd "$root/backend" && uv run --quiet python "$root/scripts/screenshot/demo_data.py" "$db" "$password")

echo "› starting demo API and web app"
(cd "$root/backend" && SHARED_CAL_DATABASE_URL="$db" SHARED_CAL_ENV=local \
  exec .venv/bin/uvicorn shared_cal.main:create_app --factory --port 8001 --log-level warning) &
pids+=($!)
(cd "$root/frontend" && API_PORT=8001 \
  exec node node_modules/vite/bin/vite.js --port 5174 --strictPort --logLevel warn) &
pids+=($!)

for url in http://127.0.0.1:8001/api/health http://127.0.0.1:5174/; do
  for _ in $(seq 1 100); do curl -fs "$url" -o /dev/null && break; sleep 0.2; done
done

echo "› capturing"
mkdir -p "$root/docs"
DEMO_PASSWORD="$password" node "$root/scripts/screenshot/capture.mjs" http://localhost:5174 "$root/docs"
