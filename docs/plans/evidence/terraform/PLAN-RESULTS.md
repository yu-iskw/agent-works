# Terraform plan results (plan only, 2026-12-02 08:05 JST)

Authorization: Yu, via Agent Works SWE, lifted the no-impersonation rule only for `terraform init` and `terraform plan` on `identity/dev` and `environments/dev`, using the backend and provider `impersonate_service_account` already in the code. No apply, import, or state mutation. No gcloud `--impersonate-service-account`. No tokens printed.

State bucket **`<sandbox-project>-tfstate` exists**. Both inits succeeded with `Successfully configured the backend "gcs"!` and did not create a bucket.

## Counts

| Root                               | Add | Change | Destroy | Replace |
| ---------------------------------- | --- | ------ | ------- | ------- |
| `infra/terraform/identity/dev`     | 0   | 1      | 0       | 0       |
| `infra/terraform/environments/dev` | 3   | 0      | 4       | 0       |

## identity/dev — the one change

In-place update (not a replace):

- `module.github_wif.google_iam_workload_identity_pool_provider.github`

It adds `build-dev-images.yml` on `refs/heads/main` as a second workflow allowed to mint the `dev` access attribute, alongside `deploy-dev.yml`. Condition and `attribute.access` mapping both change. Pool `aw-github` / provider `github` is already in state (no create).

No destroys, no replaces, no SA keys, no admin-role grants in this plan.

## environments/dev — creates

1. `module.baseline.google_project_service.api["cloudidentity.googleapis.com"]` — would enable the Cloud Identity API (currently off). `disable_on_destroy` follows the module default.
2. `module.secrets.google_secret_manager_secret.container["oauth-client-secret"]` — new secret _container_ only (no versions). This name is missing in the live project, so this create does not collide.
3. `module.secrets.google_secret_manager_secret_iam_member.grant["oauth-client-secret/accessor/aw-tool-broker@..."]` — accessor for that new container.

## environments/dev — destroys (no replaces)

These four are already in remote state and live in the project. An apply would **delete the secret containers and any versions in them**:

1. `module.secrets.google_secret_manager_secret.container["google-oauth-client-id"]`
2. `module.secrets.google_secret_manager_secret.container["google-oauth-client-secret"]`
3. `module.secrets.google_secret_manager_secret_iam_member.grant["google-oauth-client-id/accessor/aw-tool-broker@..."]`
4. `module.secrets.google_secret_manager_secret_iam_member.grant["google-oauth-client-secret/accessor/aw-tool-broker@..."]`

Current code only declares `oauth-client-secret` and `drive-worker-token`. The two `google-oauth-*` secrets look like an older revision of this same root. Do not apply these destroys unless Yu confirms the versions are unneeded or have been copied.

No replaces. No SA keys. No admin-role grants in this plan.

## Collision set vs inventory — already in state (no-op, not re-created)

| Live resource                                                                                  | Tracked by                                                                               | In this plan                                                  |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Runtime SAs `aw-web`, `aw-api`, `aw-tool-broker`, `aw-deployer`, `aw-workflow`, `aw-scheduler` | identity/dev state (18 addresses)                                                        | no-op                                                         |
| WIF pool `aw-github` + provider `github`                                                       | identity/dev                                                                             | provider **updated in place** (see above); pool no-op         |
| Artifact Registry `aw-images`                                                                  | environments/dev (`module.artifact_registry.google_artifact_registry_repository.images`) | no-op                                                         |
| VPC `aw-dev` + subnet `aw-dev-direct`                                                          | environments/dev (`module.network[0]`)                                                   | no-op (planned with `enable_network = true` from the example) |
| Secret `drive-worker-token` + broker accessor                                                  | environments/dev                                                                         | no-op                                                         |
| `aw-tf-bootstrap`, `aw-tf-identity`, `aw-tf-dev`, `aw-tf-plan`                                 | **not in these roots** (bootstrap)                                                       | not in either plan                                            |

A first-time apply against empty state would have collided; against this existing state it does not re-create those resources.

## Vars used (untracked, under `~/.local/state/orca-runner/agent-works/demo-sandbox/tfvars/`)

**identity-dev:** `project_id=<sandbox-project>`; the three Terraform SA emails from `terraform.tfvars.example` with that project id. `enable_bigquery_analytics`, `enable_agent`, `enable_worker` left at defaults (`false`).

**environments-dev:** `project_id=<sandbox-project>`; `project_number=950499514451` (inventory); `terraform_service_account=aw-tf-dev@...`; `state_bucket=<sandbox-project>-tfstate` (example pattern, now confirmed). `enable_network=true` from the example (the variable default is `false`; using the default would have planned a destroy of the live `aw-dev` network). `images={}`, `iap_members=[]` (example placeholders for domain/groups were commented out; left empty, not invented). `enable_audit_config`, `enable_budget`, and the other enable_* flags left at defaults (`false`). `service_env` / `service_secret_env` left empty. `service_account_emails` left null so the root reads identity/dev remote state.

## File paths

- Plan binaries (kept out of git): `~/.local/state/orca-runner/agent-works/demo-sandbox/identity-dev.tfplan`, `environments-dev.tfplan`
- Text: `docs/plans/evidence/terraform/identity-dev.plan.txt`, `environments-dev.plan.txt`
- State lists: `docs/plans/evidence/terraform/identity-dev.state-list.txt`, `environments-dev.state-list.txt`
- Secret scan of the text and plan JSON: no `secret_data`, passwords, private keys, or tokens. Sensitive values did not appear (none marked `(sensitive value)`).

No apply was run.
