FROM node:24.13.0-bookworm-slim AS dev

# nodemon polls (-L) because inotify events do not cross the host-to-VM bind mount
# on macOS and Windows, so `node --watch` would never fire.
RUN npm install --global pnpm@11.29.1 nodemon@3.1.10 \
  && npm cache clean --force

# The container runs as the host UID (compose `user:`), which has no passwd entry
# here. Pre-create world-writable directories so named volumes mounted on them
# are writable by any UID.
RUN mkdir -p /home/dev /pnpm-store \
    /workspace/node_modules \
    /workspace/apps/api/node_modules \
    /workspace/apps/web/node_modules \
    /workspace/packages/agent-runtime/node_modules \
    /workspace/packages/api-contract/node_modules \
    /workspace/packages/cli/node_modules \
    /workspace/packages/common/node_modules \
    /workspace/packages/domain/node_modules \
    /workspace/packages/fakes/node_modules \
    /workspace/packages/policy/node_modules \
    /workspace/agents/skills/incident-analysis/node_modules \
  && chmod -R 0777 /home/dev /pnpm-store /workspace

WORKDIR /workspace

USER node

HEALTHCHECK NONE

# Toolbox for building and testing inside Linux: the dev image plus the Postgres 16 binaries
# that apps/api/src/ledger/disposable-postgres.ts expects, as on GitHub's Ubuntu runners.
FROM dev AS toolbox

USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl gnupg git \
  && install -d /usr/share/postgresql-common/pgdg \
  && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
  && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends postgresql-16 \
  && apt-get clean
USER node
HEALTHCHECK NONE
