variable "project_id" {
  description = "Project id."
  type        = string
}
variable "service_name" {
  description = "Cloud Run service that logs groups refresh failures."
  type        = string
  default     = "aw-api"
}
