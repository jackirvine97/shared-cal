variable "aws_region" {
  description = "Region for this account's resources"
  type        = string
  default     = "eu-west-2"
}

variable "env" {
  description = "Which environment this account holds"
  type        = string

  validation {
    condition     = contains(["dev", "prd"], var.env)
    error_message = "env must be dev or prd."
  }
}

variable "github_repo" {
  description = "owner/name of the GitHub repo whose workflows may assume the CI roles"
  type        = string
  default     = "jackirvine97/shared-cal"
}
