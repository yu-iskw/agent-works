# agent-works demo runbook for GCP project `<sandbox-project>`

Status: PLAN ONLY. Nothing here has been applied, deployed or pushed. Date: 2026-12-02. Worktree `demo-sandbox`, branch `yu-iskw/demo-sandbox`, base `421d30e`.

**Goal.** Show every user-facing capability of agent-works that can honestly be shown in `<sandbox-project>`, and say plainly what cannot.

**Evidence status.** Sections marked `STATIC` come from reading the repo. They are not a plan and not an inventory. Section 3 is a read-only inventory taken at 2026-12-02 07:15 JST. Section 4 holds the Terraform plan results from 2026-12-02 08:05 JST (plan only, never applied). Nothing is `BLOCKED` any more, and apply stays forbidden (see `docs/plans/evidence/BLOCKED.md`).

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
| 2   | `infra/terraform/bootstrap`                                | Yu's user ADC                        | local state first, then `init -migrate-state` to GCS prefix `bootstrap`, bucket `<sandbox-project>-tfstate`, impersonating `aw-tf-bootstrap`                  |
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

Source: `docs/plans/evidence/CURRENT-STATE.md` (supervisor summary) and raw outputs in `docs/plans/evidence/inventory/` (the raw `*.json` listings are git-ignored and kept local-only on the host, because they name the organization and other workloads; the summaries in this runbook and in `CURRENT-STATE.md` are the committed record). Collected from the Mac shell with `describe`, `list` and `get-iam-policy` only. No secret values, no impersonation, no writes. Project number **950499514451**, state ACTIVE, parent folder `875918044768`. I did not re-run any command. Everything below is the supervisor's evidence.

### 3.1 Counts by resource type

| Resource             | Finding                                                                                                                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Cloud Run services   | 12, all `asia-northeast1`, none agent-works (`agw-*`, `agw2-*`, `jev`, `mcp-routing-poc-*`). No IAP annotation on any. 3 jobs, all agent-gateway                                                                                                             |
| Service accounts     | 81. Present: `aw-tf-bootstrap`, `aw-tf-identity`, `aw-tf-dev`, `aw-tf-plan`, `aw-web`, `aw-api`, `aw-tool-broker`, `aw-deployer`, `aw-workflow`, `aw-scheduler`. Absent (optional): `aw-analytics`, `aw-agent`, `aw-worker`. User-managed keys: 0 everywhere |
| IAP                  | 1 brand (`projects/950499514451/brands/950499514451`, title `test-oauth-consent`, support `internal-iap-manager@<org-domain>`), 0 OAuth clients                                                                                                              |
| Artifact Registry    | 17 Docker repos. `aw-images` (`asia-northeast1`) exists and holds 0 images                                                                                                                                                                                   |
| Cloud SQL, Workflows | none                                                                                                                                                                                                                                                         |
| Firestore            | not listed (API off)                                                                                                                                                                                                                                         |
| Secret Manager       | 17 secrets, names and metadata only. `drive-worker-token` present. `oauth-client-secret` missing. `google-oauth-client-id` and `google-oauth-client-secret` exist under other names                                                                          |
| WIF                  | 3 pools. `aw-github` with provider `github`, `github-oidc-pool` with `github-oidc-provider`, and the default `<sandbox-project>.svc.id.goog`                                                                                                                 |
| Enabled APIs         | 127. Off: `cloudidentity.googleapis.com`, `cloudtasks.googleapis.com`, `firestore.googleapis.com`                                                                                                                                                            |
| Networking           | VPC `aw-dev` (custom mode) with subnet `aw-dev-direct` (`10.80.0.0/24`, Private Google Access on). 11 networks and 52 subnets overall                                                                                                                        |
| Other                | 1 Cloud Scheduler job (`agw2-proxy-check-daily`, unrelated), 2 KMS keyrings (no agent-works keyring), 50 BigQuery datasets (unrelated), 1 VPC connector (`mcp-connector`, unrelated)                                                                         |

### 3.2 Inventory exceptions (not collected)

1. `gcloud storage buckets list` crashed locally with `module 'ssl' has no attribute 'PROTOCOL_TLSv1'`, the same local gcloud and Python SSL bug as `storage ls`. It was skipped. **Resolved later: `terraform init` succeeded against `<sandbox-project>-tfstate`, so the bucket exists (section 4).** Other bucket names remain unknown.
2. Firestore API is not enabled. The first call offered to enable it, which is a write, so the supervisor aborted. Databases were not listed. This is "skipped", not "empty".
3. Cloud Tasks API is not enabled. The list call failed. Nothing was enabled.
4. `providers list` is not supported on the default pool `<sandbox-project>.svc.id.goog`. The two user-managed pools listed fine.

### 3.3 Surprises and collisions versus the Terraform design (STATIC comparison, not a plan)

1. **Bootstrap and identity look already applied.** All required `aw-tf-*` and runtime `aw-*` service accounts exist. WIF pool `aw-github` with provider `github` is live and pinned to `yu-iskw/agent-works`, split into `dev` (deploy workflow on `main` with environment `dev`) and `plan` (plan workflow). Artifact Registry `aw-images`, VPC `aw-dev`, subnet `aw-dev-direct` and the secret `drive-worker-token` exist. The identity/dev and environments/dev plans (section 4) confirm the runtime SAs, the WIF pool, `aw-images`, the VPC and `drive-worker-token` are already in remote state, so they are not re-created. The `aw-tf-*` accounts belong to bootstrap, which has not been planned.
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

The plans (section 4) show step 3 (identity) needs one in-place WIF provider update and nothing else, and step 4 (dev pass 1) would create 3 resources and destroy 4 secret resources (needs Yu, section 4.4). Step 2 (bootstrap) probably needs no apply, but it has not been planned.

## 4. Terraform plans (plan only, 2026-12-02 08:05 JST)

Source: `docs/plans/evidence/terraform/PLAN-RESULTS.md`, the two `*.plan.txt` renderings and the `*.state-list.txt` files. Yu authorized `terraform init` and `terraform plan` only, impersonating `aw-tf-identity` and `aw-tf-dev` through the backend and provider blocks already in the code. **No apply was run, and apply remains forbidden.** I did not run Terraform. I checked the counts below against the `Plan:` lines in the two plan texts.

The state bucket **`<sandbox-project>-tfstate` exists**. Both inits succeeded against it and created nothing. This settles the bucket question left open in section 3.2.

### 4.1 Counts

| Root                               | Add | Change | Destroy | Replace |
| ---------------------------------- | --- | ------ | ------- | ------- |
| `infra/terraform/identity/dev`     | 0   | 1      | 0       | 0       |
| `infra/terraform/environments/dev` | 3   | 0      | 4       | 0       |

Plan binaries are outside git, in `~/.local/state/orca-runner/agent-works/demo-sandbox/` (`identity-dev.tfplan`, `environments-dev.tfplan`). Text renderings and state lists are in `docs/plans/evidence/terraform/`. The supervisor's scan found no `secret_data`, passwords, private keys or tokens in the text, and no `(sensitive value)` markers.

### 4.2 identity/dev: one in-place change

`module.github_wif.google_iam_workload_identity_pool_provider.github` is updated in place (not replaced). It adds `build-dev-images.yml` on `refs/heads/main` as a second workflow allowed to mint the `dev` access attribute, alongside `deploy-dev.yml`. Both the attribute condition and the `attribute.access` mapping change. The pool `aw-github` and the provider already exist in state. This is the change that lets the Build Dev Images workflow authenticate through WIF (step 7 of section 2).

### 4.3 environments/dev: 3 creates

1. Enable `cloudidentity.googleapis.com` (off today, needed for ADR 0009).
2. Create the secret container `oauth-client-secret`, with no versions. The name is missing live, so there is no collision.
3. Create the `aw-tool-broker` accessor binding on that new container.

### 4.4 environments/dev: 4 destroys (needs Yu before any apply)

All four are live and already in remote state. An apply would **delete the secret containers and every version in them**.

1. Secret container `google-oauth-client-id`.
2. Secret container `google-oauth-client-secret`.
3. The `aw-tool-broker` accessor binding on `google-oauth-client-id`.
4. The `aw-tool-broker` accessor binding on `google-oauth-client-secret`.

Current code declares only `oauth-client-secret` and `drive-worker-token`. The two `google-oauth-*` secrets look like an older revision of this same root (inference from the plan, not confirmed). **Do not apply unless Yu confirms their versions are unneeded or have been copied.** Options are in gap 13.

No replaces in either plan.

### 4.5 Flags

- **Destroys:** 4, all in environments/dev, all secret containers or their bindings (section 4.4).
- **Replaces:** 0.
- **Service-account keys:** none in either plan.
- **Admin, owner or editor grants:** none in either plan.
- **Out of scope of these plans:** the `aw-tf-*` service accounts and their IAM belong to bootstrap, so neither plan covers them. Bootstrap has not been planned.

### 4.6 Already in remote state (no re-create)

| Live resource                                                                                  | Tracked by                             | In these plans                        |
| ---------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------- |
| Runtime SAs `aw-web`, `aw-api`, `aw-tool-broker`, `aw-deployer`, `aw-workflow`, `aw-scheduler` | identity/dev state (18 addresses)      | no-op                                 |
| WIF pool `aw-github` and provider `github`                                                     | identity/dev                           | provider updated in place, pool no-op |
| Artifact Registry `aw-images`                                                                  | environments/dev                       | no-op                                 |
| VPC `aw-dev` and subnet `aw-dev-direct`                                                        | environments/dev (`module.network[0]`) | no-op                                 |
| Secret `drive-worker-token` and its broker accessor                                            | environments/dev                       | no-op                                 |

This replaces the earlier worry in section 3.3 item 1. Against this state the existing resources are not re-created. A first apply against empty state would still have collided.

### 4.7 Variables used

All in untracked tfvars under `~/.local/state/orca-runner/agent-works/demo-sandbox/tfvars/`.

- **identity/dev:** `project_id=<sandbox-project>` and the three Terraform SA emails from `terraform.tfvars.example`. `enable_bigquery_analytics`, `enable_agent` and `enable_worker` stay `false`.
- **environments/dev:** `project_id=<sandbox-project>`, `project_number=950499514451`, `terraform_service_account=aw-tf-dev@...`, `state_bucket=<sandbox-project>-tfstate`, `images={}`, `iap_members=[]` (left empty, not invented), `service_env` and `service_secret_env` empty, `service_account_emails` null so the root reads identity remote state. All other `enable_*` flags stay at defaults (`false`).
- **`enable_network=true`** came from the example. The variable default is `false`, and using it would have planned a destroy of the live `aw-dev` network. Keep `enable_network=true` in any real tfvars.

### 4.8 What these plans do not cover

- **Bootstrap** was not planned. Its state sits in the same bucket under prefix `bootstrap` (inferred from the runbook design, not checked), and it runs as Yu's ADC.
- **Pass 2** (images, `service_env`, `iap_members`, aw-web and aw-api) is not planned. Planning it needs a digest-pinned image, and `aw-images` is empty.
- Plan-time only. A plan shows what Terraform would do, not that the apply works. The conditioned `projectIamAdmin` allowlist has still not been exercised.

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

| #   | Capability                                             | Track                    | Run                                                                                                                                                                                   | Expected evidence                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Fake-stack ask flow, citations, audit                  | A                        | `pnpm dev:up --wait`. Ports 8081 to 8086. Header `x-fake-user: alice`. `POST /` with `question` and `requestId` from `GET /`                                                          | `e2e/stack/smoke.mjs` reports 8/8 healthy. Playwright `e2e/web/skeleton.spec.ts`, `citations.spec.ts`. Audit route response. Fully fake model                                                                                                                |
| 2   | P0 governed workbench with real Gemini                 | A                        | `pnpm p0:up`, open `http://localhost:8180`. Run the flagship October-incident task. Then `docker compose -f compose.p0.yaml exec -T api node apps/api/dist/workbench/vertex-smoke.js` | Smoke prints project `<sandbox-project>`, location `global`, model, returned `modelVersion`, `responseId`, latency. UI shows cited evidence, one exact write approval, then the result. Refresh keeps state. Drive, Docs and identity are labelled simulated |
| 3   | M1 and UI personal teammates, three workflows          | A                        | `pnpm ui:doctor -- --vertex`, `pnpm ui:up`, `http://localhost:8281`. Seed with `pnpm ui:seed-review -- --member=review1 --with-approval` (about 8 model calls)                        | Decision brief, metrics, engineering proposal. Cross-segment ids return 404. `pnpm ui:evidence` writes `artifacts/ui/evidence-index.md`. Mock identity, Drive, BigQuery, GitHub                                                                              |
| 4   | Payload-bound approvals                                | A                        | in the dev stack, `/approvals/:id` and `/approvals/workspace/:id`                                                                                                                     | `e2e/security/approval.spec.ts`, `self-approval.spec.ts`, `e2e/adversarial/approval-payload-change.spec.ts`. `gmail.send` is always denied. Fake workspace on port 8087                                                                                      |
| 5   | Scheduling                                             | A                        | `/schedules` page, or `aw schedule preview\|create\|pause\|resume\|runs` with an `AW_SCHEDULE_CONFIG` JSON                                                                            | `apps/api/src/routes/schedules-routes.test.ts`, `docs/scheduling/verification.md`. Cloud Scheduler is an offline stub. Live proof is AWAITING_OPERATOR                                                                                                       |
| 6   | Drive access with ACL awareness                        | A                        | adversarial specs against the fake Drive                                                                                                                                              | `e2e/adversarial/cross-user-doc.spec.ts`, `hostile-drive-file.spec.ts`, `e2e/security/retrieval.spec.ts`. Real Drive is not wired into any deploy                                                                                                            |
| 7   | Groups, IAP and roles (ADR 0009)                       | A for logic, B for proof | fake directory on 8086. Specs `e2e/adversarial/group-loss-mid-task.spec.ts`, `e2e/security/identity.forged.spec.ts`                                                                   | Role changes follow group membership with a 60 s cache. Cloud proof (outsider gets 403 on the run.app URL, two real users) is blocked by GAPs 5 and 6                                                                                                        |
| 8   | Admin console and kill switches                        | A                        | `/admin`, or `aw admin list\|suspend\|resume --confirm`                                                                                                                               | `e2e/web/admin.spec.ts`. Suspension scopes: global, team, user, agent, skill, model, tool. Docs say the operator drill has not run                                                                                                                           |
| 9   | Skills                                                 | A                        | `agents/skills/incident-analysis`, plus built-in `meeting-prep`                                                                                                                       | `e2e/web/incident.spec.ts`, `e2e/contract/incident-flow.contract.test.ts`. Suspend the skill in the admin console to show the pin                                                                                                                            |
| 10  | Evals and release gate                                 | A                        | `node scripts/release-gate.mjs`, then `--regression leak` and `--regression unapproved-call`                                                                                          | The two regression seeds must exit 1. Thresholds are `UNAPPROVED_PLACEHOLDER`. The gate has not passed against real services. `--mode live` spends paid calls, so skip it unless Yu agrees                                                                   |
| 11  | Marketplace and connector gateway (ADR 0006, Proposed) | A                        | `pnpm m1:up` marketplace pages; `pnpm m1:e2e:bots`                                                                                                                                    | `apps/web/app/m1/marketplace.test.tsx`, `e2e/m1/local/catalog.spec.ts`. Runtime manager is fake                                                                                                                                                              |
| 12  | Memory, governance, ops                                | A                        | `/memory`, governance routes, `AW_OPS_DASHBOARD=on`                                                                                                                                   | `e2e/adversarial/memory-deletion-deferred.spec.ts`. Phase 3 gates D-01 to D-12 are all open                                                                                                                                                                  |
| 13  | Security and adversarial negatives                     | A                        | `pnpm exec playwright test --config e2e/playwright.config.ts --project adversarial`                                                                                                   | forged system policy, egress denied, duplicate delivery, model unavailable                                                                                                                                                                                   |
| 14  | Durable tasks on Cloud Workflows (opt-in)              | B                        | needs `enable_workflows` in bootstrap and dev                                                                                                                                         | `e2e/dev/workflow-cloud.spec.ts` with `WORKFLOW_CLOUD_OPERATOR_TESTS=1`. I did not read `cloud-workflows-dev.md` in full                                                                                                                                     |
| 15  | Keyless Terraform as a demo                            | B                        | `node infra/terraform/evidence.mjs`, `terraform test` per root, `infra.yml`                                                                                                           | `evidence-artifacts/`, mock-provider tests, read-only plan CI. WIF and image build from step 7                                                                                                                                                               |
| 16  | Cloud dev e2e (stretch, blocked)                       | B                        | `playwright -c e2e/playwright.dev.config.ts` with `AW_DEV_URL`, `AW_DEV_API_URL`, `AW_DEV_ID_TOKEN_A`, `AW_DEV_ID_TOKEN_B`, `AW_DEV_DEPLOY_SUMMARY`, `AW_DEV_EXPECTED_SHA`            | `identity-smoke`, `cross-user`, `direct-url` specs. Blocked by section 0                                                                                                                                                                                     |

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

1. **RESOLVED. GCP reads.** The supervisor ran the inventory at 07:15 JST (section 3). Bucket list, Firestore and Cloud Tasks were skipped, and the state bucket `<sandbox-project>-tfstate` was later confirmed to exist through `terraform init` (section 4). Firestore and Cloud Tasks stay off, and nothing needs them for the demo.
2. **RESOLVED for this plan-only run. Plan authentication.** Yu authorized `terraform init` and `plan` only, impersonating `aw-tf-identity` and `aw-tf-dev` through the existing backend and provider blocks. Plans ran at 08:05 JST (section 4). Apply remains forbidden. A future plan needs a fresh authorization.
3. **Is the demo local, cloud, or both?** Options: (a) Track A plus a Track B walkthrough with no apply; (b) Track A only; (c) Track A, B and the cloud deploy. **Recommended: (a).** (c) needs real-adapter work that does not exist (section 0).
4. **Is bootstrap still in scope?** Revised from the live IAM and the plans. There is no `roles/owner` on the project. Yu has `roles/editor`, an unconditioned `projectIamAdmin` and `serviceUsageAdmin`. The identity and dev roots are already in remote state (section 4.6). Options: (a) treat bootstrap and identity as done, and plan bootstrap read-only to confirm no drift; (b) re-apply them under Yu's current roles; (c) skip Track B's cloud layer. **Recommended: (a).** Also ask: who created the existing layer, and may the demo build on it?
5. **RESOLVED. Project number** is `950499514451` (project describe, 07:15 JST). Use it for `project_number` and the IAP service agent.
6. **Which values fill `operator_member`, `breakglass_member`, the Workspace domain and the three groups?** `breakglass_member` must be a real group or the binding fails. Options: create dedicated groups; reuse existing ones; stay on Track A so none is needed. **Recommended: stay on Track A until Yu supplies real values.** Placeholders such as `example.invalid` must not reach an apply.
7. **What goes in `iap_members`, and who are the two real test users?** The cross-user proof needs two distinct real users. ADR 0007 limits dev bindings to the C-06 test-tenant identities. Options: the users group; two named users. **Recommended: the group, once it exists.**
8. **How do we fill the production-adapter gap (`DATABASE_URL`, `DRIVE_URL`, `LLM_URL`, `OAUTH_URL`)?** Options: (a) leave undeployed and say so; (b) file an issue for real adapters; (c) point aw-api at in-cloud fakes. **Recommended: (a) plus (b).** (c) would be a code change and is out of scope.
9. **Should ADR 0006, 0007 and 0009 be accepted?** Options: leave Proposed for the demo; accept now. **Recommended: leave Proposed.** The Groups Reader check in dev has not happened.
10. **How much of the Vertex budget may the demo spend?** Options: P0 only (up to 150 calls); P0 plus one UI journey; full journeys (up to 600). **Recommended: P0 plus the seeded review (about 8 calls).**
11. **Terraform version. RESOLVED, no action for Yu.** The supervisor's offline validate ran on the Mac's v1.16.5, which satisfies the pin `>=1.16.5,<1.17.0`. The `v1.14.0` came from the Claude sandbox binary.
12. **Is the Groups, Secret and GitHub setup (sections 1.2 items 5 to 8) wanted for this demo?** Options: only if Track B proceeds past step 7. **Recommended: defer.**
13. **What to do about the 4 planned secret destroys and the other collisions?** The environments/dev plan would destroy `google-oauth-client-id`, `google-oauth-client-secret` and their two accessor bindings (live, in state, deleting any versions), and create `oauth-client-secret`. They look like an older revision of the same root (inference). Also open: the IAP brand has 0 clients, and `data-engineering@<org-domain>` holds TokenCreator on `aw-tf-identity`. Options: (a) do not apply the dev root until the code declares the two old secrets (a code change, out of scope here); (b) copy the versions out of band first, then accept the destroys; (c) drop them from state (a state mutation, Yu only); (d) skip the dev root for this demo. **Recommended: (d), or (a) if Track B needs the dev root.** Nothing in Track A needs it. Keep `enable_audit_config` and `enable_default_sa_deprivilege` off. Both are project-wide in a busy shared sandbox.
