# Infra plan — shared-cal on AWS

Status: **Live in dev and prd (`v1.0.0`), deployed by the pipeline.** Decided: **DynamoDB** (Aurora DSQL was the first choice, but AWS refuses to create
DSQL clusters on these new accounts; see [Why DynamoDB](#why-dynamodb)), region **London
(`eu-west-2`)**, **no CloudFront for now** (AWS won't create distributions on these accounts until
they're verified; see [Why no CloudFront](#why-no-cloudfront)), so **no custom domain** (Lambda's
own URLs), **separate AWS accounts for dev and prd** with **SSO logins**, **no local database** (local dev runs against dev's table), repo stays
**private until prd is live**, then goes **public** with secrets kept out of it (see
[Public repo, no secrets](#public-repo-no-secrets)).

## TL;DR

| | Choice |
|---|---|
| Accounts | **AWS Organizations.** Your existing account only manages billing and SSO; dev and prd each get their own new account (`shared-cal-dev`, `shared-cal-prd`) |
| People access | **IAM Identity Center (SSO):** `aws sso login --profile shared-cal-dev-admin`. No access keys anywhere |
| Local dev | API and web app run on your laptop against **dev's DynamoDB table**. No local database |
| Hosting | **One AWS Lambda** per env (Python 3.13, arm64) behind its HTTPS **function URL**. FastAPI answers `/api/*`; every other path gets the React build, which ships inside the same zip |
| Database | **DynamoDB**, one on-demand table per env (`shared-cal-dev`, `shared-cal-prd`) — serverless, IAM auth, no passwords |
| Network | **No VPC.** DynamoDB is an AWS API reached with IAM credentials, so Lambda runs outside a VPC — no NAT, no subnets, no endpoints |
| Addresses | Lambda's own HTTPS URLs, e.g. `https://abc123….lambda-url.eu-west-2.on.aws` (one per env). No domain to buy |
| Auth | The app's own login (already built): argon2 passwords, HttpOnly session cookie, lockout. No sign-up page |
| IaC | Terraform in the ecs-deepagent style: `bootstrap/`, `account/`, `app/` roots, `main.tf` + `variables.tf`, no modules |
| CI/CD | GitHub Actions with OIDC into each account (no AWS keys or secrets in GitHub). PRs into a protected `main` → auto-deploy **dev** → **prd** on a version tag, enforced by AWS IAM |
| Cost | **≈ $0/month**: everything sits in always-free allowances |

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>phone / laptop]

  subgraph "per env, each in its own AWS account (dev, prd) — eu-west-2"
    L["Lambda function URL<br/>shared-cal-ENV-api<br/>/api/* → FastAPI · else → web build"]
    DB[(DynamoDB<br/>shared-cal-ENV)]
  end

  B -->|HTTPS| L
  L -->|"IAM, HTTPS"| DB
```

Everything sits on one origin per env (the function URL), so there's no CORS, and the session
cookie is a plain first-party `Secure; HttpOnly; SameSite=Lax` cookie scoped to that hostname.

### Why no CloudFront

The plan had CloudFront in front, serving the web build from S3 and passing `/api/*` to the
Lambda. AWS refuses to create distributions on these new accounts (*"Your account must be verified
before you can add new CloudFront resources"*; only a support case lifts it), so the Lambda serves
the web app itself (`backend/src/shared_cal/web.py`):

- **What's the same:** one HTTPS origin, the same cookie, the same cache rules (hashed
  `/assets/*` for a year, everything else `no-cache`), deep links like `/settings` get the app.
- **What's lost:** edge caching (the browser cache does that job for two people), a custom domain
  (function URLs can't have one), and compression at the edge (the app gzips instead).
- **Cost:** each page load is a handful of Lambda calls, well inside the free allowance. New
  accounts allow 10 at once, plenty for two people.
- **Floods and bills:** AWS has no spending cap, so a CloudWatch alarm watches the API's request
  count. Over 1,500 requests in 5 minutes (a page load is ~15), it runs a small breaker Lambda that
  sets the API's concurrency to 0, and every request is turned away unbilled. A deploy, or
  `aws lambda delete-function-concurrency --function-name shared-cal-<env>-api`, switches it back
  on. Until then the site answers *Rate exceeded*. Below the trip point, the most a steady trickle
  can cost is a few dollars a month; the 10-at-once Lambda limit caps it too.
- **Putting CloudFront back** later is additive: a distribution with the function URL as its only
  origin, plus a custom domain if wanted. No app changes.

## AWS accounts and access

Three accounts in one AWS Organization. Accounts, Organizations and IAM Identity Center are free; you
pay only for what runs in them, and one budget alert in the management account covers all three.

| Account | Holds |
|---|---|
| **management** (your existing account) | Billing, the Organization, IAM Identity Center, the budget alert. No app resources |
| **shared-cal-dev** | Everything for dev |
| **shared-cal-prd** | Everything for prd |

**Why separate accounts:** an account is AWS's hard security boundary. Your laptop now holds dev
credentials every day. With separate accounts, those credentials simply can't reach prd, rather than
relying on carefully scoped IAM policies inside one account. Each env also gets its own costs on the
bill and its own service limits.

**People** sign in through IAM Identity Center, never with access keys:

- One Identity Center user (you) with the `AdministratorAccess` permission set on both app accounts.
  Session length 12 hours, so one login lasts the working day.
- Two profiles in `~/.aws/config`: `shared-cal-dev-admin` (daily) and `shared-cal-prd-admin`
  (one-offs, like creating logins).
- `aws sso login --profile shared-cal-dev-admin` once a day. The CLI, Terraform and the app all pick
  it up through `AWS_PROFILE`.

**CI** never uses SSO. GitHub Actions assumes a role in each account through OIDC (see
[CI/CD](#cicd)).

## Local development

There's no local database. `./dev.sh` runs the API and the web app on your laptop, and the API reads
and writes **dev's** DynamoDB table in AWS using your SSO login:

```bash
aws sso login --profile shared-cal-dev-admin   # once a day
./dev.sh                                       # http://localhost:5173, with dev's data
```

- `backend/.env` holds `SHARED_CAL_AWS_PROFILE=shared-cal-dev-admin` and
  `SHARED_CAL_TABLE_NAME=shared-cal-dev`. Nothing secret: credentials come from the SSO login.
- You sign in with your dev login and see the same data as the dev site. Prd is never touched.
- There are no migrations. If the shape of stored data changes, the code reads old and new shapes,
  or a one-off script rewrites the items.
- If the SSO login has expired, `dev.sh` says so and tells you to run `aws sso login`. It also
  stops with a clear message until the first deploy has created dev's table.

### Tests

- `uv run pytest` runs against **moto**, an in-memory stand-in for DynamoDB inside the test
  process: nothing to install or run, no AWS access, the same locally and in CI.
- Real DynamoDB is exercised by local dev and by every dev deploy (`shared-cal init` plus a smoke
  test) before prd can be touched.

## Why DynamoDB

The first choice was **Aurora DSQL** (serverless Postgres). AWS refused `CreateCluster` on both new
accounts, in every region, with "Aurora DSQL can't create the cluster. Contact AWS Support", even
with an admin role, default quotas and a valid card. Rather than wait on Support:

- **Cost:** on-demand tables cost nothing while idle. At this app's size reads and writes are cents
  a year, storage sits inside the 25 GB free allowance, and point-in-time backups cost fractions of
  a cent.
- **No VPC, no passwords, no wake-up delay:** it's an AWS API reached with the caller's IAM
  credentials (the Lambda's role, your SSO login), and it answers instantly even after days idle.
- **No ops:** no connections, pools, database users or grants, and no migrations to run on deploy.
- **The trade-off:** it isn't SQL. Ad-hoc queries are limited (the console's PartiQL covers simple
  ones), and bulk changes (re-tagging, moving a deleted category's plans) run in batches rather
  than as one all-or-nothing transaction; rerunning one that stopped partway finishes it.

### How the data fits

One table per env, keys `pk` / `sk`, laid out in `backend/src/shared_cal/store.py`:

| `pk` | `sk` | Holds |
|---|---|---|
| `COUNTER` | `users` / `categories` / `events` | The last id handed out, so ids stay small numbers the frontend already uses |
| `USER` | zero-padded id | A login |
| `USERNAME` | the username | Username → id; written in the same transaction as the user, so usernames stay unique |
| `SESSION` | SHA-256 of the cookie token | A signed-in browser. TTL on `expires_ttl` deletes it after expiry |
| `CATEGORY` | zero-padded id | A category |
| `EVENT` | zero-padded id | A plan |

Each kind sits in one partition. Two people make a few hundred items at most, so listing a kind is a
single Query and filtering (the year window, "Other", per-category counts) happens in Python. No
secondary indexes are needed.

### Edge details that would bite otherwise

- **The function URL is public** (`authorization_type = "NONE"`): browsers can't sign requests
  with IAM. The app's own login guards everything except `/api/health`.
- **Page routes vs missing files:** a path with no file extension (`/settings`) gets `index.html`;
  a missing file (`/old-icon.png`) and any unknown `/api/*` path get a real 404.
- **Binary and gzip responses** travel base64-encoded through the function URL; Mangum handles it,
  and a test feeds the handler real function-URL events to prove it.

## Addresses (no custom domain)

Each environment gets its function URL, e.g. `https://abc123….lambda-url.eu-west-2.on.aws`.
Terraform outputs it, and the deploy workflow prints it in the run summary. On a phone, open the
prd URL and use **Add to Home Screen**; the app already ships a web manifest and icon, so it opens
like an app and nobody needs to remember the URL.

A custom domain needs CloudFront (or API Gateway) in front, so it waits for account verification.

## What lives where

Dev and prd are in different accounts, so nothing is shared between them. Each app account gets the
same three Terraform roots:

| Root | Creates, in each app account |
|---|---|
| `infra/bootstrap` (laptop-only) | Terraform state bucket `shared-cal-<env>-tf-state`, which also holds bootstrap's own state |
| `infra/account` | Build artifacts bucket, GitHub OIDC provider, the CI roles (`plan`, `deploy`) |
| `infra/app` | DynamoDB table `shared-cal-<env>` (point-in-time recovery; deletion protection on for prd), Lambda `shared-cal-<env>-api` (API + web app) + function URL + IAM role, the flood alarm and breaker Lambda, CloudWatch log groups (30-day retention) |

The management account has no Terraform. Its few settings (Organization, Identity Center, budget)
are made once in the console.

## Terraform layout (ecs-deepagent style)

```
infra/
  PLAN.md
  bootstrap/        # state bucket; its own state lives inside it. Laptop-only.
    main.tf
    variables.tf
    envs/
      dev.tfvars
      dev.s3.tfbackend
      prd.tfvars
      prd.s3.tfbackend
  account/          # artifacts bucket, GitHub OIDC provider, CI roles
    main.tf
    variables.tf
    outputs.tf
    envs/
      dev.tfvars
      dev.s3.tfbackend
      prd.tfvars
      prd.s3.tfbackend
  app/              # everything the app runs on
    main.tf
    variables.tf
    outputs.tf
    envs/
      dev.tfvars
      dev.s3.tfbackend
      prd.tfvars
      prd.s3.tfbackend
```

**Kept from ecs-deepagent:**
- A separate `bootstrap` root creates the versioned, encrypted, private state bucket. Every root
  uses `backend "s3"` with `use_lockfile = true` and `encrypt = true`.
- `main.tf` + `variables.tf` per root, **no modules**, and `# ── Section ───` banners.
- A `#` comment on each non-obvious resource saying *why* it exists.
- `hashicorp/aws` pinned with `~>`, and `provider "aws" { region = var.aws_region }`.
- snake_case role-based identifiers, kebab-case AWS names, inline `jsonencode` policies.

**Changed, and why:**
- **Environments:** `-var-file=envs/<env>.tfvars` plus a partial backend config
  (`terraform init -backend-config=envs/<env>.s3.tfbackend`) pointing at the state bucket in that
  env's account. One copy of the code, two accounts, two isolated states. Mixing up the env and the
  login fails at `init`, because a dev login can't read the prd state bucket. AWS names interpolate
  the env: `"shared-cal-${var.env}-api"`.
- **Provider `~> 6.0`**, the current major.
- **`outputs.tf`** for what the workflows need: the app's URL, function name and table name.
- **Bootstrap keeps its own state in the bucket it creates**, so no state lives only on a laptop.
  The very first run in an account uses a git-ignored `local_override.tf` (the bucket doesn't
  exist yet), then `terraform init -migrate-state` moves that state into the new bucket. The steps
  are at the top of `bootstrap/main.tf`. It stays laptop-only, never CI.

The code itself is in `infra/bootstrap`, `infra/account` and `infra/app`; each `main.tf` starts
with the commands to run it by hand.

## CI/CD

GitHub Actions, OIDC into AWS (no stored keys). Deploys are **one pipeline run with two stages,
dev then prd**. Every run goes through dev; prd only runs for a release tag, after an approval.

```mermaid
flowchart LR
  PR[Pull request from a branch] --> CI["ci.yml<br/>lint · typecheck · tests · build"]
  PR --> PLAN["infra.yml<br/>fmt · validate · tflint · plan dev+prd"]

  subgraph RUN["deploy.yml — one run"]
    direction LR
    BUILD["build once<br/>one Lambda zip: API + web app"] --> DEV["stage 1: dev account<br/>tf apply · init · smoke test"]
    DEV --> GATE{{"release tag?<br/>+ approval"}}
    GATE -->|approved| PRD["stage 2: prd account<br/>same build · same steps · smoke test"]
  end

  M[Push to main] --> BUILD
  T[Push tag v1.2.0] --> BUILD
```

**`deploy.yml`**, triggered by `push` to `main` and by release tags (`vMAJOR.MINOR.PATCH`):

| Job | Runs when | Does |
|---|---|---|
| `build` | always | Runs the tests, then builds the web app and the Lambda zip **once** (uv, `aarch64-manylinux_2_28` wheels for Python 3.13, web build under `web/`), as a workflow artifact |
| `deploy-dev` | always, after `build` | Assumes the dev account's deploy role → copies the build into dev's artifacts bucket under the commit SHA → `terraform apply -var release=$SHA` → `shared-cal --env dev init` (default categories if the table is new) → `curl` the health check and the app page |
| `approve-prd` | only for release tags, after dev is green | Checks the tagged commit is on `main` (no deploying unmerged branches), then **waits for your approval** |
| `deploy-prd` | after approval | Assumes the prd account's deploy role and runs the same steps with the *same build* dev just ran, then a smoke test |

- Pushing to `main` deploys dev only. Releasing means tagging a commit that's on `main` with the
  next [semantic version](https://semver.org) and pushing the tag
  (`git tag -a v1.2.0 -m "…" && git push origin v1.2.0`). That run re-deploys that exact commit to
  dev first, then pauses for approval before prd. Not every merge is a release: only the commits you
  tag reach prd.
- Versions: **patch** (`v1.2.1`) for fixes, **minor** (`v1.3.0`) for new features, **major**
  (`v2.0.0`) for changes that need care, like reshaping stored data. Only `vMAJOR.MINOR.PATCH` tags
  start a deploy.
- `concurrency` groups per env stop two applies overlapping. Rollback means tagging an older
  commit with the next patch version; it goes through dev, approval and prd like any release.

**The approval step.** GitHub's native approval (an environment with a required reviewer and an
*Approve* button on the run) needs the repo to be **public** (or a paid plan), so it has two phases:

| | While private (until go-live) | Once public |
|---|---|---|
| Approval | The run opens a GitHub issue, *"Deploy v1.2.0 to prd"*, and waits until you comment `approve` (or `deny`). Uses `trstringer/manual-approval`, pinned to a commit SHA | `approve-prd` uses `environment: prd` with you as required reviewer: one click on the run page |
| Waiting cost | The waiting job uses Actions minutes (2,000 free/month on private repos), so it times out after 60 min | Free; waiting doesn't use minutes, and public repos have unlimited minutes |

Switching from one to the other is a few lines in `deploy.yml`, done as part of going public.

**OIDC roles** (in `infra/account`, one set per account). The token's subject decides what each job
can assume:

| Account | Role | Trusted subjects | Can |
|---|---|---|---|
| dev | `github-plan` | `repo:jackirvine97/shared-cal:pull_request` | read-only, for `terraform plan` |
| dev | `github-deploy` | `…:ref:refs/heads/main`, `…:ref:refs/tags/v*` | deploy dev |
| prd | `github-plan` | `repo:jackirvine97/shared-cal:pull_request` | read-only, for `terraform plan` |
| prd | `github-deploy` | `…:ref:refs/tags/v*` (once public: `…:environment:prd`, with the subject customised to also carry the tag ref) | deploy prd |

Even if something lands on `main` by mistake, it only reaches dev. AWS won't let anything touch the
prd account without a version tag, and the workflow won't without your approval.

`github-deploy` has `PowerUserAccess` (every service except IAM, Organizations and account
settings) plus IAM rights over the app's own roles under `/app/` only. Every role it creates must
carry the `app-boundary` permissions boundary, which caps it at writing logs and reading and
writing items in the app's DynamoDB tables (plus the breaker's one action).
So even a compromised deploy can't mint itself an admin role. `infra/account` defines these roles,
so it's applied only from your laptop: CI can plan it but never apply it.

**Three kinds of identity, never shared:**

| Who | Identity | Lasts |
|---|---|---|
| You | Your Identity Center user → the `AdministratorAccess` role in whichever account your profile names | 12 h |
| A deploy job | GitHub's signed token for that job → `github-deploy` in that env's account | 1 h |
| The running app | The Lambda's own execution role `shared-cal-<env>-api`: logs and item reads/writes on its own table only | Refreshed by Lambda |

- **`ci.yml`** (in the repo now): backend ruff + pytest, plus frontend lint, typecheck, vitest and
  build. Backend tests use moto's in-memory DynamoDB, so CI needs no database and no AWS access.
- **`infra.yml`** (later, once changes arrive through PRs): `terraform fmt -check`, `validate`,
  `tflint`, and `plan` for each env using the read-only plan role.

### Protecting `main` (GitHub ruleset, once public)

- Changes land only through pull requests. No direct pushes, force pushes or branch deletion.
- The `Frontend` and `Backend` CI checks must pass before merging.
- With two of us, PRs don't need a second approval, but nothing reaches `main` untested.

## Public repo, no secrets

Making the repo public is safe because **nothing secret lives in it or in GitHub**:

| Thing | Where it lives |
|---|---|
| AWS access for CI | **OIDC**: short-lived tokens, no access keys anywhere |
| AWS access for you | **SSO** (`aws sso login`): short-lived, kept by the AWS CLI in `~/.aws`, outside the repo |
| Database credentials | **None**: DynamoDB is called with the caller's own IAM credentials |
| Login passwords | argon2 hashes in DynamoDB; hashed on your laptop by the CLI |
| Local settings | The git-ignored `backend/.env`: just the profile name and the dev endpoint |
| Terraform state | Private, encrypted, versioned S3 bucket in each account |
| Account IDs and role ARNs | GitHub repo **variables**, not committed; account IDs are masked in logs |

Guardrails, because public repos have public Actions logs and accept PRs from strangers:

- **Secret scanning + push protection** (free on public repos): GitHub blocks a push that contains a
  recognisable key or token.
- **Fork PRs can't reach AWS.** CI on PRs has `permissions: contents: read`, uses no secrets, and no
  workflow uses `pull_request_target`. Fork PRs need approval before they run (Settings → Actions →
  *Require approval for all external contributors*).
- **OIDC trust is per ref**, so only this repo's `main` can assume the dev role and only `v*` tags
  can assume the prd role. The plan role is read-only.
- **Logs stay clean:** account IDs are masked on the AWS login step, and the app's addresses are a
  `sensitive` Terraform output, masked as `***` in deploy logs, so they stay unlisted once the repo
  is public. No `set -x` in deploy scripts.
- **Actions pinned to commit SHAs** in the deploy workflows, so a compromised tag can't swap in new
  code that runs with AWS access.
- **.gitignore** already covers `.env`, `*.tfstate`, `*.tfplan`, `.terraform/` and local data.
  `*.auto.tfvars` will be added with the infra.

## Keeping it private

The site is on the public internet, but every API call except `/api/health` needs a session, and
there's no sign-up page. Logins are created from your laptop with `shared-cal create-user` (add
`--env prd` for prd). The CLI hashes the password locally and writes only the hash to that env's
table, so a plaintext password never leaves your machine.
Existing protections: lockout after 5 bad attempts, the same response for an unknown user and a
wrong password, HttpOnly + Secure + SameSite=Lax cookies, hashed revocable sessions, and a sliding
90-day expiry.

## App changes for the deploy

Done:

1. `shared_cal/lambda_handler.py`: Mangum turns function-URL requests into FastAPI calls.
2. `shared_cal/store.py`: the DynamoDB data layer (replaced SQLAlchemy, Alembic and SQLite).
3. `shared-cal init` (default categories), `create-user` and `set-password`, with `--env prd`.
4. Tests against moto; local dev against dev's table.

Still to do:

5. Copy the one plan from the old local SQLite file (`backend/data/`, git-ignored) into dev once
   dev's table exists, then delete that file.

## Bring-up order

1. **You, on your Mac:** install the AWS CLI and Terraform (`brew install awscli
   hashicorp/tap/terraform`).
2. **You, in the AWS console, signed in to your existing account:**
   1. Set a **$5 monthly budget alert** (Billing → Budgets) so any surprise cost emails you.
   2. **AWS Organizations** → create an organization. Your existing account becomes the
      management account.
   3. Add two accounts, `shared-cal-dev` and `shared-cal-prd`. Each needs its own email address;
      if your provider supports plus-addressing, `you+dev@…` and `you+prd@…` work.
   4. **IAM Identity Center** → enable it in London. Create a user for yourself, create an
      `AdministratorAccess` permission set with a 12-hour session, and assign it to yourself on both
      new accounts.
   5. **New accounts start restricted.** Both app accounts (created 2026-11-22) are refused
      DSQL `CreateCluster` in every region (hence DynamoDB), and Lambda concurrency starts at 10.
      The first dev deploy (2026-11-23) was refused CloudFront too: *"Your account must be
      verified before you can add new CloudFront resources"*, still so on 2026-11-27 after a
      payment fix. Only an *Account and billing* support case from the management account lifts
      it, so the Lambda serves the web app instead (see [Why no CloudFront](#why-no-cloudfront)).
3. **You, in a terminal:** `aws configure sso` twice, making profiles `shared-cal-dev-admin` and
   `shared-cal-prd-admin`.
4. `infra/bootstrap`, then `infra/account`, in each account, run from your laptop with that
   account's profile (the commands are at the top of each `main.tf`). Both stay laptop-only.
   *Done for dev and prd* (prd re-applied 2026-11-28 for the DynamoDB permissions cap and the
   immutable OIDC subject).
5. Add repo variables `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN_DEV` and `AWS_DEPLOY_ROLE_ARN_PRD`. They
   aren't secrets. *Done.* The plan-role ARNs join them with `infra.yml`.
6. `deploy.yml` (written), then push to `main`: dev deploys in one go (table, Lambda with the web
   app, function URL).
7. Copy the local plan into dev's table, delete the old SQLite file. *Copied; the file goes once
   dev is confirmed in the browser.*
8. Create your logins on dev, try it on your phones, then tag a release, approve it, and prd goes
   live. *`v1.0.0` released to prd 2026-11-28; prd logins still to create.*
9. **Once prd is live, go public.** Re-run the history scan for secrets, flip visibility to public,
   then turn on:
   - the `main` ruleset (PRs only, the two CI checks required, no force pushes or deletion)
   - secret scanning + push protection
   - approval for outside contributors' CI runs
   - read-only default `GITHUB_TOKEN`
   - a `prd` environment with you as required reviewer, replacing the issue-based approval in
     `deploy.yml`

## Still to decide

Nothing blocking.
