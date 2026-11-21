# Our year — Jack & Liv's shared planner

A whole year on one page, wall-planner style, that we can both edit from a laptop or phone.

- Every month visible at once, in colour-coded blocks
- Trips and other multi-day plans drawn as bars across the days
- Click (or tap) any day to see what's on and add to it; drag across days on a laptop to plan a trip
- Colour-coded categories you can rename, recolour and add to
- "Who's it for": both of us, or just Jack or Liv, with a filter to match
- Attach anything to a plan: tickets, PDFs, photos
- Private: only our two logins, no sign-up page

| | |
|---|---|
| `frontend/` | React + TypeScript (Vite, TanStack Query), plain CSS |
| `backend/` | FastAPI, SQLAlchemy 2, Alembic, Python 3.13 via pyenv, managed by uv |
| `infra/` | AWS plan ([infra/PLAN.md](infra/PLAN.md)); Terraform to follow |
| `.github/workflows/` | CI: lint, typecheck, tests (SQLite and Postgres), build |

## Run it locally

Prereqs: pyenv with Python 3.13.15, [uv](https://docs.astral.sh/uv/), and Node LTS via
[fnm](https://github.com/Schniz/fnm) (`frontend/.node-version` pins the version).

```bash
./dev.sh
```

`dev.sh` installs dependencies, creates the local SQLite database with demo data, and starts:

- API on http://localhost:8000 (docs at http://localhost:8000/api/docs)
- App on **http://localhost:5173** (Vite proxies `/api` to the API)

Sign in as `jack` or `liv`. `dev.sh` gives this machine its own random local password: it's
`SHARED_CAL_SEED_PASSWORD` in `backend/.env` (never committed).

<details>
<summary>Or run each half by hand</summary>

```bash
cd backend
cp .env.example .env              # then set SHARED_CAL_SEED_PASSWORD (10+ chars)
uv sync
uv run shared-cal seed-demo          # migrate + demo users and sample plans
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
uv run pytest                        # tests (SQLite)
uv run ruff check . && uv run ruff format .
uv run alembic revision --autogenerate -m "what changed"   # after editing models.py
uv run shared-cal migrate            # apply migrations + default categories
uv run shared-cal create-user liv --name Liv --color '#d4527f'
uv run shared-cal set-password liv

# frontend/
npm run lint && npm run typecheck && npm test
npm run build
```

## How it fits together

- Dates are plain `YYYY-MM-DD` calendar days end to end, and `end_date` is inclusive, so time zones
  can never move a plan to a different day. Times are optional.
- The year grid always draws six week rows per month. `src/lib/layout.ts` packs each week's events
  into lanes, and the number of lanes adapts to the row height. Anything that doesn't fit shows as `+N`.
- Auth is a server-side session behind an HttpOnly cookie, with argon2 password hashes and a lockout
  after repeated failures. All API routes except `/api/health` need a session.
- Attachments go to local disk under `backend/data/uploads`. In AWS they'll go to S3 (see the plan).

## iCloud Drive note

If the repo lives under `~/Documents` or `~/Desktop` with iCloud "Desktop & Documents" sync on,
iCloud marks files inside `.venv` as hidden. Python 3.13 then skips the `.pth` file and
`import shared_cal` fails. It also tries to sync tens of thousands of dependency files.

`dev.sh` works around this by tagging `backend/.venv` and `frontend/node_modules` with macOS's
`com.apple.fileprovider.ignore#P` attribute, which tells iCloud to skip them. The cleaner fix is
to keep code outside iCloud, for example in `~/Code/shared-cal`.
