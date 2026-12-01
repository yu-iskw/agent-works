# agent-works demo runbook for GCP project `<sandbox-project>`

Status: PLAN ONLY. Nothing here has been applied, deployed or pushed. Date: 2026-12-02. Worktree `demo-sandbox`, branch `yu-iskw/demo-sandbox`, base `421d30e`.

**Goal.** Show every user-facing capability of agent-works that can honestly be shown in `<sandbox-project>`, and say plainly what cannot.

**Evidence status.** Sections marked `STATIC` come from reading the repo. They are not a plan and not an inventory. Section 3 is a read-only inventory taken at 2026-12-02 07:15 JST. Only the Terraform plans (section 4) stay `BLOCKED`, because Yu has not decided how plan may authenticate (see `docs/plans/evidence/BLOCKED.md`). Statements marked `GUESS` are inference.

## 0. Headline

1. Cloud deploy of a working aw-web and aw-api is not achievable from the repo as written. `README.md` says nothing is deployed to a live dev URL, and issue #24 is held until real adapters exist. A production-mode aw-api refuses to boot without real `DATABASE_URL`, `DRIVE_URL`, `LLM_URL`, `OAUTH_URL`, `IAP_JWKS_URL`, `IAP_ISSUER`, `IAP_AUDIENCE` and a directory provider (`apps/api/src/startup/providers.ts`). Terraform provides none of the database, Drive or OAuth services (Cloud SQL is off by design, D1).
2. The demo therefore has two tracks.
   - **Track A, local Compose with real Vertex AI in `<sandbox-project>`.** The only path the repo documents end to end. Drive, Docs and identity are faked.
   - **Track B, infrastructure walkthrough.** Bootstrap, identity/dev and environments/dev, WIF, Artifact Registry, image build. Stop before the aw-api deploy, or state clearly that the production adapters are missing.
3. The project (number `950499514451`) already holds most of Track B's bootstrap and identity layer: the `aw-tf-*` and `aw-*` service accounts, WIF pool `aw-github`, `aw-images` (empty), VPC `aw-dev` and `drive-worker-token`. No `aw-web`, `aw-api` or `aw-tool-broker` services exist yet. It is a busy shared sandbox, so every apply must stay narrow (section 3.3).
4. Status of the decisions behind this: ADR 0006, 0007 and 0009 are still **Proposed**, though the code for 0009 is merged (#209). All enterprise-production-v1 stage gates G1 to G4 are recorded NO-GO. `docs/evals/README.md` says the eval gate has not passed against real services.

## 1. Prerequisites

### 1.1 Tools on the demo machine

Docker with Compose, Node 24.13.0 (`.node-version`), pnpm, `gcloud`, Terraform. The pin in `infra/terraform` is `>=1.16.5,<1.17.0` with google provider `8.5.0`. The supervisor's offline `init -backend=false` and `validate` ran with the Mac's `/opt/homebrew/bin/terraform` v1.16.5, which satisfies the pin. The `v1.14.0` seen earlier was the Claude sandbox's own binary, which is not used for real runs. Resolved, no action for Yu.

### 1.2 Admin steps only Yu can do

Nobody else can do these, and no agent may.

1. **Keep gcloud authenticated, and fix the local SSL bug.** The inventory ran, so credentials work again. For Track A run `gcloud auth application-default login` and `gcloud auth application-default set-quota-project <sandbox-project>`. `gcloud storage ls` and `buckets list` crash locally with `module 'ssl' has no attribute 'PROTOCOL_TLSv1'`. Fix the gcloud Python before any bucket command. Until then the state bucket's existence is unknown.
2. **Enable Vertex.** `aiplatform.googleapis.com` must be on, and Yu's ADC identity needs `roles/aiplatform.user` on the project. Track A needs this before any Terraform. Re-probe `gemini-4-hydrogen` on the `global` endpoint right before the demo (ADR 0008, `docs/spikes/agent-platform/model.md`). Fallback model is `gemini-3.8-flash`. Both can be retired on notice.
3. **Billing and org policy checks.** Confirm an active billing account. Check org constraints that could block SA creation, WIF providers, IAP on `run.app`, or `iam.allowedPolicyMemberDomains`.
4. **Bootstrap.** The inventory shows the project has **no `roles/owner` binding**. Yu holds `roles/editor`, an unconditioned `roles/resourcemanager.projectIamAdmin` and `roles/serviceusage.serviceUsageAdmin`. The bootstrap resources already appear to exist (section 3.3), so no first-time apply may be needed. If one is, Yu decides whether Editor plus `projectIamAdmin` is enough, and reviews every saved plan. There is no Owner binding to remove afterwards.
5. **Cloud Identity groups** (Track B, ADR 0009). Create `agent-users-dev`, `agent-reviewers-dev` and `agent-admins-dev`, with reviewers and admins nested in users. Assign the Groups Reader admin role to `aw-api@<sandbox-project>.iam.gserviceaccount.com` by hand. Terraform creates no Workspace objects.
6. **IAP OAuth client.** The brand already exists (`test-oauth-consent`, support `internal-iap-manager@<org-domain>`) and cannot be deleted. There are 0 OAuth clients, and the IAP OAuth Admin API is deprecated, so Yu may need to create the client in the console.
7. **Secrets.** `drive-worker-token` exists. `oauth-client-secret` is missing, while `google-oauth-client-id` and `google-oauth-client-secret` exist under other names. Yu decides whether to reuse those or let Terraform create `oauth-client-secret`, then adds any values out of band. Also enable `cloudidentity.googleapis.com` (off today, needed for ADR 0009) through the dev root or by hand.
8. **GitHub environment `dev`**: required reviewer Yu, deploy branch `main`, variables `TF_PROJECT_ID`, `DEPLOY_WIF_PROVIDER`, `DEPLOYER_SA`. For read-only plan CI also `TF_PLAN_WIF_PROVIDER`, `TF_PLAN_SA`, `TF_PROJECT_NUMBER`, `TF_BILLING_ACCOUNT_ID`, `TF_STATE_BUCKET`.
9. **Decisions that are Yu's alone:** accept or reject ADR 0007 and 0009 (`manage-adr`), the global-stop sign-off (#102), and the operator approval request (`docs/plans/enterprise-production-v1/dep-01/operator-approval.md`).
10. Domain-wide delegation is NOT used. ADR 0009 rejected it.

### 1.3 Values still missing (see Open gaps)

The project number is now known: `950499514451`. Still missing: a real break-glass group, the Workspace domain, `iap_members`, and the two real test users. Yu's user principal is `user:yu.ishikawa@<org-domain>` (seen in the project IAM policy). Confirm it before using it as `operator_member`.

## 2. Apply order (STATIC, from `infra/terraform/DESIGN.md` section 6 and `docs/runbooks/terraform-bootstrap.md`)

Every apply is human only. Agents may run offline `fmt`, `validate` and `test`.

| #   | Step                                                       | Executes as                          | Notes                                                                                                                                                         |
| --- | ---------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Offline checks                                             | anyone                               | `terraform -chdir=infra/terraform fmt -check -recursive`; per root `init -backend=false`, `validate`, `test`; `node --test infra/terraform/evidence.test.mjs` |
| 1   | Read-only pre-checks                                       | Yu                                   | done, see section 3 (bucket list, Firestore and Cloud Tasks skipped)                                                                                          |
| 2   | `infra/terraform/bootstrap`                                | Yu's user ADC                        | local state first, then `init -migrate-state` to GCS prefix `bootstrap`, bucket `<sandbox-project>-tfstate`, impersonating `aw-tf-bootstrap`                    |
| 3   | `infra/terraform/identity/dev`                             | `aw-tf-identity`                     | backend prefix `identity/dev`, bucket and impersonation passed with `-backend-config`                                                                         |
| 4   | `infra/terraform/environments/dev`, pass 1 (`images = {}`) | `aw-tf-dev`                          | backend prefix `dev`; reads identity state via `data.terraform_remote_state.identity`                                                                         |
| 5   | Secret versions                                            | Yu                                   | out of band                                                                                                                                                   |
| 6   | GitHub environment and variables                           | Yu                                   | section 1.2 item 8                                                                                                                                            |
| 7   | Build Dev Images                                           | GitHub Actions, WIF as `aw-deployer` | `.github/workflows/build-dev-images.yml`, `workflow_dispatch` on `main`, input `sha` of 40 hex. Fails at the WIF step until step 3 is applied                 |
| 8   | dev root, pass 2                                           | `aw-tf-dev`                          | add digest-pinned `images`, `service_env`, `service_secret_env`, `iap_members`                                                                                |
| 9   | Deploy Dev                                                 | GitHub Actions                       | `.github/workflows/deploy-dev.yml`; updates two Cloud Run revisions only                                                                                      |
| 10  | Dev e2e                                                    | operator workstation                 | section 4, capability 11                                                                                                                                      |
| 11  | Optional flags                                             |                                      | enable the bootstrap flag before the matching dev flag                                                                                                        |
| 12  | Review Yu's direct roles (no Owner exists)                 | Yu                                   | decide whether Editor and unconditioned `projectIamAdmin` stay                                                                                                |

**Blocker for steps 8 to 10.** aw-api cannot become ready in `AW_MODE=production` without the real providers. Treat them as stretch. Stop after step 7 for the demo.

### 2.1 What each root would create (STATIC analysis, NOT a plan)

Counts are unknown until a plan runs.

- **bootstrap.** APIs (iam, iamcredentials, storage, serviceusage, cloudresourcemanager, orgpolicy). State bucket `<sandbox-project>-tfstate` (asia-northeast1, versioning on, public access prevention, `force_destroy=false`). Service accounts `aw-tf-identity`, `aw-tf-dev`, `aw-tf-plan`, `aw-tf-bootstrap`. TokenCreator bindings for Yu (each SA) and the break-glass group (`aw-tf-identity` only). Custom roles and the conditioned `projectIamAdmin` grant on `aw-tf-dev`. Optional guards, audit config, default-SA deprivilege and budget IAM, all off by default.
- **identity/dev.** Runtime SAs `aw-deployer`, `aw-web`, `aw-api`, `aw-tool-broker`, `aw-workflow`, `aw-scheduler` (optional `aw-analytics`, `aw-agent`, `aw-worker`). `iam.serviceAccountUser` attach bindings. WIF pool `aw-github` with provider `github`, plus `deployer_wif` and `plan_wif` bindings.
- **environments/dev.** Project APIs (run, artifactregistry, secretmanager, iap, aiplatform, drive, docs, gmail, calendar-json, cloudidentity). `project_iam` runtime grants. Artifact Registry `aw-images` with immutable tags. Secret containers. With `enable_network` and images: aw-web (IAP on), aw-api and tool-broker (internal ingress only), IAP accessor bindings, directory alert module.

## 3. Current state of `<sandbox-project>` (read-only inventory, 2026-12-02 07:15 JST)

Source: `docs/plans/evidence/CURRENT-STATE.md` (supervisor summary) and raw outputs in `docs/plans/evidence/inventory/`. Collected from the Mac shell with `describe`, `list` and `get-iam-policy` only. No secret values, no impersonation, no writes. Project number **950499514451**, state ACTIVE, parent folder `875918044768`. I did not re-run any command. Everything below is the supervisor's evidence.

### 3.1 Counts by resource type

| Resource             | Finding                                                                                                                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cloud Run services   | 12, all `asia-northeast1`, none agent-works (`agw-*`, `agw2-*`, `jev`, `mcp-routing-poc-*`). No IAP annotation on any. 3 jobs, all agent-gateway                                                                                                             |
| Service accounts     | 81. Present: `aw-tf-bootstrap`, `aw-tf-identity`, `aw-tf-dev`, `aw-tf-plan`, `aw-web`, `aw-api`, `aw-tool-broker`, `aw-deployer`, `aw-workflow`, `aw-scheduler`. Absent (optional): `aw-analytics`, `aw-agent`, `aw-worker`. User-managed keys: 0 everywhere |
| IAP                  | 1 brand (`projects/950499514451/brands/950499514451`, title `test-oauth-consent`, support `internal-iap-manager@<org-domain>`), 0 OAuth clients                                                                                                               |
| Artifact Registry    | 17 Docker repos. `aw-images` (`asia-northeast1`) exists and holds 0 images                                                                                                                                                                                   |
| Cloud SQL, Workflows | none                                                                                                                                                                                                                                                         |
| Firestore            | not listed (API off)                                                                                                                                                                                                                                         |
| Secret Manager       | 17 secrets, names and metadata only. `drive-worker-token` present. `oauth-client-secret` missing. `google-oauth-client-id` and `google-oauth-client-secret` exist under other names                                                                          |
| WIF                  | 3 pools. `aw-github` with provider `github`, `github-oidc-pool` with `github-oidc-provider`, and the default `<sandbox-project>.svc.id.goog`                                                                                                                   |
| Enabled APIs         | 127. Off: `cloudidentity.googleapis.com`, `cloudtasks.googleapis.com`, `firestore.googleapis.com`                                                                                                                                                            |
| Networking           | VPC `aw-dev` (custom mode) with subnet `aw-dev-direct` (`10.80.0.0/24`, Private Google Access on). 11 networks and 52 subnets overall                                                                                                                        |
| Other                | 1 Cloud Scheduler job (`agw2-proxy-check-daily`, unrelated), 2 KMS keyrings (no agent-works keyring), 50 BigQuery datasets (unrelated), 1 VPC connector (`mcp-connector`, unrelated)                                                                         |

### 3.2 Inventory exceptions (not collected)

1. `gcloud storage buckets list` crashed locally with `module 'ssl' has no attribute 'PROTOCOL_TLSv1'`, the same local gcloud and Python SSL bug as `storage ls`. It was skipped. **Bucket names are unknown, including whether `<sandbox-project>-tfstate` exists.**
2. Firestore API is not enabled. The first call offered to enable it, which is a write, so the supervisor aborted. Databases were not listed. This is "skipped", not "empty".
3. Cloud Tasks API is not enabled. The list call failed. Nothing was enabled.
4. `providers list` is not supported on the default pool `<sandbox-project>.svc.id.goog`. The two user-managed pools listed fine.

### 3.3 Surprises and collisions versus the Terraform design (STATIC comparison, not a plan)

1. **Bootstrap and identity look already applied.** All required `aw-tf-*` and runtime `aw-*` service accounts exist. WIF pool `aw-github` with provider `github` is live and pinned to `yu-iskw/agent-works`, split into `dev` (deploy workflow on `main` with environment `dev`) and `plan` (plan workflow). Artifact Registry `aw-images`, VPC `aw-dev`, subnet `aw-dev-direct` and the secret `drive-worker-token` exist. A fresh apply against empty state would collide with all of them. Whether remote state tracks them is unknown, because the state bucket could not be listed.
2. **Pass 2 has not happened.** No `aw-web`, `aw-api` or `aw-tool-broker` services exist, and `aw-images` has 0 images.
3. **`oauth-client-secret` is missing.** The agent-works module would create that name. `google-oauth-client-id` and `google-oauth-client-secret` exist under different names, so they will not satisfy it.
4. **IAP brand exists, with 0 OAuth clients.** The brand cannot be deleted. The IAP OAuth Admin API is deprecated (gcloud warning, shutdown March 19, 2026), so creating a client may not work through that API.
5. **`cloudidentity.googleapis.com` is OFF.** ADR 0009 needs it for the Groups API.
6. **There is no `roles/owner` on the project.** Yu has `roles/editor`, an unconditioned `roles/resourcemanager.projectIamAdmin`, and `roles/serviceusage.serviceUsageAdmin`. The runbook's earlier Owner assumption was wrong.
7. **TokenCreator is already granted.** Yu holds it on all four `aw-tf-*` accounts. `group:data-engineering@<org-domain>` also holds it on `aw-tf-identity`, a wider grant than the design's break-glass group. Check whether that is intended.
8. **`aw-tf-*` IAM matches the design.** `aw-tf-dev` holds `run.admin`, `artifactregistry.admin`, `secretmanager.admin`, `iap.admin`, `workflows.admin`, `cloudscheduler.admin`, `logging.configWriter`, the custom role `aw_tf_network`, and two conditioned `projectIamAdmin` bindings (`approved-runtime-roles-only-1` and `-2`). `aw-tf-identity` holds `serviceAccountAdmin` and `workloadIdentityPoolAdmin`. `aw-tf-plan` holds `viewer`, `iam.securityReviewer` and `secretmanager.viewer`. `aw-api` holds `aiplatform.user`.
9. **No audit configs are set** (`auditConfigs` empty), consistent with `enable_audit_config` defaulting off.
10. **This is a busy shared sandbox** (agent-gateway, MCP routing, sbom, dataflow and more). Keep `enable_audit_config` and `enable_default_sa_deprivilege` off unless Yu says otherwise, because both are project-wide. Scope any future apply narrowly.

### 3.4 Effect on the apply order

Steps 2 and 3 of section 2 (bootstrap and identity) probably need no apply. Re-planning them is the first job once plan authentication is decided. Step 4 (dev pass 1) is partly done: network, `aw-images` and `drive-worker-token` exist, and `oauth-client-secret` does not. Build Dev Images (step 7) should be able to authenticate through WIF already. That is inferred from the live provider, not tested.

## 4. Terraform plans (BLOCKED: needs Yu to decide how plan may authenticate)

Both roots set `impersonate_service_account` in the backend and providers (`aw-tf-identity`, `aw-tf-dev`). Impersonation is forbidden in this run, so no plan could run. Offline `init -backend=false` and `validate` passed for both roots (`docs/plans/evidence/terraform-offline/`). That proves syntax only. There are no add, change or destroy counts.

Commands to run once unblocked, by an authorised principal (see GAP 2), from the repo root:

```bash
cd infra/terraform/identity/dev
terraform init -backend-config="bucket=<sandbox-project>-tfstate" \
  -backend-config="impersonate_service_account=aw-tf-identity@<sandbox-project>.iam.gserviceaccount.com"
terraform plan -out=$HOME/.local/state/orca-runner/agent-works/demo-sandbox/identity-dev.tfplan
terraform show -no-color $HOME/.local/state/orca-runner/agent-works/demo-sandbox/identity-dev.tfplan \
  > ../../../../docs/plans/evidence/terraform/identity-dev.plan.txt

cd ../../environments/dev   # needs project_number=950499514451, state_bucket, images={} in untracked tfvars
terraform init -backend-config="bucket=<sandbox-project>-tfstate" \
  -backend-config="impersonate_service_account=aw-tf-dev@<sandbox-project>.iam.gserviceaccount.com"
terraform plan -out=$HOME/.local/state/orca-runner/agent-works/demo-sandbox/environments-dev.tfplan
terraform show -no-color ... > docs/plans/evidence/terraform/environments-dev.plan.txt
```

The bootstrap root runs as Yu's ADC and has no backend until migrated, so its plan is the only one that needs no impersonation. Its state is unknown: the bootstrap resources already exist, but the state bucket could not be listed, so a local-state plan would show them all as creates. Do not read that as real drift.

Before keeping any plan text in git, grep it for sensitive values. Review each plan for destroy or replace actions. If `init` would create a bucket, or the backend does not exist, stop. Given section 3.3, the first plans are likely to show no-ops or updates if state tracks the existing resources, and collisions if it does not. Neither outcome is known. There are no add, change or destroy counts.

## 5. Risk flags from static analysis (not from a plan)

**Service-account keys.** None. `google_service_account_key` appears nowhere in `infra/terraform`. Impersonation is mandatory by repo rule.

**Owner and Editor.** No grants in code. `modules/project_iam` rejects `roles/owner` and `roles/editor`. Live IAM (section 3.3) shows no Owner binding at all. Yu holds `roles/editor` and an unconditioned `projectIamAdmin`, both outside Terraform. That unconditioned grant is wider than the allowlisted one on `aw-tf-dev`. Flag it for Yu's decision.

**Live IAM matches the design.** `aw-tf-*` bindings, including two conditioned `projectIamAdmin` allowlists on `aw-tf-dev`, are as the code describes. TokenCreator on `aw-tf-identity` also goes to `group:data-engineering@<org-domain>`. Check that against the design's break-glass group.

**Admin-level roles (all need Yu's decision before the first apply).**

| Principal             | Role                                                                                                                                                                           | Concern                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `aw-tf-identity`      | `iam.serviceAccountAdmin`, `iam.workloadIdentityPoolAdmin`                                                                                                                     | can mint SAs and WIF trust                                                                         |
| `aw-tf-dev`           | `run.admin`, `artifactregistry.admin`, `secretmanager.admin`, `iap.admin`, `workflows.admin`, `cloudscheduler.admin`, `serviceusage.serviceUsageAdmin`, `logging.configWriter` | broad project admin set                                                                            |
| `aw-tf-dev`           | `resourcemanager.projectIamAdmin`, conditioned to an allowlist of runtime roles                                                                                                | DESIGN.md section 11 says it stays powerful. Verify the condition in the console on first live use |
| `aw-tf-plan`          | `viewer`, `iam.securityReviewer`, `secretmanager.viewer`, bucket-wide `objectViewer`                                                                                           | reads all state, including bootstrap                                                               |
| Yu, break-glass group | `iam.serviceAccountTokenCreator` on the tf SAs                                                                                                                                 | impersonation path                                                                                 |
| `aw-api`              | `aiplatform.user`                                                                                                                                                              | runtime, expected                                                                                  |

**Destroy and replace risk.**

- `deletion_protection = true`, hard-coded, on Cloud Run services, Cloud SQL and Workflows. Teardown needs a code edit and apply first.
- `prevent_destroy` on the KMS key. `force_destroy = false` on the state bucket and the worker artifact bucket.
- Artifact Registry `aw-images` has `immutable_tags = true`. Re-pushing a tag fails.
- Image drift. `deploy-dev.yml` updates Cloud Run directly, so the next plan shows drift until tfvars `images` matches.
- `enable_audit_config` is authoritative for allServices audit config in this project. `enable_default_sa_deprivilege` removes Editor from default SAs. Both are off by default. Keep them off unless Yu decides otherwise.
- The project itself is adopted with `data "google_project"` and is never created or destroyed. APIs have `disable_on_destroy=false`.
- WIF is pinned to `yu-iskw/agent-works` (validation in `modules/github_wif`). Workflows must run from `refs/heads/main` with environment `dev`.
- A role outside the conditioned allowlist makes the first dev apply fail.

## 6. Demo script per capability

Tracks: A is local, B is cloud. Budget note: real Vertex calls are capped at 600 for the M1 and UI campaign (`wb_model_calls` ledger) and 150 for P0 (`AW_P0_MAX_MODEL_CALLS`). Run `pnpm ui:doctor` first and read the remaining count.

Set the project for Track A: `AW_P0_GOOGLE_CLOUD_PROJECT=<sandbox-project>` and `AW_M1_GOOGLE_CLOUD_PROJECT=<sandbox-project>`. The docs default to `your-gcp-project-id`.

| #   | Capability                                             | Track                    | Run                                                                                                                                                                                   | Expected evidence                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Fake-stack ask flow, citations, audit                  | A                        | `pnpm dev:up --wait`. Ports 8081 to 8086. Header `x-fake-user: alice`. `POST /` with `question` and `requestId` from `GET /`                                                          | `e2e/stack/smoke.mjs` reports 8/8 healthy. Playwright `e2e/web/skeleton.spec.ts`, `citations.spec.ts`. Audit route response. Fully fake model                                                                                                              |
| 2   | P0 governed workbench with real Gemini                 | A                        | `pnpm p0:up`, open `http://localhost:8180`. Run the flagship October-incident task. Then `docker compose -f compose.p0.yaml exec -T api node apps/api/dist/workbench/vertex-smoke.js` | Smoke prints project `<sandbox-project>`, location `global`, model, returned `modelVersion`, `responseId`, latency. UI shows cited evidence, one exact write approval, then the result. Refresh keeps state. Drive, Docs and identity are labelled simulated |
| 3   | M1 and UI personal teammates, three workflows          | A                        | `pnpm ui:doctor -- --vertex`, `pnpm ui:up`, `http://localhost:8281`. Seed with `pnpm ui:seed-review -- --member=review1 --with-approval` (about 8 model calls)                        | Decision brief, metrics, engineering proposal. Cross-segment ids return 404. `pnpm ui:evidence` writes `artifacts/ui/evidence-index.md`. Mock identity, Drive, BigQuery, GitHub                                                                            |
| 4   | Payload-bound approvals                                | A                        | in the dev stack, `/approvals/:id` and `/approvals/workspace/:id`                                                                                                                     | `e2e/security/approval.spec.ts`, `self-approval.spec.ts`, `e2e/adversarial/approval-payload-change.spec.ts`. `gmail.send` is always denied. Fake workspace on port 8087                                                                                    |
| 5   | Scheduling                                             | A                        | `/schedules` page, or `aw schedule preview\|create\|pause\|resume\|runs` with an `AW_SCHEDULE_CONFIG` JSON                                                                            | `apps/api/src/routes/schedules-routes.test.ts`, `docs/scheduling/verification.md`. Cloud Scheduler is an offline stub. Live proof is AWAITING_OPERATOR                                                                                                     |
| 6   | Drive access with ACL awareness                        | A                        | adversarial specs against the fake Drive                                                                                                                                              | `e2e/adversarial/cross-user-doc.spec.ts`, `hostile-drive-file.spec.ts`, `e2e/security/retrieval.spec.ts`. Real Drive is not wired into any deploy                                                                                                          |
| 7   | Groups, IAP and roles (ADR 0009)                       | A for logic, B for proof | fake directory on 8086. Specs `e2e/adversarial/group-loss-mid-task.spec.ts`, `e2e/security/identity.forged.spec.ts`                                                                   | Role changes follow group membership with a 60 s cache. Cloud proof (outsider gets 403 on the run.app URL, two real users) is blocked by GAPs 5 and 6                                                                                                      |
| 8   | Admin console and kill switches                        | A                        | `/admin`, or `aw admin list\|suspend\|resume --confirm`                                                                                                                               | `e2e/web/admin.spec.ts`. Suspension scopes: global, team, user, agent, skill, model, tool. Docs say the operator drill has not run                                                                                                                         |
| 9   | Skills                                                 | A                        | `agents/skills/incident-analysis`, plus built-in `meeting-prep`                                                                                                                       | `e2e/web/incident.spec.ts`, `e2e/contract/incident-flow.contract.test.ts`. Suspend the skill in the admin console to show the pin                                                                                                                          |
| 10  | Evals and release gate                                 | A                        | `node scripts/release-gate.mjs`, then `--regression leak` and `--regression unapproved-call`                                                                                          | The two regression seeds must exit 1. Thresholds are `UNAPPROVED_PLACEHOLDER`. The gate has not passed against real services. `--mode live` spends paid calls, so skip it unless Yu agrees                                                                 |
| 11  | Marketplace and connector gateway (ADR 0006, Proposed) | A                        | `pnpm m1:up` marketplace pages; `pnpm m1:e2e:bots`                                                                                                                                    | `apps/web/app/m1/marketplace.test.tsx`, `e2e/m1/local/catalog.spec.ts`. Runtime manager is fake                                                                                                                                                            |
| 12  | Memory, governance, ops                                | A                        | `/memory`, governance routes, `AW_OPS_DASHBOARD=on`                                                                                                                                   | `e2e/adversarial/memory-deletion-deferred.spec.ts`. Phase 3 gates D-01 to D-12 are all open                                                                                                                                                                |
| 13  | Security and adversarial negatives                     | A                        | `pnpm exec playwright test --config e2e/playwright.config.ts --project adversarial`                                                                                                   | forged system policy, egress denied, duplicate delivery, model unavailable                                                                                                                                                                                 |
| 14  | Durable tasks on Cloud Workflows (opt-in)              | B                        | needs `enable_workflows` in bootstrap and dev                                                                                                                                         | `e2e/dev/workflow-cloud.spec.ts` with `WORKFLOW_CLOUD_OPERATOR_TESTS=1`. I did not read `cloud-workflows-dev.md` in full                                                                                                                                   |
| 15  | Keyless Terraform as a demo                            | B                        | `node infra/terraform/evidence.mjs`, `terraform test` per root, `infra.yml`                                                                                                           | `evidence-artifacts/`, mock-provider tests, read-only plan CI. WIF and image build from step 7                                                                                                                                                             |
| 16  | Cloud dev e2e (stretch, blocked)                       | B                        | `playwright -c e2e/playwright.dev.config.ts` with `AW_DEV_URL`, `AW_DEV_API_URL`, `AW_DEV_ID_TOKEN_A`, `AW_DEV_ID_TOKEN_B`, `AW_DEV_DEPLOY_SUMMARY`, `AW_DEV_EXPECTED_SHA`            | `identity-smoke`, `cross-user`, `direct-url` specs. Blocked by section 0                                                                                                                                                                                   |

**Inconsistency to check.** `docs/m1/NEXT_MILESTONE.md` names `gemini-3.8-flash`, while ADR 0008 and the READMEs default to `gemini-4-hydrogen`. `pnpm ui:doctor` shows which one is live.

**Suggested session shape.**

1. Session 1, 15 to 20 min, no cloud changes: capabilities 1, 4, 5, 8 and 7 on the fake stack.
2. Session 2, real Gemini: capability 2, then 3. Check the ledger first.
3. Session 3, infrastructure: sections 2 and 5 as a walkthrough, plus capability 15. Stop before aw-api deploy.
4. Evals: capability 10, with the placeholder thresholds stated.

## 7. Teardown

The repo has no teardown runbook. Everything below is inference (GUESS).

- **Local.** `pnpm dev:down`, `pnpm p0:down`, `docker compose -f compose.p0.yaml down -v`. `pnpm m1:reset -- --yes-delete-m1-volumes` deletes the call ledger, so run it only after the campaign. There is no UI reset command.
- **Cloud, only if Track B was applied.** Order: dev root, then identity root, then bootstrap. Flip `deletion_protection` in code and apply before `destroy`. Empty the versioned state bucket by hand before removing it. Bootstrap teardown has no Owner binding to fall back on (none exists), so it needs Yu's Editor plus `projectIamAdmin` or the break-glass path. Much of the layer is shared project infrastructure that may predate this demo, so do not tear it down without Yu's say. APIs stay enabled. The project is never destroyed.
- **Verify clean (read-only).** `gcloud run services list`, `gcloud iam service-accounts list`, `gcloud iam workload-identity-pools list --location=global`, all with `--project <sandbox-project>`.

## 8. Risks

1. **Over-claiming.** Do not describe the cloud as a working deployment. The repo says it is not. Say which surfaces are faked.
2. **Model retirement.** `gemini-4-hydrogen` and the fallback can be retired on notice. The `global` endpoint gives no Japan residency (ADR 0008).
3. **Spend.** Vertex calls cost money. Ledgers cap them at 150 (P0) and 600 (M1 and UI). Cloud Run and Artifact Registry costs are small but real. ADR 0003 allows no spending cap, and a budget may alert only.
4. **Privilege.** The conditioned `projectIamAdmin` on `aw-tf-dev` is the sharpest edge. The condition has never been verified in this project.
5. **One-way doors.** The IAP brand cannot be deleted. Immutable image tags cannot be overwritten. Hard-coded `deletion_protection` makes teardown a two-step apply.
6. **Org policy.** Domain-restricted sharing could block IAP group principals (GUESS).
7. **Proposed ADRs.** 0006, 0007 and 0009 have merged code but are not Accepted. Demoing them does not accept them.
8. **Credentials.** Local Compose mounts host ADC read-only into `api`. Use Yu's own ADC and never a key file (the probe rejects key files).

## 9. Open gaps (questions for Yu)

1. **RESOLVED. GCP reads.** The supervisor ran the inventory at 07:15 JST (section 3). Three items were skipped: bucket list (local SSL bug), Firestore (API off, enabling is a write) and Cloud Tasks (API off). Open follow-up: Is knowing whether `<sandbox-project>-tfstate` exists worth fixing the local gcloud Python? Options: (a) fix it and rerun `buckets list`; (b) Yu runs `gcloud storage buckets list --project <sandbox-project>` from another shell. **Recommended: (b).** It is quick and avoids touching the supervisor's tooling.
2. **How may `terraform plan` authenticate?** Both roots require impersonating `aw-tf-identity` or `aw-tf-dev`, which is forbidden for this run. Options: (a) Yu runs the plans himself from his terminal with impersonation and shares the saved text; (b) relax the no-impersonation rule for plan only, with `aw-tf-plan` as the identity; (c) use the read-only plan CI (`infra-plan.yml`) after the GitHub variables are set; (d) accept static analysis only. **Recommended: (a) now, (c) later.** (b) needs an explicit rule change from Yu.
3. **Is the demo local, cloud, or both?** Options: (a) Track A plus a Track B walkthrough with no apply; (b) Track A only; (c) Track A, B and the cloud deploy. **Recommended: (a).** (c) needs real-adapter work that does not exist (section 0).
4. **Is bootstrap still in scope?** Revised from the live IAM. There is no `roles/owner` on the project. Yu has `roles/editor`, an unconditioned `projectIamAdmin` and `serviceUsageAdmin`. The bootstrap and identity resources appear already applied (section 3.3). Options: (a) treat bootstrap and identity as done, and only plan them read-only to confirm no drift; (b) re-apply them under Yu's current roles; (c) skip Track B's cloud layer. **Recommended: (a).** A re-apply would collide with live resources if state is missing, and the state bucket's existence is still unknown. Also ask: who created the existing layer, and may the demo build on it?
5. **RESOLVED. Project number** is `950499514451` (project describe, 07:15 JST). Use it for `project_number` and the IAP service agent.
6. **Which values fill `operator_member`, `breakglass_member`, the Workspace domain and the three groups?** `breakglass_member` must be a real group or the binding fails. Options: create dedicated groups; reuse existing ones; stay on Track A so none is needed. **Recommended: stay on Track A until Yu supplies real values.** Placeholders such as `example.invalid` must not reach an apply.
7. **What goes in `iap_members`, and who are the two real test users?** The cross-user proof needs two distinct real users. ADR 0007 limits dev bindings to the C-06 test-tenant identities. Options: the users group; two named users. **Recommended: the group, once it exists.**
8. **How do we fill the production-adapter gap (`DATABASE_URL`, `DRIVE_URL`, `LLM_URL`, `OAUTH_URL`)?** Options: (a) leave undeployed and say so; (b) file an issue for real adapters; (c) point aw-api at in-cloud fakes. **Recommended: (a) plus (b).** (c) would be a code change and is out of scope.
9. **Should ADR 0006, 0007 and 0009 be accepted?** Options: leave Proposed for the demo; accept now. **Recommended: leave Proposed.** The Groups Reader check in dev has not happened.
10. **How much of the Vertex budget may the demo spend?** Options: P0 only (up to 150 calls); P0 plus one UI journey; full journeys (up to 600). **Recommended: P0 plus the seeded review (about 8 calls).**
11. **Terraform version. RESOLVED, no action for Yu.** The supervisor's offline validate ran on the Mac's v1.16.5, which satisfies the pin `>=1.16.5,<1.17.0`. The `v1.14.0` came from the Claude sandbox binary.
12. **Is the Groups, Secret and GitHub setup (sections 1.2 items 5 to 8) wanted for this demo?** Options: only if Track B proceeds past step 7. **Recommended: defer.**
13. **What to do about the shared-project collisions?** `oauth-client-secret` is missing while `google-oauth-client-*` exist, the IAP brand has 0 clients, `cloudidentity.googleapis.com` is off, and `data-engineering@<org-domain>` holds TokenCreator on `aw-tf-identity`. Options: (a) let Terraform create `oauth-client-secret` and leave the old secrets alone; (b) point the config at the existing secrets; (c) leave this to a later session. **Recommended: (a) for the secret, and decide the rest with Yu.** Keep `enable_audit_config` and `enable_default_sa_deprivilege` off. Both are project-wide in a busy shared sandbox.
