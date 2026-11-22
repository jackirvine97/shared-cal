variable "aws_region" {
  description = "Region for the app's resources (CloudFront is global)"
  type        = string
  default     = "eu-west-2"
}

variable "env" {
  description = "Deployment environment"
  type        = string

  validation {
    condition     = contains(["dev", "prd"], var.env)
    error_message = "env must be dev or prd."
  }
}

# Set by the deploy workflow: the git SHA whose build is in the artifacts bucket.
variable "release" {
  description = "Git SHA of the build to deploy, e.g. 3f2c1ab"
  type        = string
}
