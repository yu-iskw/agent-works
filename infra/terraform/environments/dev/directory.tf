# ADR 0009: alert on Cloud Identity groups refresh failures. Runbook: docs/runbooks/groups-outage.md.
module "directory_alert" {
  count      = length(module.api)
  source     = "../../modules/directory_alert"
  project_id = var.project_id
  depends_on = [module.baseline]
}
