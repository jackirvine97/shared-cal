# shared-cal

> Shared cal is a personal project which helps with life admin. Where possible it aims to honour AWS / infrastrcuture best practices - this is in particular true with regard to secrets, AWS permissioning and deployment. However, in places, such as authentication, it does not - this is purely as it is a low-risk project with no sensitive data.

A shared year planner for two: the whole year on one page, on a laptop or a phone.

<p align="center">
  <img src="docs/screenshot-desktop.png" alt="The year view on a laptop: twelve colour-coded months, with multi-day plans drawn as bars" width="100%">
</p>
<p align="center">
  <img src="docs/screenshot-phone.png" alt="The same planner on a phone, one month per row" width="280">
</p>

React + TypeScript, FastAPI on AWS Lambda, DynamoDB, Terraform.

## Run locally

Needs uv, Node (via fnm) and an AWS SSO login. There's no local database; it uses dev's.

```bash
aws sso login --profile shared-cal-dev-admin
./dev.sh   # http://localhost:5173
```

Tests: `uv run pytest` in `backend/`, `npm test` in `frontend/`.

## Logins

> This is a personal convienance project. It does not aim to present a best practice authentication flow.

```bash
cd backend
uv run shared-cal [--env prd] create-user <username> --name <Name> --color '#d4527f'
uv run shared-cal [--env prd] set-password <username>
```

Another program can read the calendar and add events with an API key, sent as the `X-API-Key` header.
When it adds one, it says who for (`POST /api/events?added_by_id=<user>`). It can't change or delete
anything. Making a new key for the same program stops its old one working.

```bash
uv run shared-cal [--env prd] create-api-key <program>
```

New events are posted to a Telegram chat, unless the request adds `post_to_telegram=false`. Save the
bot's token and the chat's ID as SecureStrings in Parameter Store: `/shared-cal-<env>/TELEGRAM_BOT_TOKEN` and `/shared-cal-<env>/TELEGRAM_CHAT_ID`.

## Release

Pushes to `main` deploy dev. To release to prd, tag `main` with the next
[semantic version](https://semver.org), then approve the prd deployment on the run's page:

```bash
git tag -a v1.1.0 -m "Summary" && git push origin v1.1.0
```

## If the site says "Rate exceeded"

A flood of requests tripped the breaker, which switches the app off rather than run up the bill.
Deploy again, or switch it back on directly:

```bash
aws lambda delete-function-concurrency --function-name shared-cal-<env>-api --profile shared-cal-<env>-admin
```
