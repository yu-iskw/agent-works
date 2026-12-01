# agent-works demo runbook for GCP project `<sandbox-project>`

Status: PLAN ONLY. Nothing here has been applied, deployed or pushed. Date: 2026-12-02. Worktree `demo-sandbox`, branch `yu-iskw/demo-sandbox`, base `421d30e`.

**Goal.** Show every user-facing capability of agent-works that can honestly be shown in `<sandbox-project>`, and say plainly what cannot.

**Evidence status.** Sections marked `STATIC` come from reading the repo. They are not a plan and not an inventory. Sections marked `BLOCKED` have no data, because every GCP call failed (see `docs/plans/evidence/BLOCKED.md`). Statements marked `GUESS` are inference.

## 0. Headline

1. Cloud deploy of a working aw-web and aw-api is not achievable from the repo as written. `README.md` says nothing is deployed to a live dev URL, and issue #24 is held until real adapters exist. A production-mode aw-api refuses to boot without real `DATABASE_URL`, `DRIVE_URL`, `LLM_URL`, `OAUTH_URL`, `IAP_JWKS_URL`, `IAP_ISSUER`, `IAP_AUDIENCE` and a directory provider (`apps/api/src/startup/providers.ts`). Terraform provides none of the database, Drive or OAuth services (Cloud SQL is off by design, D1).
2. The demo therefore has two tracks.
   - **Track A, local Compose with real Vertex AI in `<sandbox-project>`.** The only path the repo documents end to end. Drive, Docs and identity are faked.
   - **Track B, infrastructure walkthrough.** Bootstrap, identity/dev and environments/dev, WIF, Artifact Registry, image build. Stop before the aw-api deploy, or state clearly that the production adapters are missing.
3. Status of the decisions behind this: ADR 0006, 0007 and 0009 are still **Proposed**, though the code for 0009 is merged (#209). All enterprise-production-v1 stage gates G1 to G4 are recorded NO-GO. `docs/evals/README.md` says the eval gate has not passed against real services.

## 1. Prerequisites

### 1.1 Tools on the demo machine

Docker with Compose, Node 24.13.0 (`.node-version`), pnpm, `gcloud`, Terraform. The pin in `infra/terraform` is `>=1.16.5,<1.17.0` with google provider `8.5.0`. The supervisor's offline `init -backend=false` and `validate` ran with the Mac's `/opt/homebrew/bin/terraform` v1.16.5, which satisfies the pin. The `v1.14.0` seen earlier was the Claude sandbox's own binary, which is not used for real runs. Resolved, no action for Yu.

### 1.2 Admin steps only Yu can do

Nobody else can do these, and no agent may.

1. **Re-authenticate gcloud.** `gcloud auth login`, then `gcloud auth application-default login` and `gcloud auth application-default set-quota-project <sandbox-project>`. User credentials expired (`Reauthentication failed`). Also `gcloud storage ls` crashes locally with `module 'ssl' has no attribute 'PROTOCOL_TLSv1'`, so the gcloud Python needs fixing before any bucket command.
2. **Enable Vertex.** `aiplatform.googleapis.com` must be on, and Yu's ADC identity needs `roles/aiplatform.user` on the project. Track A needs this before any Terraform. Re-probe `gemini-4-hydrogen` on the `global` endpoint right before the demo (ADR 0008, `docs/spikes/agent-platform/model.md`). Fallback model is `gemini-3.8-flash`. Both can be retired on notice.
3. **Billing and org policy checks.** Confirm an active billing account. Check org constraints that could block SA creation, WIF providers, IAP on `run.app`, or `iam.allowedPolicyMemberDomains`.
4. **Bootstrap apply** with Yu's own ADC (Owner-level), and review of every saved plan. Remove Yu's Owner binding afterwards, once impersonation works.
5. **Cloud Identity groups** (Track B, ADR 0009). Create `agent-users-dev`, `agent-reviewers-dev` and `agent-admins-dev`, with reviewers and admins nested in users. Assign the Groups Reader admin role to `aw-api@<sandbox-project>.iam.gserviceaccount.com` by hand. Terraform creates no Workspace objects.
6. **IAP brand and OAuth client.** One Internal brand per project, and it can't be deleted. It needs the project inside a Workspace org.
7. **Secret versions.** Terraform creates only the containers `oauth-client-secret` and `drive-worker-token`. Yu adds the values out of band.
8. **GitHub environment `dev`**: required reviewer Yu, deploy branch `main`, variables `TF_PROJECT_ID`, `DEPLOY_WIF_PROVIDER`, `DEPLOYER_SA`. For read-only plan CI also `TF_PLAN_WIF_PROVIDER`, `TF_PLAN_SA`, `TF_PROJECT_NUMBER`, `TF_BILLING_ACCOUNT_ID`, `TF_STATE_BUCKET`.
9. **Decisions that are Yu's alone:** accept or reject ADR 0007 and 0009 (`manage-adr`), the global-stop sign-off (#102), and the operator approval request (`docs/plans/enterprise-production-v1/dep-01/operator-approval.md`).
10. Domain-wide delegation is NOT used. ADR 0009 rejected it.

### 1.3 Values still missing (see Open gaps)

`project_number`, Yu's user principal, a real break-glass group, the Workspace domain, `iap_members`, and the two real test users.

## 2. Apply order (STATIC, from `infra/terraform/DESIGN.md` section 6 and `docs/runbooks/terraform-bootstrap.md`)

Every apply is human only. Agents may run offline `fmt`, `validate` and `test`.

| #   | Step                                                       | Executes as                          | Notes                                                                                                                                                         |
| --- | ---------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Offline checks                                             | anyone                               | `terraform -chdir=infra/terraform fmt -check -recursive`; per root `init -backend=false`, `validate`, `test`; `node --test infra/terraform/evidence.test.mjs` |
| 1   | Read-only pre-checks                                       | Yu                                   | see section 3                                                                                                                                                 |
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
| 12  | Remove Yu's Owner binding                                  | Yu                                   | after impersonation is confirmed                                                                                                                              |

**Blocker for steps 8 to 10.** aw-api cannot become ready in `AW_MODE=production` without the real providers. Treat them as stretch. Stop after step 7 for the demo.

### 2.1 What each root would create (STATIC analysis, NOT a plan)

Counts are unknown until a plan runs.

- **bootstrap.** APIs (iam, iamcredentials, storage, serviceusage, cloudresourcemanager, orgpolicy). State bucket `<sandbox-project>-tfstate` (asia-northeast1, versioning on, public access prevention, `force_destroy=false`). Service accounts `aw-tf-identity`, `aw-tf-dev`, `aw-tf-plan`, `aw-tf-bootstrap`. TokenCreator bindings for Yu (each SA) and the break-glass group (`aw-tf-identity` only). Custom roles and the conditioned `projectIamAdmin` grant on `aw-tf-dev`. Optional guards, audit config, default-SA deprivilege and budget IAM, all off by default.
- **identity/dev.** Runtime SAs `aw-deployer`, `aw-web`, `aw-api`, `aw-tool-broker`, `aw-workflow`, `aw-scheduler` (optional `aw-analytics`, `aw-agent`, `aw-worker`). `iam.serviceAccountUser` attach bindings. WIF pool `aw-github` with provider `github`, plus `deployer_wif` and `plan_wif` bindings.
- **environments/dev.** Project APIs (run, artifactregistry, secretmanager, iap, aiplatform, drive, docs, gmail, calendar-json, cloudidentity). `project_iam` runtime grants. Artifact Registry `aw-images` with immutable tags. Secret containers. With `enable_network` and images: aw-web (IAP on), aw-api and tool-broker (internal ingress only), IAP accessor bindings, directory alert module.

## 3. Read-only inventory (BLOCKED: needs Yu to re-auth gcloud and decide how plan may authenticate)

No inventory exists. Run these once Yu has logged in. Each uses `--project <sandbox-project>`, and saves its output to `docs/plans/evidence/inventory/<name>.txt` with secret-looking values redacted. None of them writes. Never `secrets versions access`, and no impersonation.

```bash
P=<sandbox-project>
gcloud projects describe $P
gcloud billing projects describe $P
gcloud org-policies list --project=$P
gcloud projects get-iam-policy $P --format=json
gcloud services list --enabled --project=$P
gcloud run services list --project=$P
#  per service: gcloud run services describe <name> --region=asia-northeast1 --project=$P
#               gcloud run revisions list --service=<name> --region=asia-northeast1 --project=$P
gcloud iam service-accounts list --project=$P
gcloud iap oauth-brands list --project=$P
#  per brand:   gcloud iap oauth-clients list <brand-name> --project=$P
gcloud artifacts repositories list --project=$P
gcloud artifacts docker images list asia-northeast1-docker.pkg.dev/$P/aw-images
gcloud sql instances list --project=$P
gcloud firestore databases list --project=$P
bq ls --project_id=$P
gcloud secrets list --project=$P
#  per secret:  gcloud secrets describe <name> --project=$P
gcloud iam workload-identity-pools list --location=global --project=$P
#  per pool:    gcloud iam workload-identity-pools providers list --workload-identity-pool=<pool> --location=global --project=$P
gcloud storage buckets list --project=$P   # needs the local Python/ssl fix first
```

Expected on a fresh project (GUESS): no aw-* services, no tf SAs, no state bucket. If `<sandbox-project>-tfstate` already exists, or older `pilot-*` resources exist, stop. D2 renamed `pilot-*` to `aw-*`, and an older state needs a migration review (runbook "Adopting an existing project").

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

cd ../../environments/dev   # needs project_number, state_bucket, images={} in untracked tfvars
terraform init -backend-config="bucket=<sandbox-project>-tfstate" \
  -backend-config="impersonate_service_account=aw-tf-dev@<sandbox-project>.iam.gserviceaccount.com"
terraform plan -out=$HOME/.local/state/orca-runner/agent-works/demo-sandbox/environments-dev.tfplan
terraform show -no-color ... > docs/plans/evidence/terraform/environments-dev.plan.txt
```

The bootstrap root runs as Yu's ADC and has no backend until migrated, so its plan is the only one that needs no impersonation. Its first apply is local-state.

Before keeping any plan text in git, grep it for sensitive values. Review each plan for destroy or replace actions. If `init` would create a bucket, or the backend does not exist, stop. The identity and dev roots need the bootstrap apply first.

## 5. Risk flags from static analysis (not from a plan)

**Service-account keys.** None. `google_service_account_key` appears nowhere in `infra/terraform`. Impersonation is mandatory by repo rule.

**Owner and Editor.** No grants in code. `modules/project_iam` rejects `roles/owner` and `roles/editor`. Yu's existing Owner is expected for bootstrap only.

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
- **Cloud, only if Track B was applied.** Order: dev root, then identity root, then bootstrap. Flip `deletion_protection` in code and apply before `destroy`. Empty the versioned state bucket by hand before removing it. Bootstrap needs Owner back or the break-glass path. APIs stay enabled. The project is never destroyed.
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

1. **How do we unblock GCP reads?** Options: (a) Yu runs `gcloud auth login` and the supervisor reruns the inventory; (b) Yu runs section 3 himself and drops the outputs in `docs/plans/evidence/inventory/`; (c) skip the inventory. **Recommended: (a).** It is read-only and uses Yu's own session.
2. **How may `terraform plan` authenticate?** Both roots require impersonating `aw-tf-identity` or `aw-tf-dev`, which is forbidden for this run. Options: (a) Yu runs the plans himself from his terminal with impersonation and shares the saved text; (b) relax the no-impersonation rule for plan only, with `aw-tf-plan` as the identity; (c) use the read-only plan CI (`infra-plan.yml`) after the GitHub variables are set; (d) accept static analysis only. **Recommended: (a) now, (c) later.** (b) needs an explicit rule change from Yu.
3. **Is the demo local, cloud, or both?** Options: (a) Track A plus a Track B walkthrough with no apply; (b) Track A only; (c) Track A, B and the cloud deploy. **Recommended: (a).** (c) needs real-adapter work that does not exist (section 0).
4. **Does Yu hold Owner on `<sandbox-project>`, and is bootstrap in scope?** Options: (a) yes, plan bootstrap only and decide on apply later; (b) no bootstrap, Track A only. **Recommended: (a).** It is the only plan that needs no impersonation.
5. **What is the project number?** Needed for `environments/dev` and the IAP service agent. It is available from the `projects describe` call once unblocked. No guess.
6. **Which values fill `operator_member`, `breakglass_member`, the Workspace domain and the three groups?** `breakglass_member` must be a real group or the binding fails. Options: create dedicated groups; reuse existing ones; stay on Track A so none is needed. **Recommended: stay on Track A until Yu supplies real values.** Placeholders such as `example.invalid` must not reach an apply.
7. **What goes in `iap_members`, and who are the two real test users?** The cross-user proof needs two distinct real users. ADR 0007 limits dev bindings to the C-06 test-tenant identities. Options: the users group; two named users. **Recommended: the group, once it exists.**
8. **How do we fill the production-adapter gap (`DATABASE_URL`, `DRIVE_URL`, `LLM_URL`, `OAUTH_URL`)?** Options: (a) leave undeployed and say so; (b) file an issue for real adapters; (c) point aw-api at in-cloud fakes. **Recommended: (a) plus (b).** (c) would be a code change and is out of scope.
9. **Should ADR 0006, 0007 and 0009 be accepted?** Options: leave Proposed for the demo; accept now. **Recommended: leave Proposed.** The Groups Reader check in dev has not happened.
10. **How much of the Vertex budget may the demo spend?** Options: P0 only (up to 150 calls); P0 plus one UI journey; full journeys (up to 600). **Recommended: P0 plus the seeded review (about 8 calls).**
11. **Terraform version. RESOLVED, no action for Yu.** The supervisor's offline validate ran on the Mac's v1.16.5, which satisfies the pin `>=1.16.5,<1.17.0`. The `v1.14.0` came from the Claude sandbox binary.
12. **Is the Groups, Secret and GitHub setup (sections 1.2 items 5 to 8) wanted for this demo?** Options: only if Track B proceeds past step 7. **Recommended: defer.**
