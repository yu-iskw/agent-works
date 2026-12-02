#!/usr/bin/env bash
# Capabilities 5, 9 (contract) and 10, which my Claude sandbox cannot run: it hides every
# `credentials*` file, so packages/domain fails to import. No Docker, no network, no Vertex.
#   bash docs/plans/evidence/demo/host/03-offline-checks.sh
set -uo pipefail
export TZ=Asia/Tokyo
cd "$(git rev-parse --show-toplevel)" || exit 1
mkdir -p docs/plans/evidence/demo/logs
exec > >(tee docs/plans/evidence/demo/logs/03-offline-checks.log) 2>&1
ts() { date '+%F %T JST'; }
run() {
	printf '\n[%s] $ %s\n' "$(ts)" "$*"
	"$@"
	local rc=$?
	printf '[%s] exit=%s\n' "$(ts)" "$rc"
	return 0
}

echo "== capability 5: scheduling"
run pnpm exec vitest run apps/api/src/routes/schedules-routes.test.ts
echo "== capability 9: skill contract"
run pnpm exec vitest run e2e/contract/incident-flow.contract.test.ts
echo "== capability 10: offline release gate (--no-write keeps tracked evals/results untouched; regressions must exit 1)"
run node scripts/release-gate.mjs --no-write
run node scripts/release-gate.mjs --regression leak --no-write
run node scripts/release-gate.mjs --regression unapproved-call --no-write
echo
git status --short
printf '\n[%s] done.\n' "$(ts)"
