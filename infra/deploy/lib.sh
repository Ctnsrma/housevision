# shellcheck shell=bash
# Shared by the deploy scripts (ADR-039). Sourced, not run.
set -euo pipefail
# pwd -W gives C:/... under Git Bash on Windows (for a restore drill on a laptop); on Linux it fails and pwd is used.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && { pwd -W 2>/dev/null || pwd; })"
ENV_FILE="${HV_ENV_FILE:-$ROOT/infra/deploy/prod.env}"
PROJECT="${HV_PROJECT:-housevision}"
[ -f "$ENV_FILE" ] || { echo "no $ENV_FILE: run node infra/deploy/gen-secrets.mjs <domain> first" >&2; exit 1; }
# MSYS_NO_PATHCONV: Git Bash would otherwise rewrite container paths such as /data/exports into Windows paths.
dc() { MSYS_NO_PATHCONV=1 docker compose -p "$PROJECT" --env-file "$ENV_FILE" -f "$ROOT/infra/docker-compose.yml" -f "$ROOT/infra/deploy/docker-compose.prod.yml" --profile services "$@"; }
# One value from prod.env (values are double-quoted; none of the ones read here contain quotes or escapes).
envval() { sed -n "s/^$1=\"\(.*\)\"$/\1/p" "$ENV_FILE"; }
