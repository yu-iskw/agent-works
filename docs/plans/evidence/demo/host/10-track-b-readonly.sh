#!/usr/bin/env bash
# Track B: READ-ONLY walkthrough of deployed sandbox infra. describe/list/get-iam-policy only.
# No writes, no impersonation, no secret values (metadata only), no deploy.
# Run by the supervisor on the Mac shell (the Claude sandbox cannot reach googleapis).
set -uo pipefail
: "${SANDBOX_PROJECT:?set SANDBOX_PROJECT to the sandbox GCP project id}"
export PATH="$HOME/.rd/bin:$HOME/.local/bin:/opt/homebrew/bin:$PATH"
export CLOUDSDK_CORE_DISABLE_PROMPTS=1
export TZ=Asia/Tokyo
P="$SANDBOX_PROJECT"
R=asia-northeast1
cd /Users/yu/orca/workspaces/agent-works/demo-sandbox || exit
OUT=docs/plans/evidence/demo/track-b-raw
LOG=docs/plans/evidence/demo/logs/10-track-b-readonly.log
: >"$LOG"
run() {
	local name="$1"
	shift
	printf '[%s] %s: %s\n' "$(date '+%F %T JST')" "$name" "$*" >>"$LOG"
	"$@" >"$OUT/$name.json" 2>"$OUT/$name.err"
	local rc=$?
	printf '  exit=%s\n' "$rc" >>"$LOG"
	[ -s "$OUT/$name.err" ] || rm -f "$OUT/$name.err"
}
J="--format=json"
# Section 2 step 2 bootstrap: APIs, tf SAs, state bucket, custom roles
run project gcloud projects describe "$P" $J
run services-enabled gcloud services list --enabled --project "$P" $J
run tf-sas gcloud iam service-accounts list --project "$P" --filter='email~^aw-' $J
run custom-roles gcloud iam roles list --project "$P" --filter='name~roles/aw_' $J
run state-bucket gcloud storage buckets describe "gs://${SANDBOX_PROJECT}-tfstate" $J
run project-iam gcloud projects get-iam-policy "$P" $J
for sa in aw-tf-identity aw-tf-dev aw-tf-plan aw-tf-bootstrap aw-deployer aw-web aw-api aw-tool-broker aw-workflow aw-scheduler; do
	run "sa-iam-$sa" gcloud iam service-accounts get-iam-policy "$sa@$P.iam.gserviceaccount.com" --project "$P" $J
	run "sa-keys-$sa" gcloud iam service-accounts keys list --iam-account "$sa@$P.iam.gserviceaccount.com" --managed-by=user --project "$P" $J
done
# Step 3 identity/dev: WIF pool + providers
run wif-pools gcloud iam workload-identity-pools list --location=global --project "$P" $J
run wif-pool-aw-github gcloud iam workload-identity-pools describe aw-github --location=global --project "$P" $J
run wif-providers-aw-github gcloud iam workload-identity-pools providers list --workload-identity-pool=aw-github --location=global --project "$P" $J
# Step 4 environments/dev: AR, secrets (metadata), network, Cloud Run, IAP
run ar-repos gcloud artifacts repositories list --location=$R --project "$P" $J
run ar-aw-images gcloud artifacts repositories describe aw-images --location=$R --project "$P" $J
run ar-aw-images-iam gcloud artifacts repositories get-iam-policy aw-images --location=$R --project "$P" $J
run ar-aw-images-docker gcloud artifacts docker images list $R-docker.pkg.dev/"$P"/aw-images --project "$P" $J
for s in oauth-client-secret drive-worker-token google-oauth-client-id google-oauth-client-secret; do
	run "secret-$s" gcloud secrets describe "$s" --project "$P" $J
	run "secret-iam-$s" gcloud secrets get-iam-policy "$s" --project "$P" $J
	run "secret-versions-$s" gcloud secrets versions list "$s" --project "$P" --format='json(name,state,createTime)'
done
run network-aw-dev gcloud compute networks describe aw-dev --project "$P" $J
run subnets-aw-dev gcloud compute networks subnets list --network=aw-dev --project "$P" $J
run run-services gcloud run services list --region=$R --project "$P" $J
run iap-brands gcloud iap oauth-brands list --project "$P" $J
run workflows gcloud workflows list --location=$R --project "$P" $J
run scheduler-jobs gcloud scheduler jobs list --location=$R --project "$P" $J
printf '[%s] done\n' "$(date '+%F %T JST')" >>"$LOG"
