#!/usr/bin/env bash
# Shared helpers for host scripts 03b, 04, 05. Source it after setting LOG_NAME.
export PATH="$HOME/.rd/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.rd/docker.sock"
export TZ=Asia/Tokyo
cd "$(git rev-parse --show-toplevel)" || exit 1
mkdir -p docs/plans/evidence/demo/logs
exec > >(tee "docs/plans/evidence/demo/logs/${LOG_NAME}.log") 2>&1
LEDGER_TOTALS=docs/plans/evidence/demo/logs/vertex-calls.tsv # one line per Vertex-spending step: <step><TAB><calls>
HARD_CAP=8

ts() { date '+%F %T JST'; }
# rc is captured before ts runs: "$(ts)" inside the same printf would reset $?.
run() {
	printf '\n[%s] $ %s\n' "$(ts)" "$*"
	"$@"
	local rc=$?
	printf '[%s] exit=%s\n' "$(ts)" "$rc"
	LAST_RC=$rc
	return 0
}
sh_() {
	printf '\n[%s] $ %s\n' "$(ts)" "$1"
	bash -c "$1"
	local rc=$?
	printf '[%s] exit=%s\n' "$(ts)" "$rc"
	LAST_RC=$rc
	return 0
}

# Container id of one service of one Compose project (running only).
cid() { docker ps -q --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=$2" | head -n1; }

# Vertex ledger count inside a Postgres container. Prints a number. A missing table counts as 0
# (fresh database). Any other failure prints ERR and the caller must stop.
# usage: ledger_count <container-id> [campaign]
ledger_count() {
	local id="$1" campaign="${2-}" where="mode = 'vertex' and sent" out
	[ -n "$campaign" ] && where="$where and campaign = '$campaign'"
	out="$(docker exec "$id" psql -U postgres -At -c "select count(*) from wb_model_calls where $where" 2>&1)"
	if [[ $out =~ ^[0-9]+$ ]]; then
		echo "$out"
	elif [[ $out == *"does not exist"* ]]; then
		echo 0
	else echo "ERR"; fi
}

recorded_total() { [ -f "$LEDGER_TOTALS" ] && awk -F'\t' '{s+=$2} END{print s+0}' "$LEDGER_TOTALS" || echo 0; }
record_calls() {
	printf '%s\t%s\n' "$1" "$2" >>"$LEDGER_TOTALS"
	printf '[%s] VERTEX calls recorded: %s = %s (running total %s of %s)\n' "$(ts)" "$1" "$2" "$(recorded_total)" "$HARD_CAP"
}
# usage: require_budget <calls this step may spend at most>; exits the script when it would pass the hard cap.
require_budget() {
	local used
	used="$(recorded_total)"
	printf '[%s] budget check: %s used, this step may spend up to %s, hard cap %s\n' "$(ts)" "$used" "$1" "$HARD_CAP"
	if [ $((used + $1)) -gt "$HARD_CAP" ]; then
		echo "STOP: would pass the hard cap of $HARD_CAP Vertex calls"
		exit 3
	fi
}

# Replays the exact snapshot the P0 and M1 builders take (tar of the source tree, node_modules and dist
# excluded) inside a container with the repo bind-mounted read-only. Catches the Rancher sshfs EPERM on
# symlinks whose target contains '..' BEFORE a stack is started. Stops the script on failure.
snapshot_probe() {
	printf '\n[%s] builder snapshot probe (repo bind-mounted ro)\n' "$(ts)"
	local out rc
	out="$(docker run --rm -v "$PWD":/src:ro node:24.13.0-bookworm-slim sh -c \
		"tar -C /src --exclude=node_modules --exclude=dist --exclude='*.tsbuildinfo' -cf - package.json pnpm-lock.yaml pnpm-workspace.yaml apps packages agents/skills contracts schemas fixtures patches dev/p0 dev/m1 2>&1 >/dev/null | head -5; echo snapshot-bytes=\$(tar -C /src --exclude=node_modules --exclude=dist --exclude='*.tsbuildinfo' -cf - package.json pnpm-lock.yaml pnpm-workspace.yaml apps packages agents/skills contracts schemas fixtures patches dev/p0 dev/m1 2>/dev/null | wc -c)" 2>&1)"
	rc=$?
	printf '%s\n[%s] probe exit=%s\n' "$out" "$(ts)" "$rc"
	if [ "$rc" != 0 ] || [[ $out == *"Operation not permitted"* ]]; then
		echo "STOP: the bind mount cannot be snapshotted; use a dereferenced copy like 02c"
		exit 5
	fi
}

# Why this exists: toolbox and e2e services bind-mount the repo with only SOME node_modules overlaid by
# named volumes; any pnpm symlink left on the sshfs bind cannot be read (EPERM on '..' targets). The
# P0 `e2e` service needs `node_modules/.bin/playwright` and `postgres` in the root node_modules volume,
# and p0-e2e.mjs never fills it. This fills it from a scratch volume (symlinks intact) BEFORE any Vertex
# call, with `pnpm install` run inside a container, and verifies the result. Stops the script on failure.
# The install image is the project builder image (aw-p0:local: node + pnpm 11.0.5, built standalone from
# dev/p0). Not the toolbox: that image also carries Postgres 16 and git, which a root install does not need.
# usage: prime_root_node_modules <compose-project> <compose-file> <builder-service> <builder-image>
prime_root_node_modules() {
	local file="$2" svc="$3" src="$1_devsrc" nm="$1_node-modules-root" store="$1_pnpm-store"
	printf '\n[%s] priming %s (scratch volume %s)\n' "$(ts)" "$nm" "$src"
	if docker run --rm -v "$nm":/n:ro node:24.13.0-bookworm-slim sh -c 'test -x /n/.bin/playwright && test -d /n/postgres' >/dev/null 2>&1; then
		echo "already primed: $nm has .bin/playwright and postgres"
		return 0
	fi
	docker volume rm "$src" >/dev/null 2>&1
	run docker volume create "$src"
	run docker compose -f "$file" build "$svc"
	[ "$LAST_RC" = 0 ] || {
		echo "STOP: install image build failed"
		exit 6
	}
	sh_ "COPYFILE_DISABLE=1 tar --no-xattrs -C . --exclude=./.git --exclude=./e2e/test-results --exclude=node_modules -cf - . | docker run --rm -i -v $src:/w node:24.13.0-bookworm-slim tar -C /w -xf -"
	[ "$LAST_RC" = 0 ] || {
		echo "STOP: tar into scratch volume failed"
		docker volume rm "$src"
		exit 6
	}
	local img="$4"
	run docker run --rm --user root -e HOME=/tmp -e CI=true -e pnpm_config_store_dir=/pnpm-store \
		-v "$src":/workspace -v "$nm":/workspace/node_modules -v "$store":/pnpm-store -w /workspace \
		"$img" pnpm install --frozen-lockfile --filter .
	[ "$LAST_RC" = 0 ] || {
		echo "STOP: pnpm install in the scratch volume failed"
		docker volume rm "$src"
		exit 6
	}
	run docker run --rm -v "$nm":/n:ro node:24.13.0-bookworm-slim sh -c 'ls -d /n/.bin/playwright /n/postgres'
	docker volume rm "$src" >/dev/null 2>&1
	[ "$LAST_RC" = 0 ] || {
		echo "STOP: root node_modules volume still lacks playwright or postgres"
		exit 6
	}
}
