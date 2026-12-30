#!/usr/bin/env bash
# Runs one k6 scenario in Docker on the demo stack's network (ADR-035), against the web app's nginx as a browser would.
#   bash tests/load/run.sh launch|generation|editors [k6 options, e.g. -e VUS=50 -e HOLD=1m]
# The summary goes to tests/load/.data/results/<scenario>-<UTC time>.json. Seed first: see tests/load/README.md.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
scenario="${1:?usage: run.sh launch|generation|editors [k6 options]}"; shift
[ -f "$here/$scenario.js" ] || { echo "no scenario $scenario.js" >&2; exit 2; }
[ -f "$here/.data/seed.json" ] || { echo "no .data/seed.json: run node tests/load/seed.mjs accounts, then sessions" >&2; exit 2; }
mkdir -p "$here/.data/results"
out=".data/results/$scenario-$(date -u +%Y%m%dT%H%M%SZ).json"
mount="$here"
command -v cygpath >/dev/null && mount="$(cygpath -m "$here")" # Docker Desktop on Windows wants C:/...
MSYS_NO_PATHCONV=1 docker run --rm -i --network "${NETWORK:-housevision-demo_default}" -v "$mount:/load" -w /load \
  -e BASE="${BASE:-http://web:8080}" -e K6_NO_USAGE_REPORT=true "${K6_IMAGE:-grafana/k6:1.4.2}" \
  run --summary-export "$out" "$@" "$scenario.js"
