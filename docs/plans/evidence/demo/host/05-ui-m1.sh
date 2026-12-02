#!/usr/bin/env bash
# Capability 3 (PARTIAL by design): M1 and UI personal teammates (project aw-m1-local, 8281).
# Runs: ui:doctor WITHOUT --vertex, ui:up, seed-review WITHOUT --with-approval (0 calls), then ONE
# bounded teammate smoke through the product gate on a FRESH campaign with a cap of 1.
# Not run: --with-approval (about 8 calls), ui:doctor --vertex, journeys, evidence --run.
#   bash docs/plans/evidence/demo/host/05-ui-m1.sh
set -uo pipefail
: "${SANDBOX_PROJECT:?set SANDBOX_PROJECT to the sandbox GCP project id}"
export LOG_NAME=05-ui-m1
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

CAMPAIGN=demo-2026-12-02
export AW_P0_GOOGLE_CLOUD_PROJECT="$SANDBOX_PROJECT" AW_M1_GOOGLE_CLOUD_PROJECT="$SANDBOX_PROJECT"

require_budget 1

snapshot_probe
run pnpm ui:up
run pnpm ui:doctor
run pnpm ui:seed-review -- --member=review1

PGA="$(cid aw-m1-local pg-alpha)"
API="$(cid aw-m1-local api-alpha)"
if [ -z "$PGA" ] || [ -z "$API" ]; then
	echo "STOP: stack containers not found"
	exit 4
fi
U_BEFORE="$(ledger_count "$PGA" ui-2026-10)"
C_BEFORE="$(ledger_count "$PGA" "$CAMPAIGN")"
printf '[%s] alpha ledger BEFORE: campaign ui-2026-10 = %s, campaign %s = %s\n' "$(ts)" "$U_BEFORE" "$CAMPAIGN" "$C_BEFORE"
if [ "$U_BEFORE" = ERR ] || [ "$C_BEFORE" != 0 ]; then
	echo "STOP: ledger unreadable or fresh campaign is not empty"
	exit 4
fi

# One call, cap 1: a second reservation in this campaign is refused by createModelGate.
run docker exec -e "AW_MODEL_CAMPAIGN=$CAMPAIGN" -e AW_MAX_MODEL_CALLS=1 "$API" node apps/api/dist/teamwork/smoke.js

U_AFTER="$(ledger_count "$PGA" ui-2026-10)"
C_AFTER="$(ledger_count "$PGA" "$CAMPAIGN")"
printf '\n[%s] alpha ledger AFTER: ui-2026-10 = %s (must equal %s), %s = %s\n' "$(ts)" "$U_AFTER" "$U_BEFORE" "$CAMPAIGN" "$C_AFTER"
sh_ "docker exec $PGA psql -U postgres -At -F ' | ' -c \"select id, segment, model_id, model_version, outcome, sent, campaign, purpose from wb_model_calls where campaign = '$CAMPAIGN' order by id\""
[ "$C_AFTER" != ERR ] && record_calls ui-smoke "$C_AFTER"

sh_ "ls artifacts/ui 2>/dev/null | head -20"
run pnpm ui:down
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'aw-m1' || echo '(no aw-m1 containers after)'"
sh_ "docker volume ls --format '{{.Name}}' | grep -E 'aw-m1|aw-p0' || echo '(no project volumes)'"
printf '\n[%s] done. Recorded Vertex total: %s of %s\n' "$(ts)" "$(recorded_total)" "$HARD_CAP"
