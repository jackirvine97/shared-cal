#!/usr/bin/env bash
# Start the API and the web app for local development. Ctrl-C stops both.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"

# If this repo sits in iCloud Drive (~/Documents, ~/Desktop), keep dependency folders out of it:
# iCloud marks .venv files hidden, which makes Python 3.13 skip the editable-install .pth file.
# - .venv lives in .venv.nosync (iCloud ignores *.nosync) behind a .venv symlink
# - node_modules can't be a symlink (npm replaces it), so it's tagged with File Provider's ignore flag
# Both are harmless outside iCloud. The better fix is keeping code outside iCloud entirely.
venv="$root/backend/.venv"
if [ -d "$venv" ] && [ ! -L "$venv" ]; then rm -rf "$venv"; fi
mkdir -p "$venv.nosync"
[ -L "$venv" ] || ln -s .venv.nosync "$venv"
mkdir -p "$root/frontend/node_modules"
xattr -w 'com.apple.fileprovider.ignore#P' 1 "$root/frontend/node_modules" 2>/dev/null || true

command -v node >/dev/null || { echo "Node not found — install it with fnm (see README)"; exit 1; }

echo "› backend: installing and seeding"
cd "$root/backend"
[ -f .env ] || cp .env.example .env
UV_PROJECT_ENVIRONMENT=.venv.nosync uv sync --quiet
uv run shared-cal seed-demo

echo "› frontend: installing"
cd "$root/frontend"
npm install --silent

trap 'kill 0' EXIT INT TERM

(cd "$root/backend" && uv run uvicorn shared_cal.main:create_app --factory --reload --port 8000) &
(cd "$root/frontend" && npm run dev -- --port 5173 --strictPort) &

echo
echo "  App: http://localhost:5173   (sign in as jack or liv — password in backend/.env.example)"
echo "  API: http://localhost:8000/api/docs"
echo
wait
