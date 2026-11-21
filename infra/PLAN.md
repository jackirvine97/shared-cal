# Infra plan — shared-cal on AWS

Status: **agreed direction, nothing built yet.** Decided: **Aurora DSQL**, region **London
(`eu-west-2`)**, **no custom domain** (CloudFront's own URLs), repo stays **private until prd is
live**, then goes **public** with secrets kept out of it (see
[Public repo, no secrets](#public-repo-no-secrets)).

## TL;DR

| | Choice |
|---|---|
| Frontend | React build in a private **S3** bucket behind **CloudFront** (one distribution per env) |
| API | FastAPI on **AWS Lambda** (Python 3.13, arm64), reached via CloudFront `/api/*` → Lambda function URL |
| Database | **Aurora DSQL**, one cluster per env (`shared-cal-dev`, `shared-cal-prd`) — serverless Postgres-compatible, IAM auth, no passwords |
| Files | One private **S3** bucket per env for attachments, presigned URLs for upload/download |
| Network | **No VPC.** DSQL has a public TLS endpoint with IAM auth, so Lambda runs outside a VPC — no NAT, no subnets, no endpoints |
| Addresses | CloudFront's own HTTPS URLs, e.g. `https://d1abc2def3.cloudfront.net` (prd) and another for dev. No domain to buy; one can be added later |
| Auth | The app's own login (already built): argon2 passwords, HttpOnly session cookie, lockout. No sign-up page |
| IaC | Terraform in the ecs-deepagent style: `bootstrap/`, `shared/`, `app/` roots, `main.tf` + `variables.tf`, no modules |
| CI/CD | GitHub Actions with OIDC (no AWS keys or secrets in GitHub). PRs into a protected `main` → auto-deploy **dev** → **prd** on a version tag, enforced by AWS IAM |
| Cost | **≈ $0/month**: everything sits in always-free allowances |

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>phone / laptop]

  subgraph "per env (dev, prd) — eu-west-2"
    CF[CloudFront<br/>shared-cal-ENV]
    WEB[(S3: web build)]
    L[Lambda<br/>shared-cal-ENV-api]
    FILES[(S3: attachments)]
    DB[(Aurora DSQL<br/>shared-cal-ENV)]
  end

  B -->|HTTPS| CF
  CF -->|"/* (OAC)"| WEB
  CF -->|"/api/* + X-Origin-Verify"| L
  L -->|"IAM token, TLS"| DB
  L --> FILES
  B -.->|presigned PUT/GET| FILES
```

Everything sits on one origin per env (`https://<id>.cloudfront.net`), so there's no CORS, and the
session cookie is a plain first-party `Secure; HttpOnly; SameSite=Lax` cookie. `cloudfront.net` is
on the public suffix list, so the cookie is scoped to our distribution's hostname only.

## Why Aurora DSQL

- **Cost:** the free tier is 100,000 DPUs and 1 GB of storage per month, per account. A two-person
  planner should stay inside it even with two clusters. After that it's usage-only (US rates: $8 per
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
| `SERIAL` isn't supported; sequences / `IDENTITY` are (cache 1 or ≥ 65536) | Primary keys become `Identity(cache=1)` columns; SQLite ignores this, so local dev is unchanged |
| Foreign keys **are** supported, including `CASCADE` / `SET NULL` | Schema stays as-is |
| Repeatable Read only; optimistic concurrency, so conflicts fail at commit with a serialization error | Add a retry-on-conflict wrapper for writes (rare with two users, but needed) |
| ≤ 3,000 rows modified per transaction | Bulk re-tag is already capped at 2,000; deleting a category moves its plans in batches |
| Connections time out after 1 hour | `pool_recycle` under 1 h; the dialect refreshes IAM tokens per connection |
| No `TRUNCATE`, temp tables, triggers or PL/pgSQL | Not used by the app |
| Admin role owns the `public` schema; other roles get explicit grants | Migrations run as `admin` (`dsql:DbConnectAdmin`). The API runs as a `shared_cal_app` role mapped to the Lambda IAM role (`AWS IAM GRANT`, `dsql:DbConnect`) with only SELECT/INSERT/UPDATE/DELETE |

Tests keep running on SQLite and Postgres in CI. DSQL-specific behaviour gets exercised on every dev
deploy (migrations plus a smoke test) before prd can be touched.

### Edge details that would bite otherwise

- **CloudFront → function URL:** OAC on a Lambda function URL makes *clients* send a SHA-256 of every
  POST/PUT body, which breaks normal form posts and uploads. Instead the function URL uses
  `authorization_type = "NONE"`, and CloudFront adds a secret `X-Origin-Verify` header that the app
  checks (already implemented, `SHARED_CAL_ORIGIN_VERIFY_SECRET`). Direct calls get a 403.
- The `/api/*` behaviour needs the managed **AllViewerExceptHostHeader** origin-request policy
  (function URLs reject a forwarded `Host`) and **CachingDisabled**.
- SPA routing (`/settings`) uses a small CloudFront Function on the default behaviour, not
  distribution-wide error pages, which would swallow API 404s.
- Function URL payloads cap at 6 MB, so attachments **upload straight to S3** with a presigned POST
  (`content-length-range` enforces the limit). Downloads 302 to a short-lived presigned GET.
- `index.html` is `no-cache`; hashed `/assets/*` are cached for a year.

## Addresses (no custom domain)

Each environment gets CloudFront's default HTTPS address, e.g. `https://d1abc2def3.cloudfront.net`.
Terraform outputs both, and the deploy workflow prints them in the run summary. On a phone, open the
prd URL and use **Add to Home Screen**; the app already ships a web manifest and icon, so it opens
like an app and nobody needs to remember the URL.

Adding a domain later is additive: an ACM certificate in `us-east-1`, an `aliases` entry on the
distribution, and one DNS record. No app changes.

## What's shared vs per environment

| Shared (`infra/shared`, one state) | Per env (`infra/app`, state key per env) |
|---|---|
| GitHub OIDC provider + deploy roles | Aurora DSQL cluster (deletion protection on for prd) |
| | Lambda `shared-cal-<env>-api` + IAM role |
| | CloudFront distribution + CloudFront Function |
| | S3 web bucket (OAC) and S3 attachments bucket |
| | `random_password` for the origin-verify header |
| | CloudWatch log group (30-day retention) |

State and build artifacts live in two buckets made by `bootstrap/`.

## Terraform layout (ecs-deepagent style)

```
infra/
  PLAN.md
  bootstrap/        # state + artifacts buckets. Local state, run once by hand.
    main.tf
    variables.tf
  shared/           # GitHub OIDC provider + deploy roles
    main.tf
    variables.tf
    outputs.tf
  app/              # one env per state key
    main.tf
    variables.tf
    outputs.tf
    envs/
      dev.tfvars
      prd.tfvars
```

**Kept from ecs-deepagent:**
- A separate `bootstrap` root with local state creates the versioned, encrypted, private state
  bucket. Everything else uses `backend "s3"` with `use_lockfile = true` and `encrypt = true`.
- `main.tf` + `variables.tf` per root, **no modules**, and `# ── Section ───` banners.
- A `#` comment on each non-obvious resource saying *why* it exists.
- `hashicorp/aws` pinned with `~>`, and `provider "aws" { region = var.aws_region }`.
- snake_case role-based identifiers, kebab-case AWS names, inline `jsonencode` policies.

**Changed, and why:**
- **Environments:** `-var-file=envs/<env>.tfvars` plus a partial backend config
  (`terraform init -backend-config="key=shared-cal/<env>/terraform.tfstate"`). That gives one copy
  of the code and two isolated states. AWS names interpolate the env: `"shared-cal-${var.env}-api"`.
- **Provider `~> 6.0`**, the current major, which includes `aws_dsql_cluster`.
- **`outputs.tf`** for what the workflows need: CloudFront domain, bucket names, function name and
  DSQL endpoint.
- **Bootstrap runs once by hand, not in CI.** Re-running a local-state root on a fresh runner would
  try to recreate the bucket.

```hcl
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # key is per environment: terraform init -backend-config="key=shared-cal/dev/terraform.tfstate"
  backend "s3" {
    bucket       = "shared-cal-tf-state"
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
  s3_bucket     = "shared-cal-artifacts"
  s3_key        = "api/${var.release}.zip"
  memory_size   = 1024
  timeout       = 15

  environment {
    variables = {
      SHARED_CAL_ENV                  = var.env
      SHARED_CAL_DSQL_ENDPOINT        = "${aws_dsql_cluster.main.identifier}.dsql.${var.aws_region}.on.aws"
      SHARED_CAL_COOKIE_SECURE        = "true"
      SHARED_CAL_ORIGIN_VERIFY_SECRET = random_password.origin_verify.result
      SHARED_CAL_STORAGE_BUCKET       = aws_s3_bucket.files.bucket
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

GitHub Actions, OIDC into AWS (no stored keys). The pipeline works in two stages:

- **While the repo is private (GitHub Free):** there are no rulesets, environments or approval
  buttons, so the prd gate is the **version tag**. AWS IAM only lets `v*` tags assume the prd
  deploy role.
- **Once it's public (after go-live):** add the ruleset on `main` and a `prd` environment with a
  required reviewer on top. The approval step below only exists from then on.

```mermaid
flowchart LR
  PR[Pull request from a branch] --> CI["ci.yml<br/>lint · typecheck · tests (SQLite + Postgres) · build"]
  PR --> PLAN["infra.yml<br/>fmt · validate · tflint · plan dev+prd"]
  M[Merge to main] --> BUILD["build once<br/>api.zip + web dist → s3://artifacts/SHA"]
  BUILD --> DEV["deploy dev<br/>tf apply release=SHA → migrate → s3 sync → smoke test"]
  T["Push tag v2026.11.21"] --> GATE{{"environment prd<br/>required reviewer"}}
  GATE --> PRD["deploy prd<br/>same SHA's build, same steps"]
```

- **`ci.yml`** (in the repo now): backend ruff + pytest on SQLite and Postgres, plus frontend lint,
  typecheck, vitest and build.
- **`infra.yml`**: `terraform fmt -check`, `validate`, `tflint`, and `plan` for each env using a
  read-only plan role.
- **`deploy.yml`**:
  1. **On push to `main`**, build once: a Lambda zip via uv for `aarch64-manylinux2014`
     (`uv export --frozen --no-dev` → `uv pip install --target … --only-binary :all:`) and the web
     build. Both upload to the artifacts bucket under the commit SHA.
  2. Then **deploy dev**: `terraform apply -var release=$SHA`, invoke the Lambda with
     `{"task": "migrate"}`, `aws s3 sync dist/`, invalidate CloudFront, `curl /api/health`.
  3. **On a `v*` tag**, deploy prd from the *tagged commit's existing build*, so prd only ever gets
     a build that already ran on dev.
  4. `concurrency: deploy-<env>` so applies never overlap. Rollback means tagging an older commit.
- **OIDC roles** (in `shared/`). The token's `sub` claim decides what each workflow can assume:
  - `repo:jackirvine97/shared-cal:pull_request` → plan role (read-only)
  - `repo:jackirvine97/shared-cal:ref:refs/heads/main` → dev deploy role
  - `repo:jackirvine97/shared-cal:ref:refs/tags/v*` → **prd deploy role**

  Even if something lands on `main` by mistake, AWS refuses to let it touch prd unless someone
  deliberately creates a version tag.

### Protecting `main` (GitHub ruleset, once public)

- Changes land only through pull requests. No direct pushes, force pushes or branch deletion.
- The `Frontend`, `Backend (sqlite)` and `Backend (postgres)` CI checks must pass before merging.
- With two of us, PRs don't need a second approval, but nothing reaches `main` untested.

## Public repo, no secrets

Making the repo public is safe because **nothing secret lives in it or in GitHub**:

| Thing | Where it lives |
|---|---|
| AWS access for CI | **OIDC**: short-lived tokens, no access keys anywhere |
| Database credentials | **None**: DSQL uses IAM tokens minted at connect time |
| Origin-verify header secret | Terraform `random_password` (marked sensitive) → Lambda env + CloudFront header; only in encrypted state |
| Login passwords | argon2 hashes in DSQL; created via CLI from a locally made hash |
| Local dev password | Random per machine in the git-ignored `backend/.env` (`dev.sh` generates it) |
| Terraform state | Private, encrypted, versioned S3 bucket |
| Role ARNs (contain the account ID) | GitHub repo **variables**, not committed; the account ID is masked in logs |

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
there's no sign-up page. Logins are created with `shared-cal create-user`. In AWS that means invoking
the Lambda with `{"task": "create-user", "username": "liv", "password_hash": "…"}`, where the argon2
hash is made locally (`shared-cal hash-password`), so a plaintext password never leaves your machine.
Existing protections: lockout after 5 bad attempts, the same response for an unknown user and a
wrong password, HttpOnly + Secure + SameSite=Lax cookies, hashed revocable sessions, and a sliding
90-day expiry.

## App changes needed before the first deploy

1. `shared_cal/lambda_handler.py`: Mangum for HTTP events, plus
   `{"task": "migrate" | "create-user" | "set-password"}` events.
2. A DSQL engine path: `aurora-dsql-sqlalchemy` with IAM tokens, `pool_recycle`, and
   retry-on-serialization-failure for writes. Migrations in autocommit mode. Primary keys as
   `Identity(cache=1)`.
3. A grants migration for the `shared_cal_app` role, applied by the admin, mapped to the Lambda role.
4. An S3 storage backend, with presigned POST uploads and presigned GET downloads.
5. A `shared-cal hash-password` CLI command.
6. `scripts/build_lambda.sh` producing the arm64 zip, used by CI.

## Bring-up order

1. Set a **$5 monthly budget alert** (Billing → Budgets) so any surprise cost emails you.
2. `infra/bootstrap`: `terraform apply` once, locally. Creates the state and artifacts buckets.
3. `infra/shared`: OIDC provider and roles. Run locally the first time; CI handles it after that.
4. Add repo variables `AWS_REGION`, `AWS_PLAN_ROLE_ARN`, `AWS_DEPLOY_ROLE_ARN_DEV` and
   `AWS_DEPLOY_ROLE_ARN_PRD` (role ARNs, not secrets).
5. Merge → dev deploys. Create the jack and liv logins on dev, try it on your phones, then tag a
   release → prd.
6. **Once prd is live, go public.** Re-run the history scan for secrets, flip visibility to public,
   then turn on:
   - the `main` ruleset (PRs only, the three CI checks required, no force pushes or deletion)
   - secret scanning + push protection
   - approval for outside contributors' CI runs
   - read-only default `GITHUB_TOKEN`
   - a `prd` environment with you as required reviewer, wired into `deploy.yml`

## Still to decide

Nothing blocking. Building the infra can start whenever you're ready.
