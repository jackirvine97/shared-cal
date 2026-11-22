# The Terraform state bucket for one account. Laptop-only. Its own state lives in the bucket it
# creates, under bootstrap/terraform.tfstate. The env picks the SSO profile (here and in the
# .tfbackend file), so a dev run can only ever touch the dev account.
#
# Day to day:
#   cd infra/bootstrap
#   terraform init -reconfigure -backend-config=envs/dev.s3.tfbackend
#   terraform apply -var-file=envs/dev.tfvars
#
# First run in a new account, while the bucket doesn't exist yet: keep state locally, then move it
# into the new bucket.
#   printf 'terraform {\n  backend "local" {}\n}\n' > local_override.tf     # git-ignored
#   terraform init -reconfigure && terraform apply -var-file=envs/prd.tfvars
#   rm local_override.tf
#   terraform init -migrate-state -force-copy -backend-config=envs/prd.s3.tfbackend
#   rm terraform.tfstate terraform.tfstate.backup

terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # bucket, key and profile come from envs/<env>.s3.tfbackend
  backend "s3" {
    region       = "eu-west-2"
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region  = var.aws_region
  profile = "shared-cal-${var.env}-admin"

  default_tags {
    tags = {
      Project   = "shared-cal"
      Env       = var.env
      ManagedBy = "terraform/bootstrap"
    }
  }
}

# ── Terraform state ───────────────────────────────────────────────────────────

# Holds the state of every root in this account, this one included. Versioned, so a bad apply can be
# undone by restoring an older state object. Terraform never deletes it.
resource "aws_s3_bucket" "tf_state" {
  bucket = "shared-cal-${var.env}-tf-state"

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "tf_state" {
  bucket = aws_s3_bucket.tf_state.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "tf_state" {
  bucket = aws_s3_bucket.tf_state.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "tf_state" {
  bucket                  = aws_s3_bucket.tf_state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# State holds secrets (the origin-verify header value), so refuse anything that isn't TLS.
resource "aws_s3_bucket_policy" "tf_state" {
  bucket = aws_s3_bucket.tf_state.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.tf_state.arn, "${aws_s3_bucket.tf_state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.tf_state]
}

output "state_bucket" {
  value = aws_s3_bucket.tf_state.bucket
}
