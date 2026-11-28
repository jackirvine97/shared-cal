# shared-cal

A shared year planner: the whole year on one page, wall-planner style, for two people to plan
together from a laptop or a phone.

<p align="center">
  <img src="docs/screenshot-desktop.png" alt="The year view on a laptop: twelve colour-coded months, with trips and other multi-day plans drawn as bars across the days" width="100%">
</p>
<p align="center">
  <img src="docs/screenshot-phone.png" alt="The same planner on a phone, one month per row" width="280">
</p>
<p align="center"><sub>Demo data: fictional people and plans.</sub></p>

## What it does

- **The whole year at a glance:** every month on one screen in colour-coded blocks. On a phone it's
  one month per row, opening on the current month.
- **Multi-day plans as bars** across the days, like a wall planner. When a day is too full, the extra
  plans show as coloured dots.
- **Quick planning:** click or tap a day to see what's on and add to it. On a laptop, drag across
  days to plan a trip; on a phone, tap the first and last day.
- **Colour-coded categories** that you can rename, recolour, reorder and add to.
  - Deleting a category that's in use asks where its plans should go.
  - A re-tag list files anything left in "Other", one tap per plan or several at once.
- **Who's it for:** a plan can be for both of you or for just one, with a filter to match.
- **Private:** sign-in only, no sign-up page. Accounts are created from the command line.
- **Feels like an app on your phone:** "Add to Home Screen" works out of the box.

| | |
|---|---|
| `frontend/` | React 19 + TypeScript (Vite, TanStack Query), plain CSS |
| `backend/` | FastAPI on AWS Lambda, DynamoDB via boto3, Python 3.13 via pyenv, managed by uv |
| `infra/` | Terraform for AWS: Lambda, DynamoDB, one account per env ([infra/PLAN.md](infra/PLAN.md)) |
| `.github/workflows/` | CI (lint, typecheck, tests, build) and deploys |

## Run it locally

Prereqs: pyenv with Python 3.13.15, [uv](https://docs.astral.sh/uv/), Node LTS via
[fnm](https://github.com/Schniz/fnm) (`frontend/.node-version` pins the version), and the AWS CLI
with an SSO profile for the dev account.

There's no local database. The app runs on your laptop but reads and writes **dev's** DynamoDB
table in AWS, signed in as you:

```bash
aws sso login --profile shared-cal-dev-admin   # once a day
./dev.sh
```

`dev.sh` checks your AWS login, installs dependencies, and starts:

- the app on **http://localhost:5173** (Vite proxies `/api` to the API)
- the API on http://localhost:8000, with interactive docs at http://localhost:8000/api/docs

Sign in with your dev login. `backend/.env` (never committed) names the table and AWS profile.

<details>
<summary>Or run each half by hand</summary>

```bash
cd backend
cp .env.example .env
uv sync
uv run uvicorn shared_cal.main:create_app --factory --reload --port 8000
```

```bash
cd frontend
npm install
npm run dev
```
</details>

## Everyday commands

```bash
# backend/
uv run pytest                        # tests, against an in-memory DynamoDB (moto)
uv run ruff check . && uv run ruff format .
uv run shared-cal init               # default categories, if there are none (deploys run this)
uv run shared-cal create-user <username> --name <Name> --color '#d4527f'
uv run shared-cal set-password <username>
uv run shared-cal --env prd create-user <username>   # same, in prd (shared-cal-prd-admin login)

# frontend/
npm run lint && npm run typecheck && npm test
npm run build
```

## Releasing

Every push to `main` deploys dev. To release a commit that's on `main` to prd, tag it with the next
[semantic version](https://semver.org) (patch for fixes, minor for features, major for changes to
stored data) and push the tag:

```bash
git tag -a v1.1.0 -m "Short summary"
git push origin v1.1.0
```

The run deploys that commit to dev, then opens a GitHub issue, *Deploy v1.1.0 to prd*, and waits up
to an hour. Comment `approve` (or `deny`) on it to continue. Details in
[infra/PLAN.md](infra/PLAN.md#cicd).

## How it fits together

- **Dates** are plain `YYYY-MM-DD` calendar days end to end, and `end_date` is inclusive, so time
  zones can never move a plan to a different day. Times are optional.
- **The year grid** draws six week rows per month. `src/lib/layout.ts` packs each week's plans into
  lanes, and the number of lanes adapts to the row height.
- **Month colours** are all distinct and ordered so neighbouring months always contrast, in every
  layout. A test enforces it.
- **Data** lives in one DynamoDB table per environment. `backend/src/shared_cal/store.py` describes
  the layout: each kind of record (users, sessions, categories, plans) sits in its own partition,
  and a couple of people's plans are small enough to read in one go and filter in Python.
- **Auth** is a server-side session behind an HttpOnly cookie, with argon2 password hashes and a
  lockout after repeated failures. DynamoDB deletes expired sessions by itself. Every API route
  except `/api/health` needs a session.
- **Hosting** is one Lambda per environment, behind its HTTPS function URL. It serves the API
  under `/api` and the built web app for every other path, so there's no CORS and the cookie is
  first-party. Hashed assets are cached for a year; `index.html` is checked on every load.
- **Deploys** (`.github/workflows/deploy.yml`, details in [infra/PLAN.md](infra/PLAN.md)) run in
  two stages. Each push to `main` deploys dev; a release tag (`v1.2.0`) runs through dev first, then waits for
  approval before prd.

## iCloud Drive note

Keep the repo outside iCloud-synced folders (`~/Documents`, `~/Desktop`), for example in
`~/Code/shared-cal`. Inside them, iCloud marks files in `.venv` as hidden, which breaks Python
imports. It also resurrects deleted files and renames dependency folders when it hits sync
conflicts.
