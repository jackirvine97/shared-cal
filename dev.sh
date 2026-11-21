#!/usr/bin/env bash
# Start the API and the web app for local development. Ctrl-C stops both.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"

command -v node >/dev/null || { echo "Node not found — install it with fnm (see README)"; exit 1; }

# If the repo is inside iCloud Drive (~/Documents, ~/Desktop), tell iCloud to skip the dependency
# folders: it otherwise marks .venv files hidden (Python 3.13 then skips the editable install's
# .pth file) and tries to sync tens of thousands of files. A no-op anywhere else.
icloud_skip() {
  xattr -w 'com.apple.fileprovider.ignore#P' 1 "$1" 2>/dev/null || true
  chflags -R nohidden "$1" 2>/dev/null || true
}

echo "› backend: installing and seeding"
cd "$root/backend"
[ -f .env ] || cp .env.example .env
uv sync --quiet
icloud_skip .venv
uv run shared-cal seed-demo

echo "› frontend: installing"
cd "$root/frontend"
npm install --silent
icloud_skip node_modules

trap 'kill 0' EXIT INT TERM

(cd "$root/backend" && uv run uvicorn shared_cal.main:create_app --factory --reload --port 8000) &
(cd "$root/frontend" && npm run dev -- --port 5173 --strictPort) &

echo
echo "  App: http://localhost:5173   (sign in as jack or liv — password in backend/.env.example)"
echo "  API: http://localhost:8000/api/docs"
echo
wait
