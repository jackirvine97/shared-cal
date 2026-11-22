output "url" {
  description = "The app's address"
  value       = "https://${aws_cloudfront_distribution.main.domain_name}"
}

output "distribution_id" {
  value = aws_cloudfront_distribution.main.id
}

output "web_bucket" {
  value = aws_s3_bucket.web.bucket
}

output "function_name" {
  value = aws_lambda_function.api.function_name
}

# `shared-cal migrate` maps the shared_cal_app database role to this.
output "api_role_arn" {
  value = aws_iam_role.api.arn
}

output "dsql_endpoint" {
  value = local.dsql_endpoint
}

output "test_dsql_endpoint" {
  value = var.env == "dev" ? "${aws_dsql_cluster.test[0].identifier}.dsql.${var.aws_region}.on.aws" : null
}
