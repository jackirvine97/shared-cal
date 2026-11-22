variable "aws_region" {
  description = "Region for the state bucket"
  type        = string
  default     = "eu-west-2"
}

variable "env" {
  description = "Which environment's account to bootstrap"
  type        = string

  validation {
    condition     = contains(["dev", "prd"], var.env)
    error_message = "env must be dev or prd."
  }
}
