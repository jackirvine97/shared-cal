# Infra plan — shared-cal on AWS

Status: **proposal, nothing built yet.** This is the plan for the first infra pass; the app in
`backend/` and `frontend/` is already shaped to fit it (stateless API, config via env vars,
`X-Origin-Verify` check, migrations runnable from code).

## TL;DR

| | Recommendation |
|---|---|
| Frontend | React build in a private **S3** bucket behind **CloudFront** (one distribution per env) |
| API | FastAPI on **AWS Lambda** (Python 3.13, arm64), reached via CloudFront `/api/*` → Lambda function URL |
| Database | **One RDS Postgres `db.t4g.micro`** holding two databases, `shared_cal_dev` and `shared_cal_prd`, each with its own login role |
| Files | One private **S3** bucket per env for attachments, presigned URLs for upload/download |
| Network | One VPC, private subnets only, **no NAT gateway**, free S3 gateway endpoint |
| Auth | The app's own login (already built): argon2 passwords, HttpOnly session cookie, lockout. No sign-up page. |
| IaC | Terraform in the ecs-deepagent style: `bootstrap/`, `shared/`, `app/` roots, `main.tf` + `variables.tf`, no modules |
| CI/CD | GitHub Actions with OIDC (no AWS keys), build once → auto-deploy **dev** → approve → promote same build to **prd** |
| Cost | **~$0/month** while the RDS free tier lasts, **~$15/month** after (RDS is almost all of it) |

## Architecture

```mermaid
flowchart LR
  subgraph Phone/laptop
    B[Browser]
  end

  subgraph "per env (dev, prd)"
    CF[CloudFront<br/>shared-cal-ENV]
    WEB[(S3: web build)]
    L[Lambda<br/>shared-cal-ENV-api]
    FILES[(S3: attachments)]
  end

  subgraph "shared (one of each)"
    subgraph VPC["VPC — private subnets, no NAT"]
      L
      RDS[(RDS Postgres t4g.micro<br/>shared_cal_dev · shared_cal_prd)]
      S3E[S3 gateway endpoint]
    end
  end

  B -->|HTTPS| CF
  CF -->|"/* (OAC)"| WEB
  CF -->|"/api/* + X-Origin-Verify"| L
  L --> RDS
  L --> S3E --> FILES
  B -.->|presigned PUT/GET| FILES
```

Everything sits on one origin (`https://<distribution>.cloudfront.net`, or a custom domain later),
so there's no CORS, and the session cookie is a plain first-party `Secure; HttpOnly; SameSite=Lax` cookie.

## Your question: dev and prd databases

Whichever compute you pick, there are only two ways to split the data:

1. **Two database servers**: one per environment. Strongest isolation, double the cost.
2. **One server, two databases**: `shared_cal_dev` and `shared_cal_prd` on the same Postgres, each
   owned by its own login role that can't connect to the other (`REVOKE CONNECT … FROM PUBLIC`).
   The data is fully separate; only the CPU, RAM and maintenance window are shared.

On **EC2** you'd run Postgres yourself, either on each env's instance (option 1) or on one instance
(option 2). You also own the OS patching, Postgres upgrades, backups and disk-full alerts.

On **RDS**, AWS handles patching, daily snapshots (7-day point-in-time restore) and storage. The free
tier covers **one** micro instance (750 hours/month), so option 2 is the sweet spot: one free
instance, two databases. If dev ever gets noisy, or you want to rehearse a Postgres major upgrade on
dev first, splitting into two instances later is a one-resource change plus a `pg_dump`.

For a two-person app, prd's real risk is losing data, not dev load. RDS snapshots and deletion
protection deal with that for free, so **RDS with a shared instance** is the recommendation.

## Options considered

| Option | Monthly cost after free tier | Pros | Cons |
|---|---|---|---|
| **A. CloudFront + Lambda + shared RDS** *(recommended)* | ~$15 | Near-zero ops; scales to zero except the DB; managed backups; clean dev/prd split for everything but the DB server | RDS is the one always-on cost; Lambda cold start ~1–2 s after idle |
| B. Single EC2 (t4g.micro) with Docker Compose: Caddy + API(dev) + API(prd) + Postgres | ~$10 (instance $6 + public IPv4 $3.60 + disk) | Cheapest "normal" setup; no Lambda quirks | You patch the box, run backups, renew certs; dev and prd share a host; deploys are SSH/SSM scripts rather than artifact promotion |
| C. CloudFront + Lambda + **Aurora DSQL** | ~$0 (DSQL free tier: 100k DPU + 1 GB/month) | No VPC at all; truly pay-per-use | Postgres-*compatible* only: no foreign-key enforcement or cascades, limits on DDL per transaction, Alembic needs care. Worth a spike if $15/month ever matters |
| D. ECS Fargate + ALB (the ecs-deepagent shape) | ~$50+ (ALB ~$18, NAT ~$35, tasks) | Familiar | Far too expensive for two users |

Free-tier note: AWS changed the free tier on 15 July 2025. Accounts created before then keep the
12-month legacy tier (750 h of RDS micro, 20 GB storage). Newer accounts get credits ($100–$200)
and a 6-month free plan instead. Check which one your account is on before choosing between A and C.
Lambda (1M requests/month) and CloudFront (1 TB/month) are always-free either way, so we'll never
come close to paying for them.

## What's shared vs per environment

| Shared (`infra/shared`, one state) | Per env (`infra/app`, state key per env) |
|---|---|
| VPC, 2 private subnets (2 AZs, required by RDS), S3 gateway endpoint | Lambda `shared-cal-<env>-api` + IAM role + security group |
| RDS instance, subnet group, parameter group (`rds.force_ssl = 1`) | CloudFront distribution + CloudFront Function (SPA fallback) |
| `db-admin` Lambda: idempotently creates the per-env database + role | S3 web bucket (OAC) and S3 attachments bucket |
| SSM parameters holding each env's DB URL (`/shared-cal/<env>/database-url`) | `random_password` for the origin-verify header |
| GitHub OIDC provider + deploy roles | CloudWatch log group (30-day retention) |
| S3 artifacts bucket (build zips, keyed by git SHA) | |

### Secrets without a NAT

Lambdas in a no-NAT VPC can't call SSM or Secrets Manager at runtime. VPC interface endpoints would
fix that, but they cost ~$7/month each, more than the database. So Terraform resolves secrets at
deploy time and passes them in as Lambda environment variables, which are KMS-encrypted at rest:

- `shared/` generates each env's DB password (`random_password`), stores the full URL in an SSM
  SecureString, and passes it to the `db-admin` Lambda so it can create the role.
- `app/` reads its own env's SSM parameter (`data "aws_ssm_parameter"`, which runs on the CI runner,
  not in the VPC) and sets `SHARED_CAL_DATABASE_URL` on its Lambda.
- The state bucket is private and encrypted, so secrets in state are acceptable here. Each env's
  deploy role can read only `/shared-cal/<its env>/*`.

### Edge details that would bite otherwise

- **CloudFront → function URL:** OAC on a Lambda function URL makes *clients* send a SHA-256 of
  every POST/PUT body, which breaks normal form posts and uploads. Instead the function URL uses
  `authorization_type = "NONE"`, and CloudFront adds a secret `X-Origin-Verify` header that the app
  checks on every request (already implemented, `SHARED_CAL_ORIGIN_VERIFY_SECRET`). Direct calls to
  the function URL get a 403.
- The `/api/*` behaviour needs the managed **AllViewerExceptHostHeader** origin-request policy:
  function URLs reject a forwarded `Host`. It also needs **CachingDisabled**.
- Don't use distribution-wide custom error pages for SPA routing; they'd swallow API 404s. Use a
  small CloudFront Function on the default behaviour that rewrites extension-less paths to `/index.html`.
- Lambda function URL payloads cap at 6 MB, so attachments **upload straight to S3** with a
  presigned POST, where `content-length-range` enforces the size limit. Downloads 302 to a short-lived
  presigned GET. Locally the existing disk storage stays as-is.
- `index.html` is served `no-cache`; hashed assets under `/assets/*` are cached for a year.

## Terraform layout (ecs-deepagent style)

```
infra/
  PLAN.md
  bootstrap/        # state + artifacts buckets. Local state, run once by hand.
    main.tf
    variables.tf
  shared/           # VPC, RDS, db-admin Lambda, GitHub OIDC + roles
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

Kept from ecs-deepagent:

- A separate `bootstrap` root with local state that creates the versioned, encrypted, private S3
  state bucket. Everything else uses `backend "s3"` with `use_lockfile = true`, `encrypt = true`
  and no DynamoDB.
- `main.tf` + `variables.tf` per root, **no modules**, resources grouped under
  `# ── Section ───` banners, and a `#` comment on each non-obvious resource explaining *why*.
- `hashicorp/aws` pinned with `~>`, `provider "aws" { region = var.aws_region }`, snake_case
  role-based identifiers (`aws_vpc.main`, `aws_s3_bucket.web`, `aws_lambda_function.api`),
  kebab-case AWS names, inline `jsonencode` policies, a `locals` block only where something is reused.
- Variables with `description`, `type` and `validation` where it helps, as with `azure_ai_endpoint`.

Changed, and why:

- **Environments.** The `app` root takes `-var-file=envs/<env>.tfvars` plus a partial backend config,
  `terraform init -backend-config="key=shared-cal/<env>/terraform.tfstate"`. That keeps one copy of
  the code, two isolated states, and nothing duplicated. AWS names interpolate the env:
  `"shared-cal-${var.env}-api"`.
- **Provider `~> 6.0`**, the current major (ecs-deepagent is on 5.x).
- **`outputs.tf`.** Workflows need the CloudFront domain, bucket names and function name. The
  deepagent README referenced an output that didn't exist, and this avoids that.
- **Bootstrap runs once by hand, not in CI.** Re-running a local-state root on a fresh runner would
  try to recreate the bucket.

Example of the target style:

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

# ── Lambda (API) ───────────────────────────────────────────────────────────────

# FastAPI behind Mangum. Lives in the shared VPC's private subnets so it can reach
# RDS — there is no NAT, so S3 (gateway endpoint) is the only AWS API it can call.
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

  vpc_config {
    subnet_ids         = data.terraform_remote_state.shared.outputs.private_subnet_ids
    security_group_ids = [aws_security_group.api.id]
  }

  environment {
    variables = {
      SHARED_CAL_ENV                  = var.env
      SHARED_CAL_DATABASE_URL         = data.aws_ssm_parameter.database_url.value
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

GitHub Actions, OIDC into AWS (no stored keys), trunk-based on `main`.

```mermaid
flowchart LR
  PR[Pull request] --> CI["ci.yml<br/>lint · typecheck · tests (SQLite + Postgres) · build"]
  PR --> PLAN["infra.yml<br/>fmt · validate · tflint · plan dev+prd → PR comment"]
  M[Merge to main] --> BUILD["build once<br/>api.zip + web dist → s3://artifacts/SHA"]
  BUILD --> DEV["deploy dev<br/>tf apply release=SHA → migrate → s3 sync → invalidate → smoke test"]
  DEV --> GATE{{"GitHub Environment 'prd'<br/>required reviewer"}}
  GATE --> PRD["deploy prd<br/>same SHA, same steps"]
```

- **`ci.yml`** (in the repo now): backend ruff + pytest on SQLite *and* a Postgres service
  container, plus frontend lint, typecheck, vitest and build. Runs on every PR and every push to main.
- **`infra.yml`** (with the infra): `terraform fmt -check`, `validate`, `tflint`, and a `plan` per
  env posted as a sticky PR comment, using a read-only plan role.
- **`deploy.yml`** (with the infra):
  1. **Build once.** The Lambda zip is built with uv for `aarch64-manylinux2014`
     (`uv export --frozen --no-dev` → `uv pip install --target … --only-binary :all:`), alongside
     `npm ci && npm run build`. Both are uploaded to the artifacts bucket under the commit SHA.
  2. **Deploy dev** in `environment: dev`, assuming the dev deploy role: `terraform apply
     -var release=$SHA`, then invoke the Lambda with `{"task": "migrate"}`, `aws s3 sync dist/`,
     invalidate CloudFront, and `curl /api/health`.
  3. **Deploy prd** in `environment: prd`, which has a required reviewer, so it waits for a click.
     It runs the *same SHA*, so prd only ever gets what dev already ran.
  4. `concurrency: deploy-<env>` so applies never overlap. Rollback is `workflow_dispatch` with a
     `sha` input, which redeploys an older build.
- **OIDC roles** (created in `shared/`), each scoped by the token's `sub` claim:
  `repo:jackirvine97/shared-cal:pull_request` → plan (read-only);
  `…:environment:dev` → deploy dev;
  `…:environment:prd` → deploy prd.

## Keeping it private

The site is on the public internet, but every API call except `/api/health` needs a session, and
there's no sign-up page. Logins come from:

- `shared-cal create-user` locally. In AWS, invoke the Lambda with
  `{"task": "create-user", "username": "liv", "password_hash": "…"}`. The argon2 hash is made
  locally (`shared-cal hash-password`), so a plaintext password never leaves your machine.
- Existing protections: argon2, a 15-minute lockout after 5 bad attempts, same response for an
  unknown user and a wrong password, HttpOnly + Secure + SameSite=Lax cookies, sessions stored hashed
  server-side so they can be revoked, sliding 90-day expiry so phones stay signed in.
- Optional later: passkeys (WebAuthn) for one-tap phone login. A CloudFront geo-restriction to the
  UK is free if you want to cut drive-by noise; WAF is ~$5+/month and not worth it here.

## App changes needed before the first deploy

1. `shared_cal/lambda_handler.py`: wraps the app with Mangum for HTTP events and also handles
   `{"task": "migrate" | "create-user" | "set-password"}` events (runs `shared-cal migrate` etc.).
2. An S3 storage backend next to `LocalStorage`, with presigned POST uploads and presigned GET downloads.
   It's selected when `SHARED_CAL_STORAGE_BUCKET` is set.
3. A `shared-cal hash-password` CLI command.
4. A `scripts/build_lambda.sh` that produces the arm64 zip, used by CI.
5. JSON logging, so CloudWatch Logs Insights can query by request.

## Bring-up order (when we build it)

1. `infra/bootstrap`: `terraform apply` once, locally. Creates `shared-cal-tf-state` and
   `shared-cal-artifacts`.
2. `infra/shared`: VPC, RDS, OIDC roles. Run locally the first time, since the CI roles don't
   exist yet; CI takes over after that.
3. Invoke `db-admin` once per env to create the databases and roles.
4. Create GitHub Environments `dev` and `prd` (prd: required reviewer = you), plus the repo
   variables `AWS_REGION`, `AWS_PLAN_ROLE_ARN`, `AWS_DEPLOY_ROLE_ARN_DEV`, `AWS_DEPLOY_ROLE_ARN_PRD`.
5. Merge → dev deploys. Create logins for jack and liv in dev, try it on your phones, then approve prd.
6. Optional: a custom domain. Route 53 hosted zone ($0.50/month) plus an ACM certificate in
   `us-east-1` (free; CloudFront requires that region).

## Decisions for you

- **Region**: the closest one to you, e.g. `eu-west-2` (London) if you're UK-based. ecs-deepagent
  used `us-east-1`.
- **Free tier type**: legacy 12-month or the newer credit-based plan. This decides how long
  option A costs $0, and whether option C (DSQL, $0 indefinitely) is worth a spike.
- **Custom domain** now or later.
