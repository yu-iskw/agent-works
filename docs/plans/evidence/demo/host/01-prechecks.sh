#!/usr/bin/env bash
# Step 0 prechecks for the Track A / Track B demo. Read-only: no stack is started, nothing is written
# except the log. Run from the repo root on the Mac shell:
#   bash docs/plans/evidence/demo/host/01-prechecks.sh
set -uo pipefail
export PATH="$HOME/.rd/bin:$PATH"
export DOCKER_HOST="unix://$HOME/.rd/docker.sock"
export TZ=Asia/Tokyo

cd "$(git rev-parse --show-toplevel)" || exit 1
mkdir -p docs/plans/evidence/demo/logs
exec > >(tee docs/plans/evidence/demo/logs/01-prechecks.log) 2>&1

ts() { date '+%F %T JST'; }
run() {
	printf '\n[%s] $ %s\n' "$(ts)" "$*"
	"$@"
	printf 'exit=%s\n' "$?"
}
sh_() {
	printf '\n[%s] $ %s\n' "$(ts)" "$1"
	bash -c "$1"
	printf 'exit=%s\n' "$?"
}

ADC="${GCLOUD_CONFIG_DIR:-$HOME/.config/gcloud}/application_default_credentials.json"

printf '[%s] repo %s, branch %s, HEAD %s\n' "$(ts)" "$PWD" "$(git branch --show-current)" "$(git rev-parse --short HEAD)"

run docker version --format 'client {{.Client.Version}} server {{.Server.Version}}'
run docker compose version
sh_ "docker ps --format '{{.Names}}'"
sh_ "docker ps -a --format '{{.Names}}' | grep -E 'aw-|agent-works|compose' || echo '(no project containers)'"
sh_ "docker volume ls --format '{{.Name}}' | grep -E 'aw-|agent-works|p0|m1' || echo '(no project volumes)'"
sh_ "docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E '^aw-|agent-works' || echo '(no project images)'"

# Ports used by the stacks: dev 8081-8087 and 4318, P0 8180, M1/UI 8281, bots 8283.
for p in 8081 8082 8083 8084 8085 8086 8087 8180 8281 8283 4318; do
	printf '\n[%s] port %s: ' "$(ts)" "$p"
	if lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then
		printf 'IN USE ('
		lsof -nP -iTCP:"$p" -sTCP:LISTEN | awk 'NR>1{print $1}' | sort -u | tr '\n' ' '
		printf ')\n'
	else
		printf 'free\n'
	fi
done

# ADC: only the `type` and `quota_project_id` keys are read. No other key is loaded into output.
printf '\n[%s] ADC file present: ' "$(ts)"
[ -f "$ADC" ] && echo yes || echo NO
printf '[%s] ADC keys (type, quota_project_id only):\n' "$(ts)"
python3 - "$ADC" <<'PY'
import json, sys
try:
    with open(sys.argv[1]) as handle:
        data = json.load(handle)
    for key in ("type", "quota_project_id"):
        print(f"  {key} = {data.get(key, '<absent>')}")
except Exception as error:
    print(f"  could not read: {type(error).__name__}")
PY

run gcloud config get-value project
run gcloud config get-value account
run gcloud config get-value compute/region

# Tooling for the dev-stack playwright specs, which run from the host.
run node -v
run pnpm -v
cat .node-version | sed 's/^/.node-version = /'
sh_ "test -d node_modules && echo 'node_modules present' || echo 'node_modules MISSING (pnpm install --frozen-lockfile needed)'"
sh_ "ls ~/Library/Caches/ms-playwright 2>/dev/null || echo '(no Playwright browser cache)'"
sh_ "test -d apps/api/dist && echo 'apps/api/dist present' || echo 'apps/api/dist MISSING (pnpm build needed for dev:up)'"
sh_ "git status --short | head -20"

printf '\n[%s] done. Log: docs/plans/evidence/demo/logs/01-prechecks.log\n' "$(ts)"
