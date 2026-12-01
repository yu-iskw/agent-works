# Groups outage: aw-api cannot refresh Workspace groups

Use this runbook when the **aw-api groups refresh failing** alert fires, or when users get `503` with a `Retry-After` header. [ADR 0009](../adr/0009-workforce-access-via-iap-and-cloud-identity-groups.md) sets the behavior described here.

## What users and background work see

With `DIRECTORY_PROVIDER=cloud_identity`, aw-api keeps one snapshot of the three role groups, `agent-users-<env>`, `agent-reviewers-<env>` and `agent-admins-<env>`. The snapshot is usable for 60 s from the start of its refresh. When a request needs roles and the snapshot is older than 60 s, aw-api refreshes it on the spot. All concurrent requests share that one refresh.

When that refresh fails or takes longer than 5 s, the outage looks like this:

- A request that needs roles gets `503` with `Retry-After: 6`. That is the 5 s refresh timeout plus a 1 s margin. aw-web passes the status and the header to the browser on the ask, task and approval-decision pages.
- A scheduled run, an approval re-check, or a teammate bot re-check retries at 0, 10, 30 and 60 s. If all four reads fail, it treats the user as holding no roles. A scheduled run is denied with the code `groups_snapshot_stale`, and the schedule itself stays active. A bot run fails with the same code. An owner who approves a bot action during the outage gets 503 and can retry; a decline always goes through. An approved action is blocked: the approval re-check throws `AuthorizationDenied` with the reason `groups_snapshot_stale`, and the action is not written.
- Routes that check only ownership keep working, because they never read groups.

aw-api never caches a failed refresh, and it never falls back to an older snapshot. Recovery is automatic: the first request after the Groups API recovers refreshes the snapshot.

## Confirm the failure

1. In Cloud Logging for the `aw-api` service, find the failed refreshes:

   ```text
   resource.type="cloud_run_revision"
   resource.labels.service_name="aw-api"
   jsonPayload.component="directory"
   jsonPayload.event="groups_refresh_failed"
   ```

   The `error` field holds only the error class name. aw-api never logs tokens or member lists.

2. Find background work that gave up:

   ```text
   resource.labels.service_name="aw-api"
   jsonPayload.component="directory"
   jsonPayload.event="groups_snapshot_stale"
   ```

## Find the cause

Check these causes in order. Each check is read-only.

1. **API disabled.** In the project, check that `cloudidentity.googleapis.com` is enabled. `infra/terraform/environments/dev/main.tf` enables it for dev.
2. **Admin role removed.** Check in the Admin console that the aw-api service account still holds the **Groups Reader** admin role. A Workspace admin assigns this role by hand, outside Terraform.
3. **Group renamed or deleted.** Check that the addresses in `DIRECTORY_USERS_GROUP`, `DIRECTORY_REVIEWERS_GROUP` and `DIRECTORY_ADMINS_GROUP` still exist. A failed `groups:lookup` for any one of them fails the whole refresh.
4. **Unreadable nested group.** A nested group that returns 403 or 404 grants no roles, and aw-api logs `groups_nested_unreadable` with `jsonPayload.component="directory"`. The log-based metric `aw-api-groups-nested-unreadable` counts these skips. The refresh still succeeds for everyone else. Only a failure on one of the three role groups fails the whole refresh.
5. **Quota or a Google incident.** Google publishes no request quota for the Cloud Identity API. Read it on the project's quota page in the Cloud console, and check the Google Cloud status page.

## Restore service

- If the API is disabled, enable it through Terraform. Do not enable it by hand in the console.
- If the role or a group is missing, ask the Workspace admin to restore it. Do not point aw-api at another environment's groups. Groups belong to the whole organization, so a shared group would let test accounts through the production gate.
- If the cause is on Google's side, wait. aw-api recovers by itself.

Do not change `DIRECTORY_PROVIDER` to `http` in a cloud environment to work around an outage. The `http` provider reads the fake directory and exists only for the local stack and CI.

## After recovery

1. Check that `groups_refresh_failed` entries have stopped.
2. Ask the owners of runs that failed with `groups_snapshot_stale` to start them again. A failed run does not restart by itself.
3. Ask the requesters of actions that were blocked with `groups_snapshot_stale` to request them again.

## The alert

The `directory_alert` module (`infra/terraform/modules/directory_alert`), called from `infra/terraform/environments/dev/directory.tf`, defines the log-based metric `aw-api-groups-refresh-failed` and the alert policy **aw-api groups refresh failing**. The policy fires after failures in every minute for 2 minutes. Like the budget, it is alerts-only under [ADR 0003](../adr/0003-pilot-decisions.md), and no notification channel is attached. A human decides whether to attach a channel.
