# Supervisor-run read-only checks: blocked (06:4x JST, Dec 2 2026)

Ran `~/.local/state/orca-runner/agent-works/demo-sandbox/inventory.sh` (describe/list/get-iam-policy only) from the Mac shell
in the `demo-sandbox-checks` Orca terminal. All 22 GCP calls against `<sandbox-project>` failed:

- gcloud user credentials need re-authentication: `Reauthentication failed. cannot prompt during non-interactive execution.`
  Only Yu can fix this (`gcloud auth login`). The supervisor did not attempt a login or use ADC/tokens directly.
- `gcloud storage ls` additionally crashes locally: `module 'ssl' has no attribute 'PROTOCOL_TLSv1'` (gcloud's bundled/selected Python is too new/old for the storage command).
- `terraform plan` not run: both roots' GCS backends and providers require impersonating `aw-tf-identity` / `aw-tf-dev`
  (`impersonate_service_account`), and SA impersonation is forbidden for this run. Also needs the state bucket name (`<project>-tfstate` convention) and a working login.
- Done instead (offline, no creds): `terraform init -backend=false` + `validate` for both roots, see `terraform-offline/`.

Raw errors: `inventory/*.err`, exit codes: `inventory/_exit-codes.txt`.
