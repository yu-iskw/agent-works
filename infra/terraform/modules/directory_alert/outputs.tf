output "metric_filter" {
  description = "Reviewable log filter the alert counts."
  value       = google_logging_metric.groups_refresh_failed.filter
}
output "nested_metric_filter" {
  description = "Reviewable log filter of skipped nested groups."
  value       = google_logging_metric.groups_nested_unreadable.filter
}
output "alert_display_name" {
  description = "Reviewable alert policy name."
  value       = google_monitoring_alert_policy.groups_refresh_failed.display_name
}
output "iam_bindings" {
  description = "Reviewable iam bindings."
  value       = {}
}
