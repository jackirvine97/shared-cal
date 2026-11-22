# Infra plan — shared-cal on AWS

Status: **agreed direction, nothing built yet.** Decided: **Aurora DSQL**, region **London
(`eu-west-2`)**, **no custom domain** (CloudFront's own URLs), **separate AWS accounts for dev and
prd** with **SSO logins**, **no local database** (local dev runs against the dev database), repo
stays **private until prd is live**, then goes **public** with secrets kept out of it (see
[Public repo, no secrets](#public-repo-no-secrets)).

## TL;DR

| | Choice |
|---|---|
| Accounts | **AWS Organizations.** Your existing account only manages billing and SSO; dev and prd each get their own new account (`shared-cal-dev`, `shared-cal-prd`) |
| People access | **IAM Identity Center (SSO):** `aws sso login --profile shared-cal-dev-admin`. No access keys anywhere |
| Local dev | API and web app run on your laptop against the **dev database**. No local database |
| Frontend | React build in a private **S3** bucket behind **CloudFront** (one distribution per env) |
| API | FastAPI on **AWS Lambda** (Python 3.13, arm64), reached via CloudFront `/api/*` → Lambda function URL |
| Database | **Aurora DSQL**, one cluster per env (`shared-cal-dev`, `shared-cal-prd`) — serverless Postgres-compatible, IAM auth, no passwords |
| Network | **No VPC.** DSQL has a public TLS endpoint with IAM auth, so Lambda runs outside a VPC — no NAT, no subnets, no endpoints |
| Addresses | CloudFront's own HTTPS URLs, e.g. `https://d1abc2def3.cloudfront.net` (prd) and another for dev. No domain to buy; one can be added later |
| Auth | The app's own login (already built): argon2 passwords, HttpOnly session cookie, lockout. No sign-up page |
| IaC | Terraform in the ecs-deepagent style: `bootstrap/`, `account/`, `app/` roots, `main.tf` + `variables.tf`, no modules |
| CI/CD | GitHub Actions with OIDC into each account (no AWS keys or secrets in GitHub). PRs into a protected `main` → auto-deploy **dev** → **prd** on a version tag, enforced by AWS IAM |
| Cost | **≈ $0/month**: everything sits in always-free allowances |

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>phone / laptop]

  subgraph "per env, each in its own AWS account (dev, prd) — eu-west-2"
    CF[CloudFront<br/>shared-cal-ENV]
    WEB[(S3: web build)]
    L[Lambda<br/>shared-cal-ENV-api]
    DB[(Aurora DSQL<br/>shared-cal-ENV)]
  end

  B -->|HTTPS| CF
  CF -->|"/* (OAC)"| WEB
  CF -->|"/api/* + X-Origin-Verify"| L
  L -->|"IAM token, TLS"| DB
```

Everything sits on one origin per env (`https://<id>.cloudfront.net`), so there's no CORS, and the
session cookie is a plain first-party `Secure; HttpOnly; SameSite=Lax` cookie. `cloudfront.net` is
on the public suffix list, so the cookie is scoped to our distribution's hostname only.

## AWS accounts and access

Three accounts in one AWS Organization. Accounts, Organizations and IAM Identity Center are free; you
pay only for what runs in them, and one budget alert in the management account covers all three.

| Account | Holds |
|---|---|
| **management** (your existing account) | Billing, the Organization, IAM Identity Center, the budget alert. No app resources |
| **shared-cal-dev** | Everything for dev, plus the test database |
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

There's no local database. `./dev.sh` runs the API and the web app on your laptop, and the API talks
to the **dev** DSQL cluster in AWS using your SSO login:

```bash
aws sso login --profile shared-cal-dev-admin   # once a day
./dev.sh                                       # http://localhost:5173, with dev's data
```

- `backend/.env` holds `AWS_PROFILE=shared-cal-dev-admin` and the dev cluster's endpoint (a Terraform
  output; not secret, but git-ignored anyway). The API mints a short-lived IAM token per connection,
  so there's still no database password anywhere.
- Locally the API connects as the `shared_cal_app` database role, mapped to your SSO role, so it has
  exactly the rights the dev Lambda has. `shared-cal migrate` and `create-user` connect as `admin`.
- You sign in with your dev login and see the same data as the dev site. Prd is never touched.
- **New migrations:** run `uv run shared-cal migrate` against dev while you work on one. Keep
  migrations additive (add now, remove in a later release) so the deployed dev API keeps working
  while your laptop is ahead of it.
- If the SSO login has expired, `dev.sh` and the API say so and tell you to run `aws sso login`.

### Tests

- **Locally**, `uv run pytest` runs against a separate **test cluster** (`shared-cal-test`) in the
  dev account, never the dev database. Tables are created once per run and emptied between tests,
  so tests also exercise the real DSQL rules.
- **In CI**, tests run against a throwaway Postgres that exists only inside GitHub's runner for the
  length of the job: fast, and pull requests need no AWS access. Real DSQL is covered by local runs
  and by every dev deploy.

**SQLite goes** in the same change that switches local dev to the dev database: the SQLite engine
path, the SQLite CI job, `seed-demo` and the local demo password in `dev.sh`. The one plan in the
local database gets copied into dev first.

## Why Aurora DSQL

- **Cost:** the free tier is 100,000 DPUs and 1 GB of storage per month. A two-person planner should
  stay inside it even with dev, test and prd clusters. After that it's usage-only (US rates: $8 per
  million DPUs, $0.33/GB-month; London rates aren't published on the pricing page yet). Idle clusters
  scale to zero. Compare RDS at ~$15/month whether used or not.
- **dev/prd isolation for free:** DSQL has one database per cluster, so each env gets its own
  cluster: fully separate data, users and permissions at no extra cost.
- **No VPC, no passwords:** connections use short-lived IAM auth tokens over TLS. The Lambda's IAM
  role *is* its database identity, so there's no DB password to store or rotate.
- **No ops:** no instance size, patching, storage or backups to manage. DSQL replicates across 3 AZs.

### What DSQL changes in the app (from the AWS docs)

| DSQL rule | Impact on shared-cal |
|---|---|
| 1 DDL statement per transaction; DDL and DML can't share a transaction | Run Alembic migrations in autocommit mode, so each statement commits on its own |
| `CREATE INDEX ASYNC` instead of `CREATE INDEX` | Use the official `aurora-dsql-sqlalchemy` dialect, which emits ASYNC indexes |
| `SERIAL` isn't supported; sequences / `IDENTITY` are (cache 1 or ≥ 65536) | Primary keys become `Identity(cache=1)` columns, which Postgres in CI accepts too |
| Foreign keys **are** supported, including `CASCADE` / `SET NULL` | Schema stays as-is |
| Repeatable Read only; optimistic concurrency, so conflicts fail at commit with a serialization error | Add a retry-on-conflict wrapper for writes (rare with two users, but needed) |
| ≤ 3,000 rows modified per transaction | Bulk re-tag is already capped at 2,000; deleting a category moves its plans in batches |
| Connections time out after 1 hour | `pool_recycle` under 1 h; the dialect refreshes IAM tokens per connection |
| No `TRUNCATE`, temp tables, triggers or PL/pgSQL | Not used by the app |
| Admin role owns the `public` schema; other roles get explicit grants | Migrations run as `admin` (`dsql:DbConnectAdmin`). The API runs as a `shared_cal_app` role mapped to the Lambda IAM role (`AWS IAM GRANT`, `dsql:DbConnect`) with only SELECT/INSERT/UPDATE/DELETE |

Local test runs use a DSQL test cluster and CI uses Postgres (see [Tests](#tests)). Every dev deploy
also runs migrations plus a smoke test against real DSQL before prd can be touched.

### Edge details that would bite otherwise

- **CloudFront → function URL:** OAC on a Lambda function URL makes *clients* send a SHA-256 of every
  POST/PUT body, which breaks normal form posts and uploads. Instead the function URL uses
  `authorization_type = "NONE"`, and CloudFront adds a secret `X-Origin-Verify` header that the app
  checks (already implemented, `SHARED_CAL_ORIGIN_VERIFY_SECRET`). Direct calls get a 403.
- The `/api/*` behaviour needs the managed **AllViewerExceptHostHeader** origin-request policy
  (function URLs reject a forwarded `Host`) and **CachingDisabled**.
- SPA routing (`/settings`) uses a small CloudFront Function on the default behaviour, not
  distribution-wide error pages, which would swallow API 404s.
- `index.html` is `no-cache`; hashed `/assets/*` are cached for a year.

## Addresses (no custom domain)

Each environment gets CloudFront's default HTTPS address, e.g. `https://d1abc2def3.cloudfront.net`.
Terraform outputs both, and the deploy workflow prints them in the run summary. On a phone, open the
prd URL and use **Add to Home Screen**; the app already ships a web manifest and icon, so it opens
like an app and nobody needs to remember the URL.

Adding a domain later is additive: an ACM certificate in `us-east-1`, an `aliases` entry on the
distribution, and one DNS record. No app changes.

## What lives where

Dev and prd are in different accounts, so nothing is shared between them. Each app account gets the
same three Terraform roots:

| Root | Creates, in each app account |
|---|---|
| `infra/bootstrap` (laptop-only) | Terraform state bucket `shared-cal-<env>-tf-state`, which also holds bootstrap's own state |
| `infra/account` | Build artifacts bucket, GitHub OIDC provider, the CI roles (`plan`, `deploy`) |
| `infra/app` | Aurora DSQL cluster (deletion protection on for prd; dev also gets `shared-cal-test`), Lambda `shared-cal-<env>-api` + IAM role, CloudFront distribution + Function, S3 web bucket (OAC), `random_password` for the origin-verify header, CloudWatch log group (30-day retention) |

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
- **Provider `~> 6.0`**, the current major, which includes `aws_dsql_cluster`.
- **`outputs.tf`** for what the workflows need: CloudFront domain, bucket names, function name and
  DSQL endpoint.
- **Bootstrap keeps its own state in the bucket it creates**, so no state lives only on a laptop.
  The very first run in an account uses a git-ignored `local_override.tf` (the bucket doesn't
  exist yet), then `terraform init -migrate-state` moves that state into the new bucket. The steps
  are at the top of `bootstrap/main.tf`. It stays laptop-only, never CI.

```hcl
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # bucket and key come from the env's account: terraform init -backend-config=envs/dev.s3.tfbackend
  backend "s3" {
    region       = "eu-west-2"
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.aws_region
}

# ── Database ──────────────────────────────────────────────────────────────────

# Serverless, scales to zero, IAM auth only — the Lambda role is the DB identity,
# so there is no password anywhere. One cluster per env keeps dev and prd data apart.
resource "aws_dsql_cluster" "main" {
  deletion_protection_enabled = var.env == "prd"

  tags = {
    Name = "shared-cal-${var.env}"
  }
}

# ── Lambda (API) ───────────────────────────────────────────────────────────────

resource "aws_lambda_function" "api" {
  function_name = "shared-cal-${var.env}-api"
  role          = aws_iam_role.api.arn
  runtime       = "python3.13"
  architectures = ["arm64"]
  handler       = "shared_cal.lambda_handler.handler"
  s3_bucket     = "shared-cal-${var.env}-artifacts"
  s3_key        = "api/${var.release}.zip"
  memory_size   = 1024
  timeout       = 15

  environment {
    variables = {
      SHARED_CAL_ENV                  = var.env
      SHARED_CAL_DSQL_ENDPOINT        = "${aws_dsql_cluster.main.identifier}.dsql.${var.aws_region}.on.aws"
      SHARED_CAL_COOKIE_SECURE        = "true"
      SHARED_CAL_ORIGIN_VERIFY_SECRET = random_password.origin_verify.result
    }
  }
}
```

```hcl
variable "aws_region" {
  default = "eu-west-2"
}

variable "env" {
  description = "Deployment environment"
  type        = string
  validation {
    condition     = contains(["dev", "prd"], var.env)
    error_message = "env must be dev or prd."
  }
}

# Set by the deploy workflow — the git SHA whose build is in the artifacts bucket.
variable "release" {
  description = "Git SHA of the build to deploy, e.g. 3f2c1ab"
  type        = string
}
```

## CI/CD

GitHub Actions, OIDC into AWS (no stored keys). Deploys are **one pipeline run with two stages,
dev then prd**. Every run goes through dev; prd only runs for a `v*` tag, after an approval.

```mermaid
flowchart LR
  PR[Pull request from a branch] --> CI["ci.yml<br/>lint · typecheck · tests · build"]
  PR --> PLAN["infra.yml<br/>fmt · validate · tflint · plan dev+prd"]

  subgraph RUN["deploy.yml — one run"]
    direction LR
    BUILD["build once<br/>api.zip + web bundle"] --> DEV["stage 1: dev account<br/>tf apply · migrate · s3 sync · smoke test"]
    DEV --> GATE{{"v* tag?<br/>+ approval"}}
    GATE -->|approved| PRD["stage 2: prd account<br/>same build · same steps · smoke test"]
  end

  M[Push to main] --> BUILD
  T[Push tag v2026.11.22] --> BUILD
```

**`deploy.yml`**, triggered by `push` to `main` and by `v*` tags:

| Job | Runs when | Does |
|---|---|---|
| `build` | always | Builds the Lambda zip (uv, `aarch64-manylinux2014`) and the web bundle **once**, as a workflow artifact |
| `deploy-dev` | always, after `build` | Assumes the dev account's deploy role → copies the build into dev's artifacts bucket under the commit SHA → `terraform apply -var release=$SHA` → `shared-cal migrate` (straight to DSQL from the runner, with the role's IAM token) → `aws s3 sync` → CloudFront invalidation → `curl /api/health` |
| `approve-prd` | only for `v*` tags, after dev is green | Checks the tagged commit is on `main` (no deploying unmerged branches), then **waits for your approval** |
| `deploy-prd` | after approval | Assumes the prd account's deploy role and runs the same steps with the *same build* dev just ran, then a smoke test |

- Pushing to `main` deploys dev only. Releasing means tagging a commit that's on `main`
  (`git tag v2026.11.22 && git push --tags`). That run re-deploys that exact build to dev first, then
  pauses for approval before prd.
- `concurrency` groups per env stop two applies overlapping. Rollback means tagging an older
  commit; its build is still in each account's artifacts bucket.

**The approval step.** GitHub's native approval (an environment with a required reviewer and an
*Approve* button on the run) needs the repo to be **public** (or a paid plan), so it has two phases:

| | While private (until go-live) | Once public |
|---|---|---|
| Approval | The run opens a GitHub issue, *"Approve prd deploy of v2026.11.22"*, and waits until you comment `approve` (or `deny`). Uses `trstringer/manual-approval`, pinned to a commit SHA | `approve-prd` uses `environment: prd` with you as required reviewer: one click on the run page |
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
carry the `app-boundary` permissions boundary, which caps it at writing logs and connecting to DSQL.
So even a compromised deploy can't mint itself an admin role. `infra/account` defines these roles,
so it's applied only from your laptop: CI can plan it but never apply it.

**Three kinds of identity, never shared:**

| Who | Identity | Lasts |
|---|---|---|
| You | Your Identity Center user → the `AdministratorAccess` role in whichever account your profile names | 12 h |
| A deploy job | GitHub's signed token for that job → `github-deploy` in that env's account | 1 h |
| The running app | The Lambda's own execution role `shared-cal-<env>-api`: logs and `dsql:DbConnect` only | Refreshed by Lambda |

- **`ci.yml`** (in the repo now): backend ruff + pytest, plus frontend lint, typecheck, vitest and
  build. Backend tests run on SQLite and Postgres today, Postgres only once SQLite goes.
- **`infra.yml`**: `terraform fmt -check`, `validate`, `tflint`, and `plan` for each env using the
  read-only plan role.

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
| Database credentials | **None**: DSQL uses IAM tokens minted at connect time |
| Origin-verify header secret | Terraform `random_password` (marked sensitive) → Lambda env + CloudFront header; only in encrypted state |
| Login passwords | argon2 hashes in DSQL; hashed on your laptop by the CLI |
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
- **Logs stay clean:** secrets are `sensitive` in Terraform (shown as `(sensitive value)` in plans),
  `mask-aws-account-id: true` on the AWS login step, and no `set -x` in deploy scripts.
- **Actions pinned to commit SHAs** in the deploy workflows, so a compromised tag can't swap in new
  code that runs with AWS access.
- **.gitignore** already covers `.env`, `*.tfstate`, `*.tfplan`, `.terraform/` and local data.
  `*.auto.tfvars` will be added with the infra.

## Keeping it private

The site is on the public internet, but every API call except `/api/health` needs a session, and
there's no sign-up page. Logins are created from your laptop with `shared-cal create-user`, using the
dev or prd profile. The CLI hashes the password locally and writes the hash straight to that env's
database over TLS, so a plaintext password never leaves your machine.
Existing protections: lockout after 5 bad attempts, the same response for an unknown user and a
wrong password, HttpOnly + Secure + SameSite=Lax cookies, hashed revocable sessions, and a sliding
90-day expiry.

## App changes needed before the first deploy

1. `shared_cal/lambda_handler.py`: Mangum for HTTP events. Nothing else, because migrations and
   logins run from the CLI straight against DSQL.
2. A DSQL engine path: `aurora-dsql-sqlalchemy` with IAM tokens from the standard AWS credential
   chain (your SSO profile on a laptop, the OIDC role in CI, the execution role in Lambda),
   `pool_recycle`, and retry-on-serialization-failure for writes. Migrations in autocommit mode.
   Primary keys as `Identity(cache=1)`.
3. A grants migration for the `shared_cal_app` role, applied by the admin, mapped to the Lambda role
   (and, in dev, to your SSO role).
4. Tests against the `shared-cal-test` cluster locally, Postgres in CI.
5. Remove SQLite and point local dev at dev (see [Local development](#local-development)).
6. A Lambda zip build step in `deploy.yml` (no separate scripts folder).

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
   5. **New accounts start restricted.** The dev account (created 2026-11-22) refused
      `CreateCluster` for DSQL in every region ("can't create the cluster. Contact AWS Support"),
      and Lambda concurrency starts at 10. Open an *Account and billing* support case from the
      management account to get DSQL (and CloudFront) enabled on both app accounts.
3. **You, in a terminal:** `aws configure sso` twice, making profiles `shared-cal-dev-admin` and
   `shared-cal-prd-admin`.
4. `infra/bootstrap`, then `infra/account`, in each account, run from your laptop with that
   account's profile (the commands are at the top of each `main.tf`). Both stay laptop-only.
5. Add repo variables `AWS_REGION` and the four role ARNs (plan and deploy, for dev and prd). They
   aren't secrets.
6. App changes 1–4 land, then merge → dev deploys, including the dev and test clusters.
7. App change 5: switch local dev to the dev database, copy the local plan across, remove SQLite.
8. Create your logins on dev, try it on your phones, then tag a release, approve it, and prd goes
   live.
9. **Once prd is live, go public.** Re-run the history scan for secrets, flip visibility to public,
   then turn on:
   - the `main` ruleset (PRs only, the two CI checks required, no force pushes or deletion)
   - secret scanning + push protection
   - approval for outside contributors' CI runs
   - read-only default `GITHUB_TOKEN`
   - a `prd` environment with you as required reviewer, replacing the issue-based approval in
     `deploy.yml`

## Still to decide

Nothing blocking. Building the infra can start whenever you're ready.
