variable "project_id" {
  description = "Project id."
  type        = string
}
variable "region" {
  description = "Region."
  type        = string
  default     = "asia-northeast1"
  validation {
    condition     = var.region == "asia-northeast1"
    error_message = "Invalid region: use the approved interface and pilot region."
  }
}
variable "secrets" {
  description = "Secrets."
  type = map(object({
    accessor_emails      = set(string)
    version_adder_emails = optional(set(string), [])
    # Default keeps user-managed replication in var.region (asia-northeast1).
    replication = optional(string, "user_managed")
  }))
  validation {
    condition     = alltrue(flatten([for secret in values(var.secrets) : [for email in setunion(secret.accessor_emails, secret.version_adder_emails) : can(regex("^[a-z][a-z0-9-]+@[a-z][a-z0-9-]+\\.iam\\.gserviceaccount\\.com$", email))]]))
    error_message = "Invalid secrets: use the approved interface and pilot region."
  }
  validation {
    condition     = alltrue([for secret in values(var.secrets) : contains(["automatic", "user_managed"], secret.replication)])
    error_message = "secrets.replication must be \"automatic\" or \"user_managed\"."
  }
}
