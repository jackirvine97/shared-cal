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

# How this repo's GitHub OIDC tokens name it. It uses GitHub's immutable form, owner@id/name@id, so
# a renamed or re-created repo with the same name can't inherit access. Check it with:
#   gh api repos/jackirvine97/shared-cal/actions/oidc/customization/sub
variable "github_subject_prefix" {
  description = "The sub claim prefix of this repo's GitHub Actions OIDC tokens"
  type        = string
  default     = "repo:jackirvine97@55064789/shared-cal@1466914077"
}
