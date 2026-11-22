# Role ARNs go into GitHub repo variables (not committed), e.g. AWS_DEPLOY_ROLE_ARN_DEV.

output "artifacts_bucket" {
  value = aws_s3_bucket.artifacts.bucket
}

output "plan_role_arn" {
  value = aws_iam_role.github_plan.arn
}

output "deploy_role_arn" {
  value = aws_iam_role.github_deploy.arn
}

# infra/app sets this on every role it creates under /app/.
output "app_boundary_arn" {
  value = aws_iam_policy.app_boundary.arn
}
