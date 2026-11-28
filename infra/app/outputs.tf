# Sensitive so the address never shows in deploy logs; `terraform output -raw url` still prints it.
output "url" {
  description = "The app's address"
  value       = trimsuffix(aws_lambda_function_url.api.function_url, "/")
  sensitive   = true
}

output "function_name" {
  value = aws_lambda_function.api.function_name
}

output "table_name" {
  value = aws_dynamodb_table.main.name
}
