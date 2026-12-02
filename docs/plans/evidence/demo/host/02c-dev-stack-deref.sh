#!/usr/bin/env bash
# Fake dev stack (compose.dev.yml) from a DEREFERENCED copy of the worktree, because the Rancher
# reverse-sshfs mount returns EPERM for any symlink target containing '..' (see
# logs/02b-fake-directory-diagnose.log), which breaks every pnpm workspace link in a bind mount.
# Harness only: no repo change, no host setting change. The Compose project name stays
# `demo-sandbox` (same directory basename), so e2e/web/db.ts's `docker compose exec` still finds it.
# Smoke and Playwright run from the worktree. Volumes are kept on down.
#   bash docs/plans/evidence/demo/host/02c-dev-stack-deref.sh
set -uo pipefail
export LOG_NAME=02c-dev-stack-deref
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

WT="$PWD"
COPY=/Users/yu/.local/state/orca-runner/agent-works/demo-sandbox/devcopy/demo-sandbox
DEV=(docker compose -f compose.dev.yml)
IMG=node:24.13.0-bookworm-slim
printf '[%s] node %s (repo .node-version %s)\n' "$(ts)" "$(node -v)" "$(cat .node-version)"

# 0. Clear the failed run's leftovers (same project name from either directory). No -v.
sh_ "docker compose -f compose.dev.yml down --remove-orphans"

# 1. Build in the worktree, where symlinks work on the host.
run pnpm build
if [ "$LAST_RC" != 0 ]; then
	echo "STOP: pnpm build failed"
	exit 4
fi

# 2. Dereferenced copy, minus .git and test results. --delete only inside the dedicated copy dir.
case "$COPY" in */devcopy/demo-sandbox) ;; *)
	echo "STOP: unexpected copy path"
	exit 4
	;;
esac
mkdir -p "$COPY"
run rsync -aL --delete --exclude=/.git --exclude=test-results --exclude=e2e/test-results "$WT/" "$COPY/"
# rsync rc 23/24 = partial transfer (vanished files, unreadable). Report, but only rc 0 continues.
if [ "$LAST_RC" != 0 ]; then
	echo "STOP: rsync rc=$LAST_RC (see lines above)"
	exit 4
fi
sh_ "du -sh '$COPY' | cut -f1"
sh_ "find '$COPY' -type l | wc -l | sed 's/^ *//; s/$/ symlinks left in the copy (expect 0)/'"

# 3. One-container probe: the copy must resolve @agent-works/domain the way fake-directory does.
run docker run --rm -v "$COPY":/workspace:ro -w /workspace "$IMG" node --input-type=module -e \
	"await import('/workspace/packages/fakes/dist/iap-proxy.js'); console.log('import ok: fakes resolves @agent-works/domain')"
# (supervisor fix 10:19 JST: import.meta.resolve ignores its parent argument without a flag, so the first probe resolved from /workspace)
if [ "$LAST_RC" != 0 ]; then
	echo "STOP: @agent-works/domain does not resolve in the copy"
	exit 4
fi

# 4. Start the stack from the copy. dev-stack.mjs prints '<n>/<m> services healthy' (8/8 expected).
cd "$COPY" || exit 1
run node scripts/dev-stack.mjs up --wait
STACK_RC=$LAST_RC
run "${DEV[@]}" ps --format '{{.Service}} {{.Health}}'
sh_ "for p in 8081 8082 8083 8084 8085 8086; do printf '%s ' \$p; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:\$p/healthz; done"
cd "$WT" || exit 1

if [ "$STACK_RC" != 0 ]; then
	echo "Stack did not come healthy. Collecting diagnostics, then tearing down."
	sh_ "cd '$COPY' && docker compose -f compose.dev.yml logs --no-color --tail 40 fake-directory api web 2>&1 | cut -c1-200"
else
	# 5. Stack smoke (needs dev:up's exit code and its health line) and the browser/API specs, from the worktree.
	mkdir -p e2e/artifacts
	UPOUT="$(mktemp)"
	"${DEV[@]}" ps --format '{{.Service}} {{.Health}}' | awk '{n++; if ($2=="healthy") h++} END{printf "%d/%d services healthy\n", h, n}' >"$UPOUT"
	run cat "$UPOUT"
	run node e2e/stack/smoke.mjs 0 "$UPOUT"
	echo
	echo "== web project against the live stack (capabilities 1, 4, 9, 12). Rerun because 3 of 13 failed without a stack."
	run pnpm exec playwright test --config e2e/playwright.config.ts --project web --reporter=line
	echo
	echo "== 0-Vertex proof (counts only, no log lines printed)"
	sh_ "docker compose -f compose.dev.yml logs --no-color 2>&1 | grep -ci 'googleapis' || true"
	sh_ "docker compose -f compose.dev.yml logs --no-color 2>&1 | grep -ci 'aiplatform' || true"
	sh_ "docker compose -f compose.dev.yml config 2>&1 | grep -ci 'GOOGLE_APPLICATION_CREDENTIALS\|application_default_credentials\|VERTEX' || true"
	sh_ "docker compose -f compose.dev.yml config 2>&1 | grep -E 'LLM_URL|DRIVE_URL'"
fi

# 6. Teardown from the copy, volumes kept (dev-stack.mjs down = compose down --remove-orphans, no -v).
cd "$COPY" && run node scripts/dev-stack.mjs down
cd "$WT" || exit 1
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'demo-sandbox|aw-' || echo '(no project containers after)'"
sh_ "docker volume ls --format '{{.Name}}' | grep -E 'demo-sandbox|aw-' || echo '(no project volumes)'"
printf '\n[%s] done. The copy stays at %s for reruns (about 324 MB). Remove it with rm -rf when finished.\n' "$(ts)" "$COPY"
