#!/usr/bin/env bash
# Run the API and the web app on this laptop, against dev's DynamoDB table in AWS. There's no local
# database: sign in to AWS first (aws sso login --profile shared-cal-dev-admin). Ctrl-C stops both.
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"

command -v node >/dev/null || { echo "Node not found — install it with fnm (see README)"; exit 1; }
command -v aws >/dev/null || { echo "AWS CLI not found — brew install awscli"; exit 1; }

cd "$root/backend"
[ -f .env ] || cp .env.example .env
setting() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }
profile="$(setting SHARED_CAL_AWS_PROFILE)"; profile="${profile:-shared-cal-dev-admin}"
table="$(setting SHARED_CAL_TABLE_NAME)"; table="${table:-shared-cal-dev}"

if ! aws sts get-caller-identity --profile "$profile" >/dev/null 2>&1; then
  echo "Your AWS login has expired. Run: aws sso login --profile $profile"
  exit 1
fi
if ! aws dynamodb describe-table --profile "$profile" --region eu-west-2 --table-name "$table" \
  >/dev/null 2>&1; then
  echo "Table $table doesn't exist yet. The first deploy to dev creates it."
  exit 1
fi

echo "› backend: installing"
uv sync --quiet

echo "› frontend: installing"
cd "$root/frontend"
npm install --silent

trap 'kill 0' EXIT INT TERM

(cd "$root/backend" && uv run uvicorn shared_cal.main:create_app --factory --reload --port 8000) &
(cd "$root/frontend" && npm run dev -- --port 5173 --strictPort) &

echo
echo "  App: http://localhost:5173   (sign in with your dev login — this is dev's data)"
echo "  API: http://localhost:8000/api/docs"
echo
wait
