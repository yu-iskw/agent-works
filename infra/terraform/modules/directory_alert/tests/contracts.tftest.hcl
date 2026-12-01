mock_provider "google" {}
variables {
  project_id = "aw-test-project"
}
run "alerts_only_on_refresh_failures" {
  command = plan
  assert {
    condition     = strcontains(output.metric_filter, "resource.labels.service_name=\"aw-api\"") && strcontains(output.metric_filter, "jsonPayload.event=\"groups_refresh_failed\"")
    error_message = "The metric counts only aw-api groups refresh failures (ADR 0009)."
  }
  assert {
    condition     = strcontains(output.nested_metric_filter, "jsonPayload.event=\"groups_nested_unreadable\"")
    error_message = "Skipped nested groups are counted (ADR 0009)."
  }
  assert {
    condition     = output.alert_display_name == "aw-api groups refresh failing" && length(output.iam_bindings) == 0
    error_message = "One alerts-only policy and no IAM."
  }
}
