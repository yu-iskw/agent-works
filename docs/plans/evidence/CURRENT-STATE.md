# Current state of `<sandbox-project>` (read-only inventory, 2026-12-02 07:15 JST)

Project `<sandbox-project>`, number **950499514451**, state ACTIVE, parent folder `875918044768`.
Collected from Mac-shell describe/list/get-iam-policy only. No `versions access`, no impersonation, no writes.
Raw files: `docs/plans/evidence/inventory/` (the `*.json` listings are git-ignored and local-only on the host, because they name the organization and other workloads; this file is the committed record). Secret Manager: names and metadata only.

## Collection notes (not blockers for the inventory itself)

- `gcloud storage buckets list` crashed locally with `module 'ssl' has no attribute 'PROTOCOL_TLSv1'` (same SSL issue as the earlier `gcloud storage ls`). Skipped. Bucket names are therefore unknown, including whether `<sandbox-project>-tfstate` exists.
- Firestore: API `firestore.googleapis.com` is not enabled. The first attempt offered to enable it (a write). The supervisor refused and aborted the prompt. No Firestore databases listed. Recorded as skipped, not as an empty list.
- Cloud Tasks: API not enabled. `gcloud tasks queues list` returned PERMISSION_DENIED / API disabled. Did not enable it.
- WIF providers list for pool `<sandbox-project>.svc.id.goog` failed with INVALID_ARGUMENT (ListWorkloadIdentityPoolProviders is not supported on that resource). That pool is the project’s default GCE/GKE identity namespace, not a user-managed pool. The two user-managed pools listed fine.

All other inventory calls succeeded. 81 service-account key and IAM lookups completed. No user-managed service-account keys exist.

## Cloud Run

**12 services**, all in `asia-northeast1`. None are agent-works (`aw-web`, `aw-api`, `aw-tool-broker` are absent).

| Service                  | Ingress  | Runtime SA                                         |
| ------------------------ | -------- | -------------------------------------------------- |
| agw-custom-mcp-dev       | all      | agw-custom-mcp-dev                                 |
| agw-fx-mcp-dev           | all      | agw-fx-mcp-dev                                     |
| agw-gw-internal-dev      | internal | agw-gw-internal-dev                                |
| agw-gw-mgmt-dev          | internal | agw-gw-mgmt-dev                                    |
| agw-gw-public-dev        | all      | agw-gw-public-dev                                  |
| agw2-gateway             | internal | agw2-gateway (+ alloydb-auth-proxy sidecar)        |
| agw2-management-api      | internal | agw2-management-api (+ alloydb-auth-proxy sidecar) |
| jev                      | all      | jev-runtime                                        |
| mcp-routing-poc-broker   | all      | mcp-routing-poc-broker                             |
| mcp-routing-poc-router   | all      | mcp-routing-poc-router                             |
| mcp-routing-poc-server-1 | all      | mcp-routing-poc-server1                            |
| mcp-routing-poc-server-2 | all      | mcp-routing-poc-server2                            |

No IAP annotation was set on any of these services.

**3 Cloud Run jobs**, all agent-gateway: `agw2-db-setup`, `agw2-migrate`, `agw2-proxy-check`.

## Service accounts

**81** accounts in the project. Agent-works accounts already present (all enabled):

- Terraform: `aw-tf-bootstrap`, `aw-tf-identity`, `aw-tf-dev`, `aw-tf-plan`
- Runtime: `aw-web`, `aw-api`, `aw-tool-broker`, `aw-deployer`, `aw-workflow`, `aw-scheduler`

Optional accounts from the Terraform design are **absent**: `aw-analytics`, `aw-agent`, `aw-worker`.

**User-managed keys: 0** on every account, including the aw-\* set.

Impersonation (TokenCreator) on the Terraform accounts:

- `aw-tf-bootstrap`, `aw-tf-dev`, `aw-tf-plan`: `user:yu.ishikawa@<org-domain>`
- `aw-tf-identity`: Yu and `group:data-engineering@<org-domain>`
- `aw-tf-plan` also has Workload Identity User for `aw-github` attribute.access=`plan`
- `aw-deployer` has Workload Identity User for `aw-github` attribute.access=`dev`
- `aw-tf-dev` has `serviceAccountUser` on the runtime accounts; `aw-deployer` also has it on `aw-web` and `aw-api`

## IAP

One brand exists: `projects/950499514451/brands/950499514451`, application title `test-oauth-consent`, support email `internal-iap-manager@<org-domain>`. **Zero OAuth clients.** The IAP OAuth Admin API is deprecated (gcloud warning; shutdown March 19, 2026). A brand cannot be deleted once created.

## Artifact Registry

**17** Docker repositories. Agent-works: `aw-images` in `asia-northeast1` **already exists and is empty** (0 images). Other occupied repos belong to other projects (agw, mcp, sbom-verify, agent-platform-demo, etc.).

## Cloud SQL / Firestore / Workflows

- Cloud SQL instances: **none**
- Firestore: API off, not listed
- Cloud Workflows: **none**

## Secret Manager

**17** secrets (names only). Terraform-relevant:

- `drive-worker-token` — present, label `goog-terraform-provisioned=true`, user-managed replication, created 2026-10-15
- `oauth-client-secret` — **missing** (the name `environments/dev` is documented to create)
- `google-oauth-client-id` and `google-oauth-client-secret` exist (also terraform-provisioned labels) but those names are not the agent-works module’s `oauth-client-secret`

The other 14 names are from other stacks (agw2, mcp, cursor, openmetadata, openrouter, etc.). No secret values were read.

## WIF

Three pools, all ACTIVE:

1. `aw-github` (display: “Agent Works GitHub”) with provider `github`, issuer `https://token.actions.githubusercontent.com`. Attribute condition pins `yu-iskw/agent-works`, and splits `dev` (deploy-dev.yml on `main` + environment `dev`) vs `plan` (infra-plan.yml on pull_request or workflow_dispatch on `main`). This matches the repo’s identity/dev design.
2. `github-oidc-pool` / provider `github-oidc-provider` (generic GitHub OIDC, not agent-works-specific).
3. `<sandbox-project>.svc.id.goog` (default GCE identity namespace; providers list not supported).

## Enabled APIs

**127** enabled. Relevant to the demo:

- On: Run, IAM, IAM Credentials, Artifact Registry, Secret Manager, IAP, Vertex AI (`aiplatform`), Drive, Docs, Gmail, Calendar, Cloud SQL Admin, Service Networking, Compute, VPC Access, Cloud Scheduler, Workflows, Storage, Resource Manager, STS, Service Usage, Org Policy, KMS, …
- **Off (gaps for Track B / ADR 0009):** `cloudidentity.googleapis.com`, `cloudtasks.googleapis.com`, `firestore.googleapis.com`

## Networking already present

- VPC `aw-dev` exists (custom mode, no auto subnets, REGIONAL routing). Subnet `aw-dev-direct` in `asia-northeast1`, CIDR `10.80.0.0/24`, Private Google Access on.
- 11 networks and 52 subnets overall; 1 VPC connector (`mcp-connector`), unrelated.
- 50 BigQuery datasets, unrelated except as project noise.
- 1 Cloud Scheduler job: `agw2-proxy-check-daily` (09:00 Asia/Tokyo), unrelated.
- 2 KMS keyrings: `agw2`, `test-column-level-encryption` (no agent-works keyring seen).

## Notable project IAM

**There is no `roles/owner` binding on the project.** Yu (`user:yu.ishikawa@<org-domain>`) has `roles/editor`, unconditioned `roles/resourcemanager.projectIamAdmin`, and `roles/serviceusage.serviceUsageAdmin` (plus Dataplex catalog roles). That is not the Owner binding the runbook assumed for bootstrap.

`aw-tf-*` bindings already match the static analysis in the runbook:

- `aw-tf-identity`: `iam.serviceAccountAdmin`, `iam.workloadIdentityPoolAdmin`
- `aw-tf-dev`: `run.admin`, `artifactregistry.admin`, `secretmanager.admin`, `iap.admin`, `workflows.admin`, `cloudscheduler.admin`, `logging.configWriter`, custom role `projects/<sandbox-project>/roles/aw_tf_network`, and **two** conditioned `resourcemanager.projectIamAdmin` bindings (`approved-runtime-roles-only-1` and `-2`) limited to the documented allowlists
- `aw-tf-plan`: `roles/viewer`, `iam.securityReviewer`, `secretmanager.viewer`
- `aw-api`: `roles/aiplatform.user` (plus logging/trace/monitoring writers on web/api/broker)

No audit configs are set on the project (`auditConfigs` empty), consistent with `enable_audit_config` defaulting off.

## Drift / collision vs the Terraform code (STATIC comparison, not a plan)

These resources the identity/dev and environments/dev roots would create **already exist**. A first-time apply against empty state would collide. If remote state already tracks them, a later plan should show update-in-place or no-op — that still needs a real plan (blocked until Yu decides on impersonation).

Already present and name-colliding with the design:

- All required bootstrap and identity service accounts listed above
- WIF pool `aw-github` and provider `github`, with the expected repo/workflow pin
- Artifact Registry repo `aw-images` (empty)
- VPC `aw-dev` and subnet `aw-dev-direct` with PGA
- Secret container `drive-worker-token`
- The aw-tf IAM bindings listed above

Not yet present (pass-2 / runtime):

- Cloud Run services `aw-web`, `aw-api`, `aw-tool-broker`
- Secret container `oauth-client-secret`
- IAP OAuth client
- Cloud SQL (off by design)
- Workflows
- Images in `aw-images`
- `cloudidentity.googleapis.com`

The project is a busy shared sandbox (agent-gateway, MCP routing, sbom, dataflow, …). Future applies must be narrowly scoped so they do not disturb those resources. `enable_audit_config` and `enable_default_sa_deprivilege` should stay off unless Yu decides otherwise, because they are project-wide.
