#!/usr/bin/env bash
# Fake dev stack (compose.dev.yml) with the repo streamed into a Docker named volume, because the
# Rancher reverse-sshfs mount returns EPERM for symlinks whose target contains '..' (pnpm workspace
# links), and a dereferenced copy breaks pnpm's realpath resolution (see logs/02b-*.log).
# The host `tar` reads symlinks fine; the volume lives on the VM's ext4, so the links stay intact.
# No repo change: the override file lives OUTSIDE git. Project name stays `demo-sandbox`.
# Volumes of the stack are kept on down; only our scratch volume demo-sandbox_devsrc is removed.
#   bash docs/plans/evidence/demo/host/02d-dev-stack-volume.sh
set -uo pipefail
export LOG_NAME=02d-dev-stack-volume
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

VOL=demo-sandbox_devsrc
OVERRIDE=/Users/yu/.local/state/orca-runner/agent-works/demo-sandbox/compose.devsrc.override.yml
IMG=node:24.13.0-bookworm-slim
DEV=(docker compose -f compose.dev.yml -f "$OVERRIDE")
printf '[%s] node %s (repo .node-version %s)\n' "$(ts)" "$(node -v)" "$(cat .node-version)"

# Override: every service that mounts the repo (all `<<: *node` services) reads devsrc instead.
mkdir -p "$(dirname "$OVERRIDE")"
cat >"$OVERRIDE" <<YAML
# Harness only, kept outside git. Replaces the .:/workspace:ro bind with the devsrc volume.
services:
  fake-iap:        { volumes: !override [ 'devsrc:/workspace:ro' ] }
  fake-directory:  { volumes: !override [ 'devsrc:/workspace:ro' ] }
  fake-drive:      { volumes: !override [ 'devsrc:/workspace:ro' ] }
  fake-llm:        { volumes: !override [ 'devsrc:/workspace:ro' ] }
  fake-workspace:  { volumes: !override [ 'devsrc:/workspace:ro' ] }
  api:             { volumes: !override [ 'devsrc:/workspace:ro' ] }
  web:             { volumes: !override [ 'devsrc:/workspace:ro' ] }
volumes:
  devsrc:
    external: true
    name: $VOL
YAML
printf '[%s] override written: %s\n' "$(ts)" "$OVERRIDE"

# 0. Clear leftovers of earlier attempts (no -v), then any stale scratch volume.
sh_ "docker compose -f compose.dev.yml down --remove-orphans"
sh_ "docker volume rm $VOL 2>/dev/null || echo '(no stale $VOL)'"

# 1. Build on the host, where the symlinks work.
run pnpm build
if [ "$LAST_RC" != 0 ]; then
	echo "STOP: pnpm build failed"
	exit 4
fi

# 2. Stream the worktree into the volume (about 22 s). Symlinks are kept as symlinks.
run docker volume create "$VOL"
sh_ "COPYFILE_DISABLE=1 tar --no-xattrs -C . --exclude=./.git --exclude=./e2e/test-results -cf - . | docker run --rm -i -v $VOL:/w $IMG tar -C /w -xf -"
if [ "$LAST_RC" != 0 ]; then
	echo "STOP: tar into the volume failed"
	docker volume rm "$VOL"
	exit 4
fi

# 3. Probe inside the volume: the symlink survived and the packages that broke earlier resolve.
run docker run --rm -v $VOL:/workspace:ro -w /workspace "$IMG" readlink packages/fakes/node_modules/@agent-works/domain
run docker run --rm -v $VOL:/workspace:ro -w /workspace/apps/api "$IMG" node -e \
	"Promise.all([import('@agent-works/domain'), import('@agent-works/agent-runtime')]).then(()=>console.log('resolved: domain and agent-runtime (adk/winston)')).catch(e=>{console.log('FAIL', e.code, String(e.message).split('\n')[0]); process.exit(1)})"
if [ "$LAST_RC" != 0 ]; then
	echo "STOP: workspace packages do not resolve in the volume"
	docker volume rm "$VOL"
	exit 4
fi

# 4. Same as `node scripts/dev-stack.mjs up --wait`: compose up -d --wait --wait-timeout 100, then
#    require exactly '8/8 services healthy' from `ps --format '{{.Service}} {{.Health}}'`.
run "${DEV[@]}" up -d --wait --wait-timeout 100
UP_RC=$LAST_RC
run "${DEV[@]}" ps --format '{{.Service}} {{.Health}}'
HEALTHY="$("${DEV[@]}" ps --format '{{.Service}} {{.Health}}' | awk '{n++; if ($2=="healthy") h++} END{printf "%d/%d services healthy", h, n}')"
printf '[%s] %s\n' "$(ts)" "$HEALTHY"
sh_ "for p in 8081 8082 8083 8084 8085 8086; do printf '%s ' \$p; curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:\$p/healthz; done"

if [ "$UP_RC" != 0 ] || [ "$HEALTHY" != "8/8 services healthy" ]; then
	echo "Stack not fully healthy. Diagnostics, then teardown."
	sh_ "docker compose -f compose.dev.yml -f '$OVERRIDE' logs --no-color --tail 30 2>&1 | cut -c1-200"
else
	# 5. Smoke and Playwright from the worktree. e2e/web/db.ts runs `docker compose -f compose.dev.yml exec`
	#    from here, which finds the same project (demo-sandbox).
	mkdir -p e2e/artifacts
	UPOUT="$(mktemp)"
	echo "$HEALTHY" >"$UPOUT"
	run node e2e/stack/smoke.mjs 0 "$UPOUT"
	pw() { run pnpm exec playwright test --config e2e/playwright.config.ts --project "$1" --reporter=line; }
	echo
	echo "== web: capabilities 1, 4, 9, 12 (all 13 specs, 3 of which need the stack)"
	pw web
	echo
	echo "== security: capabilities 4, 6, 7"
	pw security
	echo
	echo "== adversarial: capabilities 4, 6, 7, 12, 13"
	pw adversarial
	echo
	echo "== 0-Vertex proof (counts only, no log lines printed)"
	sh_ "docker compose -f compose.dev.yml -f '$OVERRIDE' logs --no-color 2>&1 | grep -ci 'googleapis' || true"
	sh_ "docker compose -f compose.dev.yml -f '$OVERRIDE' logs --no-color 2>&1 | grep -ci 'aiplatform' || true"
	sh_ "docker compose -f compose.dev.yml config 2>&1 | grep -ci 'GOOGLE_APPLICATION_CREDENTIALS\|application_default_credentials\|VERTEX' || true"
	sh_ "docker compose -f compose.dev.yml config 2>&1 | grep -E 'LLM_URL|DRIVE_URL'"
fi

# 6. Teardown: `down --remove-orphans` (same as dev-stack.mjs down), stack volumes kept; then our scratch volume.
run "${DEV[@]}" down --remove-orphans
run docker volume rm "$VOL"
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'demo-sandbox|aw-' || echo '(no project containers after)'"
sh_ "docker volume ls --format '{{.Name}}' | grep -E 'demo-sandbox|aw-' || echo '(no project volumes)'"
printf '\n[%s] done. The override file stays at %s (outside git).\n' "$(ts)" "$OVERRIDE"
