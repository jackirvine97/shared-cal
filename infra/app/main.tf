# Everything the app runs on, for one env in its own account. deploy.yml applies this; from a laptop:
#
#   cd infra/app
#   export AWS_PROFILE=shared-cal-dev-admin                  # or shared-cal-prd-admin
#   terraform init -reconfigure -backend-config=envs/dev.s3.tfbackend
#   terraform apply -var-file=envs/dev.tfvars -var release=<git sha whose build is in S3>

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
      ManagedBy = "terraform/app"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  name       = "shared-cal-${var.env}"
  account_id = data.aws_caller_identity.current.account_id

  # Made by infra/account. Caps what the API's role can ever do, and the deploy role may only create
  # roles that carry it.
  app_boundary_arn = "arn:aws:iam::${local.account_id}:policy/ci/app-boundary"

  # Made by hand, so the URL never passes through Terraform or CI. Until it exists, nothing is posted:
  #   aws ssm put-parameter --type SecureString --name /shared-cal-<env>/telegram-post-url \
  #     --value 'https://api.telegram.org/bot<token>/sendMessage?chat_id=<chat id>'
  telegram_post_url_param = "/${local.name}/telegram-post-url"
}

# ── Database ──────────────────────────────────────────────────────────────────

# Everything the app stores, in one table (layout in backend/src/shared_cal/store.py). On-demand,
# so it costs nothing while idle; IAM-only, so there's no password anywhere.
resource "aws_dynamodb_table" "main" {
  name                        = local.name
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = var.env == "prd"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  # Login sessions carry their expiry here, and DynamoDB deletes them once it's passed.
  ttl {
    attribute_name = "expires_ttl"
    enabled        = true
  }

  # Restore to any second in the last 35 days. Costs fractions of a cent at this size.
  point_in_time_recovery {
    enabled = true
  }
}

# ── App (Lambda: the API and the web app) ─────────────────────────────────────

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${local.name}-api"
  retention_in_days = 30
}

# The API's identity in AWS: write its own logs, read and write its own table, and read its Telegram
# URL, nothing else.
resource "aws_iam_role" "api" {
  name                 = "${local.name}-api"
  path                 = "/app/"
  permissions_boundary = local.app_boundary_arn

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "api" {
  name = "api"
  role = aws_iam_role.api.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.api.arn}:*"
      },
      {
        # Item reads and writes only: no scans, and no changes to the table itself.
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
        Resource = aws_dynamodb_table.main.arn
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = "arn:aws:ssm:${var.aws_region}:${local.account_id}:parameter${local.telegram_post_url_param}"
      },
      {
        Effect    = "Allow"
        Action    = "kms:Decrypt"
        Resource  = "arn:aws:kms:${var.aws_region}:${local.account_id}:key/*"
        Condition = { StringEquals = { "kms:ViaService" = "ssm.${var.aws_region}.amazonaws.com" } }
      },
    ]
  })
}

# The zip holds the API and the built web app (under web/), so one function serves both.
resource "aws_lambda_function" "api" {
  function_name = "${local.name}-api"
  role          = aws_iam_role.api.arn
  runtime       = "python3.13"
  architectures = ["arm64"]
  handler       = "shared_cal.lambda_handler.handler"
  s3_bucket     = "${local.name}-artifacts"
  s3_key        = "api/${var.release}.zip"
  memory_size   = 1024
  timeout       = 15

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.api.name
  }

  environment {
    variables = {
      SHARED_CAL_ENV           = var.env
      SHARED_CAL_TABLE_NAME    = aws_dynamodb_table.main.name
      SHARED_CAL_COOKIE_SECURE = "true"
      SHARED_CAL_WEB_DIR       = "/var/task/web" # where Lambda unpacks the zip

      SHARED_CAL_TELEGRAM_POST_URL_PARAM = local.telegram_post_url_param
    }
  }

  depends_on = [aws_iam_role_policy.api]
}

# The app's address: browsers load the web app and call the API here, over HTTPS only. No IAM auth,
# because browsers can't sign requests; the app's own login guards everything but /api/health.
# There's no CloudFront in front: AWS won't create distributions on these accounts until they're
# verified, and two people don't need a CDN.
resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "NONE"
}

resource "aws_lambda_permission" "function_url" {
  statement_id           = "FunctionUrlAllowPublicAccess"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.api.function_name
  principal              = "*"
  function_url_auth_type = "NONE"
}

# Public function URLs also need InvokeFunction, limited here to calls that come through the URL.
resource "aws_lambda_permission" "function_url_invoke" {
  statement_id             = "FunctionUrlAllowInvokeAction"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.api.function_name
  principal                = "*"
  invoked_via_function_url = true
}

# ── Circuit breaker ───────────────────────────────────────────────────────────

# AWS has no spending cap. Instead, if the API gets far more requests than two people ever make (a
# flood, or a bug stuck in a loop), this alarm runs the breaker. It sets the API's reserved
# concurrency to 0, so Lambda turns every request away without running or billing it. The worst
# case is about five minutes of traffic; a slower trickle that never trips it is capped at about
# 430,000 requests a day, a few dollars a month. A deploy, or
# `aws lambda delete-function-concurrency --function-name shared-cal-<env>-api`, switches it back on.
locals {
  flood_requests_per_5_min = 1500 # a full page load is ~15 requests
}

resource "aws_cloudwatch_metric_alarm" "api_flood" {
  alarm_name          = "${local.name}-api-flood"
  alarm_description   = "Far more API requests than normal: the breaker switches the API off"
  namespace           = "AWS/Lambda"
  metric_name         = "Invocations"
  dimensions          = { FunctionName = aws_lambda_function.api.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = local.flood_requests_per_5_min
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_lambda_function.breaker.arn]
}

resource "aws_cloudwatch_log_group" "breaker" {
  name              = "/aws/lambda/${local.name}-breaker"
  retention_in_days = 30
}

# The breaker may write its logs and change the API's concurrency, nothing else.
resource "aws_iam_role" "breaker" {
  name                 = "${local.name}-breaker"
  path                 = "/app/"
  permissions_boundary = local.app_boundary_arn

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "breaker" {
  name = "breaker"
  role = aws_iam_role.breaker.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.breaker.arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = "lambda:PutFunctionConcurrency"
        Resource = aws_lambda_function.api.arn
      },
    ]
  })
}

# Same zip as the API, different entry point (backend/src/shared_cal/breaker.py).
resource "aws_lambda_function" "breaker" {
  function_name = "${local.name}-breaker"
  role          = aws_iam_role.breaker.arn
  runtime       = "python3.13"
  architectures = ["arm64"]
  handler       = "shared_cal.breaker.handler"
  s3_bucket     = "${local.name}-artifacts"
  s3_key        = "api/${var.release}.zip"
  memory_size   = 256
  timeout       = 30

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.breaker.name
  }

  environment {
    variables = {
      TARGET_FUNCTION = aws_lambda_function.api.function_name
    }
  }

  depends_on = [aws_iam_role_policy.breaker]
}

resource "aws_lambda_permission" "breaker_alarm" {
  statement_id   = "AllowFloodAlarm"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.breaker.function_name
  principal      = "lambda.alarms.cloudwatch.amazonaws.com"
  source_account = local.account_id
  source_arn     = aws_cloudwatch_metric_alarm.api_flood.arn
}
