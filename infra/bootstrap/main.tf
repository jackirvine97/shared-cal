# The Terraform state bucket for one account. Run once per account, by hand, with local state kept
# apart by workspace. The workspace also picks the SSO profile, so the dev workspace can only ever
# touch the dev account:
#
#   cd infra/bootstrap
#   terraform init
#   terraform workspace select -or-create dev      # or prd
#   terraform apply

terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

locals {
  env = terraform.workspace
}

provider "aws" {
  region  = var.aws_region
  profile = "shared-cal-${local.env}-admin"

  default_tags {
    tags = {
      Project   = "shared-cal"
      Env       = local.env
      ManagedBy = "terraform/bootstrap"
    }
  }
}

# ── Terraform state ───────────────────────────────────────────────────────────

# Holds the state of infra/account and infra/app for this account. Versioned, so a bad apply can be
# undone by restoring an older state object. Terraform never deletes it.
resource "aws_s3_bucket" "tf_state" {
  bucket = "shared-cal-${local.env}-tf-state"

  lifecycle {
    prevent_destroy = true

    precondition {
      condition     = contains(["dev", "prd"], local.env)
      error_message = "Pick a workspace first: terraform workspace select -or-create dev (or prd)."
    }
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
