#!/usr/bin/env bash
# Capability 2: P0 governed workbench with real Gemini (compose.p0.yaml, 8180, project aw-p0).
# Budget: smoke 1 call (2 if the first fails transiently, `attempts` in its JSON), flagship exactly 1.
# Enforcement: WORKBENCH_MAX_MODEL_CALLS = vertex ledger used + 1, so a second flagship call is refused.
#   bash docs/plans/evidence/demo/host/04-p0-real.sh
set -uo pipefail
: "${SANDBOX_PROJECT:?set SANDBOX_PROJECT to the sandbox GCP project id}"
export LOG_NAME=04-p0-real
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

export AW_P0_GOOGLE_CLOUD_PROJECT="$SANDBOX_PROJECT"
export AW_P0_GOOGLE_CLOUD_LOCATION=global
HOST_UID="$(id -u)"
HOST_GID="$(id -g)"
export HOST_UID HOST_GID
P0=(docker compose -f compose.p0.yaml)

# Tracked files this run rewrites (artifacts/p0/results-*.json, vertex-smoke.json, real-llm-evidence.json).
# Refuse to start on a dirty artifacts/p0, then save what the run wrote and restore the tracked files.
if [ -n "$(git status --porcelain -- artifacts/p0)" ]; then
	echo "STOP: artifacts/p0 is not clean"
	git status --short -- artifacts/p0
	exit 4
fi

# Worst case for this script: smoke 2 + flagship 1.
require_budget 3

snapshot_probe
# The e2e service reads playwright and postgres from a named volume that nothing else fills.
prime_root_node_modules aw-p0 compose.p0.yaml builder aw-p0:local

# Only Postgres first, to read the ledger before anything can spend a call.
run "${P0[@]}" up -d --wait postgres
PG="$(cid aw-p0 postgres)"
BEFORE="$(ledger_count "$PG")"
printf '[%s] P0 vertex ledger BEFORE: %s\n' "$(ts)" "$BEFORE"
if [ "$BEFORE" = ERR ]; then
	echo "STOP: cannot read the ledger"
	exit 4
fi

# Cap = used + 1. The smoke bypasses the ledger (it calls the model adapter directly).
export AW_P0_MAX_MODEL_CALLS=$((BEFORE + 1))
printf '[%s] AW_P0_MAX_MODEL_CALLS=%s (project %s, location %s)\n' "$(ts)" "$AW_P0_MAX_MODEL_CALLS" "$AW_P0_GOOGLE_CLOUD_PROJECT" "$AW_P0_GOOGLE_CLOUD_LOCATION"

# p0-e2e `real`: recreates the app services in vertex mode, runs vertex-smoke, stops if it fails,
# otherwise runs the real-llm Playwright project (readiness + flagship).
run node scripts/p0-e2e.mjs real

PG="$(cid aw-p0 postgres)"
AFTER="$(ledger_count "$PG")"
printf '\n[%s] P0 vertex ledger AFTER: %s (delta %s)\n' "$(ts)" "$AFTER" "$([ "$AFTER" = ERR ] && echo '?' || echo $((AFTER - BEFORE)))"
sh_ "docker exec $PG psql -U postgres -At -F ' | ' -c \"select id, mode, model_id, model_version, outcome, sent, latency_ms from wb_model_calls order by id\""

# Second source: attempts in the smoke JSON line.
ATTEMPTS="$(grep -o '"attempts":[0-9]*' docs/plans/evidence/demo/logs/04-p0-real.log | head -n1 | cut -d: -f2)"
printf '[%s] smoke attempts from its JSON: %s\n' "$(ts)" "${ATTEMPTS:-none (smoke did not print)}"
record_calls p0-smoke "${ATTEMPTS:-0}"
[ "$AFTER" != ERR ] && record_calls p0-ledger "$((AFTER - BEFORE))"

# Non-secret evidence the suite wrote (model, version, response id, latency, timestamps, screenshots of the
# simulated UI). Save every changed or new file under artifacts/p0 into the evidence dir, then restore the
# tracked ones so the worktree keeps no artifact churn. Videos are not copied (large); the path is printed.
SAVE=docs/plans/evidence/demo/logs/p0-artifacts
mkdir -p "$SAVE"
git status --porcelain -- artifacts/p0 | sed 's/^...//' | while read -r f; do
	case "$f" in */videos/* | */test-results/*) echo "not copied (large): $f" ;; *)
		mkdir -p "$SAVE/$(dirname "${f#artifacts/p0/}")"
		if [ -d "$f" ]; then cp -R "$f"/. "$SAVE/${f#artifacts/p0/}/"; else cp "$f" "$SAVE/${f#artifacts/p0/}"; fi
		;;
	esac
done
cp artifacts/p0/vertex-smoke.json "$SAVE/vertex-smoke.json" 2>/dev/null
cp artifacts/p0/real-llm-evidence.json "$SAVE/real-llm-evidence.json" 2>/dev/null
sh_ "find $SAVE -type f | sort"
run git checkout -- artifacts/p0
sh_ "git status --short -- artifacts e2e/p0 | grep -v '^??' || echo '(no tracked artifact changes left)'"

# Teardown, volumes kept.
run pnpm p0:down
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'aw-p0' || echo '(no aw-p0 containers after)'"
printf '\n[%s] done. Recorded Vertex total: %s of %s\n' "$(ts)" "$(recorded_total)" "$HARD_CAP"
