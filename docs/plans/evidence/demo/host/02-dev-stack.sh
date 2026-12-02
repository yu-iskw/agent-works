#!/usr/bin/env bash
# Fake dev stack (compose.dev.yml) for capabilities 1, 4, 6, 7, 8, 9, 12, 13. 0 Vertex calls expected.
# `pnpm dev:up` runs `pnpm build` itself, so apps/api/dist is built here. No -v on down: volumes kept.
#   bash docs/plans/evidence/demo/host/02-dev-stack.sh
set -uo pipefail
export PATH="$HOME/.rd/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.rd/docker.sock"
export TZ=Asia/Tokyo

cd "$(git rev-parse --show-toplevel)" || exit 1
mkdir -p docs/plans/evidence/demo/logs
exec > >(tee docs/plans/evidence/demo/logs/02-dev-stack.log) 2>&1

ts() { date '+%F %T JST'; }
run() {
	printf '\n[%s] $ %s\n' "$(ts)" "$*"
	"$@"
	local rc=$?
	printf '[%s] exit=%s\n' "$(ts)" "$rc"
	return 0
}
sh_() {
	printf '\n[%s] $ %s\n' "$(ts)" "$1"
	bash -c "$1"
	local rc=$?
	printf '[%s] exit=%s\n' "$(ts)" "$rc"
	return 0
}
DEV=(docker compose -f compose.dev.yml)

printf '[%s] node %s (repo .node-version %s)\n' "$(ts)" "$(node -v)" "$(cat .node-version)"
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'aw-|agent-works|compose' || echo '(no project containers before)'"

# Capability 1: stack health. dev:up builds the workspace, then starts and waits for health.
run pnpm dev:up --wait
run "${DEV[@]}" ps --format '{{.Service}} {{.Health}}'
sh_ "for p in 8081 8082 8083 8084 8085 8086; do printf '%s ' \$p; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:\$p/healthz; done"

# e2e/stack/smoke.mjs takes dev:up's exit code and output; rebuild the same health line from `ps`.
mkdir -p e2e/artifacts
UPOUT="$(mktemp)"
"${DEV[@]}" ps --format '{{.Service}} {{.Health}}' | awk '{n++; if ($2=="healthy") h++} END{printf "%d/%d services healthy\n", h, n}' >"$UPOUT"
run cat "$UPOUT"
run node e2e/stack/smoke.mjs 0 "$UPOUT"

# One Playwright run per project so each capability has its own result. A failure does not stop the rest.
pw() { run pnpm exec playwright test --config e2e/playwright.config.ts --project "$1" --reporter=line "${@:2}"; }
echo
echo "== capability 1 (and 12 page, 9): web specs"
pw web
echo
echo "== capabilities 4, 7: security specs"
pw security
echo
echo "== capabilities 4, 6, 7, 12, 13: adversarial specs"
pw adversarial

# Proof of 0 Vertex calls: no googleapis traffic or Google credentials in the dev stack. Counts only.
echo
echo "== 0-Vertex proof (counts only, no log lines printed)"
sh_ "docker compose -f compose.dev.yml logs --no-color 2>&1 | grep -ci 'googleapis' || true"
sh_ "docker compose -f compose.dev.yml logs --no-color 2>&1 | grep -ci 'aiplatform' || true"
sh_ "docker compose -f compose.dev.yml config 2>&1 | grep -ci 'GOOGLE_APPLICATION_CREDENTIALS\|application_default_credentials\|VERTEX' || true"
sh_ "docker compose -f compose.dev.yml config 2>&1 | grep -E 'LLM_URL|DRIVE_URL'"

# Teardown, volumes kept.
run pnpm dev:down
run "${DEV[@]}" ps -a --format '{{.Service}} {{.State}}'
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'aw-|agent-works|compose' || echo '(no project containers after)'"
sh_ "docker volume ls --format '{{.Name}}' | grep -E 'aw-|agent-works|compose' || echo '(no project volumes)'"
printf '\n[%s] done. Log: docs/plans/evidence/demo/logs/02-dev-stack.log\n' "$(ts)"
