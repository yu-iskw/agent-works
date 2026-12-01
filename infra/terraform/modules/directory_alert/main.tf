locals {
  directory_logs = "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${var.service_name}\" AND jsonPayload.component=\"directory\""
}

# ADR 0009: aw-api logs `groups_refresh_failed` each time a Cloud Identity groups refresh fails.
resource "google_logging_metric" "groups_refresh_failed" {
  project     = var.project_id
  name        = "${var.service_name}-groups-refresh-failed"
  description = "${var.service_name} could not refresh its Cloud Identity groups snapshot (ADR 0009)."
  filter      = "${local.directory_logs} AND jsonPayload.event=\"groups_refresh_failed\""
  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

# A nested group aw-api may not read grants no roles and is skipped, not an outage, so this
# count is for review only and no alert condition reads it.
resource "google_logging_metric" "groups_nested_unreadable" {
  project     = var.project_id
  name        = "${var.service_name}-groups-nested-unreadable"
  description = "Nested groups ${var.service_name} skipped because it may not read them (ADR 0009)."
  filter      = "${local.directory_logs} AND jsonPayload.event=\"groups_nested_unreadable\""
  metric_descriptor {
    metric_kind = "DELTA"
    value_type  = "INT64"
    unit        = "1"
  }
}

# Alerts only, like the budget (ADR 0003): no notification channel is attached.
resource "google_monitoring_alert_policy" "groups_refresh_failed" {
  project      = var.project_id
  display_name = "${var.service_name} groups refresh failing"
  combiner     = "OR"
  conditions {
    display_name = "Cloud Identity groups refresh failures for 2 minutes"
    condition_threshold {
      filter          = "resource.type = \"cloud_run_revision\" AND metric.type = \"logging.googleapis.com/user/${google_logging_metric.groups_refresh_failed.name}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 0
      duration        = "120s"
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_SUM"
        cross_series_reducer = "REDUCE_SUM"
      }
      trigger {
        count = 1
      }
    }
  }
  documentation {
    content   = "${var.service_name} cannot refresh its groups snapshot, so requests that need roles get 503 and background checks fail with groups_snapshot_stale. Follow docs/runbooks/groups-outage.md."
    mime_type = "text/markdown"
  }
}
