# Per account: where builds go, and what GitHub Actions may do here. Applied from your laptop only:
# this root defines CI's own permissions, so CI may plan it but never apply it.
#
#   cd infra/account
#   export AWS_PROFILE=shared-cal-dev-admin                  # or shared-cal-prd-admin
#   terraform init -reconfigure -backend-config=envs/dev.s3.tfbackend
#   terraform apply -var-file=envs/dev.tfvars

terraform {
  required_version = ">= 1.10"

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

  default_tags {
    tags = {
      Project   = "shared-cal"
      Env       = var.env
      ManagedBy = "terraform/account"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  account_id   = data.aws_caller_identity.current.account_id
  repo         = var.github_subject_prefix
  state_bucket = "shared-cal-${var.env}-tf-state"

  # Who may deploy, by the GitHub token's subject: main and release tags reach dev, only release
  # tags reach prd.
  deploy_subjects = var.env == "prd" ? [
    "${local.repo}:ref:refs/tags/v*",
    ] : [
    "${local.repo}:ref:refs/heads/main",
    "${local.repo}:ref:refs/tags/v*",
  ]

  # Roles the app's Terraform creates (the Lambda's execution role) live under this IAM path. The
  # deploy role can only manage roles here, and only with the boundary below attached.
  app_role_arns = "arn:aws:iam::${local.account_id}:role/app/*"
}

# ── Build artifacts ───────────────────────────────────────────────────────────

# Each deploy copies its build here under the commit SHA. Lambda loads its code from here, and a
# rollback redeploys an older SHA that's still here.
resource "aws_s3_bucket" "artifacts" {
  bucket = "shared-cal-${var.env}-artifacts"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "artifacts" {
  bucket                  = aws_s3_bucket.artifacts.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_policy" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.artifacts.arn, "${aws_s3_bucket.artifacts.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.artifacts]
}

# ── GitHub OIDC ───────────────────────────────────────────────────────────────

# Lets a GitHub Actions job swap its signed, per-job token for AWS credentials that last an hour,
# so no AWS keys are ever stored in GitHub.
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# `terraform plan` on pull requests: read-only, plus the lock file Terraform writes while planning.
resource "aws_iam_role" "github_plan" {
  name = "github-plan"
  path = "/ci/"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = "${local.repo}:pull_request"
        }
      }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "github_plan_read_only" {
  role       = aws_iam_role.github_plan.name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

resource "aws_iam_role_policy" "github_plan_state_lock" {
  name = "state-lock"
  role = aws_iam_role.github_plan.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["s3:PutObject", "s3:DeleteObject"]
      Resource = "arn:aws:s3:::${local.state_bucket}/*.tflock"
    }]
  })
}

# deploy.yml: the app's Terraform, migrations, uploads and cache invalidation. PowerUserAccess covers
# every service except IAM, Organizations and account settings. IAM is granted separately below, for
# the app's own roles only.
resource "aws_iam_role" "github_deploy" {
  name = "github-deploy"
  path = "/ci/"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = { "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com" }
        StringLike   = { "token.actions.githubusercontent.com:sub" = local.deploy_subjects }
      }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "github_deploy_power_user" {
  role       = aws_iam_role.github_deploy.name
  policy_arn = "arn:aws:iam::aws:policy/PowerUserAccess"
}

# Without the boundary, the deploy role could create an app role with admin rights and pass it to a
# Lambda it controls. With it, every role it creates or changes is capped at the boundary's rights.
resource "aws_iam_role_policy" "github_deploy_app_roles" {
  name = "app-roles"
  role = aws_iam_role.github_deploy.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid = "ChangeAppRolesOnlyWithBoundary"
        Action = [
          "iam:CreateRole",
          "iam:PutRolePermissionsBoundary",
          "iam:PutRolePolicy",
          "iam:DeleteRolePolicy",
          "iam:AttachRolePolicy",
          "iam:DetachRolePolicy",
        ]
        Effect    = "Allow"
        Resource  = local.app_role_arns
        Condition = { StringEquals = { "iam:PermissionsBoundary" = aws_iam_policy.app_boundary.arn } }
      },
      {
        Sid = "ManageAppRoles"
        Action = [
          "iam:DeleteRole",
          "iam:GetRole",
          "iam:GetRolePolicy",
          "iam:ListAttachedRolePolicies",
          "iam:ListInstanceProfilesForRole",
          "iam:ListRolePolicies",
          "iam:ListRoleTags",
          "iam:TagRole",
          "iam:UntagRole",
          "iam:UpdateAssumeRolePolicy",
          "iam:UpdateRole",
          "iam:UpdateRoleDescription",
        ]
        Effect   = "Allow"
        Resource = local.app_role_arns
      },
      {
        Sid       = "PassAppRolesToLambdaOnly"
        Action    = "iam:PassRole"
        Effect    = "Allow"
        Resource  = local.app_role_arns
        Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } }
      },
    ]
  })
}

# The most any app role can ever do, whatever policies end up attached to it: write its own logs,
# read and write items in the app's DynamoDB tables, and (the circuit breaker) switch the app's
# Lambdas off by setting their concurrency.
resource "aws_iam_policy" "app_boundary" {
  name = "app-boundary"
  path = "/ci/"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${local.account_id}:log-group:/aws/lambda/shared-cal-*"
      },
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:BatchWriteItem",
          "dynamodb:ConditionCheckItem",
        ]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${local.account_id}:table/shared-cal-*"
      },
      {
        Effect   = "Allow"
        Action   = "lambda:PutFunctionConcurrency"
        Resource = "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:shared-cal-*"
      },
    ]
  })
}
