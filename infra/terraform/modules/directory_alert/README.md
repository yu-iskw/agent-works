# directory_alert

Alerts only, like `budget`: a log-based metric of aw-api's `groups_refresh_failed` events ([ADR 0009](../../../../docs/adr/0009-workforce-access-via-iap-and-cloud-identity-groups.md)) and a policy that fires after failures in every minute for 2 minutes. A second metric counts the nested groups aw-api skips because it may not read them (`groups_nested_unreadable`); no alert condition reads it. No notification channel is attached. The runbook is [Groups outage](../../../../docs/runbooks/groups-outage.md).

Requires Terraform >=1.16.5,<1.17.0 and hashicorp/google 8.5.0. The caller configures the impersonating provider. No identities, keys or IAM bindings are created. See variables.tf for the complete typed interface and tests/ for offline mock plans.
