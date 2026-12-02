# Blocked and skipped checks (updated 2026-12-02 08:05 JST)

**Nothing is blocked any more for the plan-only phase.** Terraform plans ran at 08:05 JST. Apply remains forbidden. Results: `terraform/PLAN-RESULTS.md`. Inventory: `CURRENT-STATE.md`.

## Resolved

- **Terraform plans.** Yu authorized `terraform init` and `terraform plan` only, impersonating `aw-tf-identity` and `aw-tf-dev` through the existing backend and provider blocks. No apply, no gcloud impersonation flags, no tokens printed. Counts: identity/dev 0 add, 1 change, 0 destroy; environments/dev 3 add, 0 change, 4 destroy; 0 replaces. The authorization covers these plans only. A new plan run needs a new authorization.
- **State bucket.** `<sandbox-project>-tfstate` exists. Both inits succeeded and created nothing.

## Needs Yu before any apply

The environments/dev plan destroys four live secret resources (containers `google-oauth-client-id` and `google-oauth-client-secret`, plus their accessor bindings). See the runbook, section 4.4 and gap 13.

## Inventory exceptions (still true, not blockers)

1. `gcloud storage buckets list` crashed locally with `module 'ssl' has no attribute 'PROTOCOL_TLSv1'` (the same local gcloud and Python SSL bug as `storage ls`). Skipped. Other bucket names are unknown. The state bucket is known to exist through `terraform init`.
2. Firestore: `firestore.googleapis.com` is not enabled. The first call offered to enable it, which is a write. The supervisor aborted the prompt. Databases were not listed. Skipped, not empty.
3. Cloud Tasks: `cloudtasks.googleapis.com` is not enabled. The list call failed. Nothing was enabled.
4. `workload-identity-pools providers list` is not supported on the default pool `<sandbox-project>.svc.id.goog`. The two user-managed pools (`aw-github`, `github-oidc-pool`) listed fine.

## Not planned

Bootstrap, and environments/dev pass 2 (images, `service_env`, `iap_members`, aw-web and aw-api). Pass 2 needs a digest-pinned image, and `aw-images` is empty.

Raw outputs and errors: `inventory/` (`_exit-codes.txt`, `*.err`; the `*.json` listings are git-ignored and local-only on the host). Offline validation: `terraform-offline/`.
