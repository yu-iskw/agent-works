#!/usr/bin/env bash
# Capability 11: marketplace and connector gateway on the M1 `bots` stack (project aw-m1-bots, 8283).
# The mode is scripted (AW_M1_LLM_MODE=scripted, checked by run.mjs), so 0 Vertex calls.
# run.mjs `e2e bots` starts with `down --volumes` of ITS OWN project aw-m1-bots (disposable test stack).
#   bash docs/plans/evidence/demo/host/03b-m1-bots.sh
# SYMLINK RISK (UNVERIFIED): `m1:e2e:bots` runs `pnpm install` in the compose `toolbox` service, which
# bind-mounts the repo with only nine packages' node_modules overlaid by named volumes. Other workspace
# packages keep host pnpm symlinks on the sshfs bind, which may fail with EPERM. This run spends 0 Vertex
# calls, so it is the cheap way to find out. If it fails there, the fix is a devsrc-volume override that
# run.mjs cannot take without a repo change, so report it instead of working around it.
set -uo pipefail
export LOG_NAME=03b-m1-bots
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$(dirname "$0")/lib.sh"

sh_ "docker ps -a --format '{{.Names}}' | grep -E 'aw-m1' || echo '(no aw-m1 containers before)'"
sh_ "ss -ltn 2>/dev/null | grep -c ':8283 ' || lsof -nP -iTCP:8283 -sTCP:LISTEN | wc -l"
snapshot_probe
run pnpm m1:e2e:bots

# 0-call proof from the stack's own ledger and its env (counts and names only).
for svc in pg-alpha pg-beta; do
	id="$(cid aw-m1-bots "$svc")"
	printf '\n[%s] vertex ledger rows in %s: ' "$(ts)" "$svc"
	[ -n "$id" ] && ledger_count "$id" || echo "(container not running)"
done
id="$(cid aw-m1-bots api-alpha)"
[ -n "$id" ] && sh_ "docker exec $id node -e \"console.log(JSON.stringify({LLM_MODE:process.env.LLM_MODE,AW_IDENTITY:process.env.AW_IDENTITY,AW_SOURCE_MODE:process.env.AW_SOURCE_MODE}))\""
sh_ "ls artifacts/m1 2>/dev/null | head -20"

# Teardown. `m1:down` runs `compose down` (no -v) for every M1 mode.
run pnpm m1:down
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'aw-m1' || echo '(no aw-m1 containers after)'"
printf '\n[%s] done.\n' "$(ts)"
