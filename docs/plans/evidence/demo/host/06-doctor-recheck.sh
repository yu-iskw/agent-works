#!/usr/bin/env bash
# Recheck of `pnpm ui:doctor` after fix 3 (the "image carries no ADC file" find now runs as root).
# NO Vertex calls: no --vertex, no seeding. Asserts the ledger is unchanged, then brings the stack down.
#   bash docs/plans/evidence/demo/host/06-doctor-recheck.sh
set -uo pipefail
export LOG_NAME=06-doctor-recheck
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

require_budget 0
snapshot_probe

run pnpm ui:up
[ "$LAST_RC" = 0 ] || {
	echo "STOP: ui:up failed"
	exit 4
}

# Ledger signature: both segments x both campaigns (the product's ui-2026-10 and our smoke's demo campaign).
# Plain strings, no associative arrays: the Mac's /bin/bash is 3.2.
sig() {
	local out="" seg id c
	for seg in alpha beta; do
		id="$(cid aw-m1-local "pg-$seg")"
		for c in ui-2026-10 demo-2026-12-02; do out="$out $seg/$c=$(ledger_count "$id" "$c")"; done
	done
	echo "${out# }"
}
BEFORE="$(sig)"
printf '[%s] ledger BEFORE: %s\n' "$(ts)" "$BEFORE"

run pnpm ui:doctor
DOCTOR_RC=$LAST_RC
printf '[%s] ui:doctor exit=%s (expected 0; before fix 3 it was 1 on "image carries no ADC file" only)\n' "$(ts)" "$DOCTOR_RC"

AFTER="$(sig)"
printf '[%s] ledger AFTER:  %s\n' "$(ts)" "$AFTER"
if [ "$AFTER" = "$BEFORE" ] && [[ $AFTER != *ERR* ]]; then echo "ledger unchanged: OK (0 model calls)"; else echo "LEDGER CHANGED OR UNREADABLE: investigate before anything else"; fi

# artifacts/ui is untracked; keep the doctor report with the evidence.
if git ls-files --error-unmatch artifacts/ui/doctor.json >/dev/null 2>&1; then
	cp artifacts/ui/doctor.json docs/plans/evidence/demo/logs/06-doctor.json && git checkout -- artifacts/ui/doctor.json && echo "tracked: copied then restored"
else
	cp artifacts/ui/doctor.json docs/plans/evidence/demo/logs/06-doctor.json && echo "untracked: copied artifacts/ui/doctor.json to logs/06-doctor.json"
fi

run pnpm ui:down
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'aw-m1|demo-sandbox|aw-p0' || echo '(no project containers after)'"
printf '\n[%s] done. Recorded Vertex total unchanged: %s of %s\n' "$(ts)" "$(recorded_total)" "$HARD_CAP"
