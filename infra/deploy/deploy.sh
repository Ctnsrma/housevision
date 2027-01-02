#!/usr/bin/env bash
# Deploys a git ref on the VM (ADR-039): check out, build, start, smoke-check. Rolling back is deploying the previous tag.
#   infra/deploy/deploy.sh v1.0.0        # or a branch; default origin/main
. "$(dirname "$0")/lib.sh"
REF="${1:-origin/main}"
cd "$ROOT" || exit 1
git fetch --tags --quiet origin
git checkout --quiet --detach "$REF"
echo "deploy: $(git describe --tags --always) to https://$(envval HV_DOMAIN)"
# A backup before every change, once there is data (skip with SKIP_BACKUP=1).
if [ "${SKIP_BACKUP:-}" != 1 ] && [ -n "$(dc ps -q postgres)" ]; then "$ROOT/infra/deploy/backup.sh"; fi
dc build
dc up -d --wait --remove-orphans
"$ROOT/infra/deploy/smoke.sh"
