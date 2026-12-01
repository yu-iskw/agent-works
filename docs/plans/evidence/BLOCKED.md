# Blocked and skipped checks (updated 2026-12-02 07:15 JST)

Only the Terraform plans remain **blocked**. The read-only inventory is complete. See `CURRENT-STATE.md`.

## Blocked: Terraform plans

`terraform plan` was not run for `identity/dev` or `environments/dev`.

- Both roots' GCS backends and providers require impersonating `aw-tf-identity` or `aw-tf-dev` (`impersonate_service_account`). Service-account impersonation is forbidden for this run.
- The state bucket name (`<sandbox-project>-tfstate` by convention) is unconfirmed. See the bucket exception below.
- Waiting on Yu to decide how plan may authenticate. See gap 2 in `docs/plans/sandbox-demo-runbook.md`.
- Offline only: `terraform init -backend=false` and `validate` passed for both roots on Terraform v1.16.5 (`terraform-offline/`). That proves syntax, not state.
- No add, change or destroy counts exist.

## Inventory exceptions (collected around, not blockers)

1. `gcloud storage buckets list` crashed locally with `module 'ssl' has no attribute 'PROTOCOL_TLSv1'`. This is the same local gcloud and Python SSL bug that broke `gcloud storage ls`. Skipped. **Bucket names are unknown, including whether `<sandbox-project>-tfstate` exists.**
2. Firestore: `firestore.googleapis.com` is not enabled. The first call offered to enable it, which is a write. The supervisor aborted the prompt. Databases were not listed. Skipped, not empty.
3. Cloud Tasks: `cloudtasks.googleapis.com` is not enabled. The list call failed. Nothing was enabled.
4. `workload-identity-pools providers list` is not supported on the default pool `<sandbox-project>.svc.id.goog`. The two user-managed pools (`aw-github`, `github-oidc-pool`) listed fine.

Raw outputs and errors: `inventory/` (`_exit-codes.txt`, `*.err`).
