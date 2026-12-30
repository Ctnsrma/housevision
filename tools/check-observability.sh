#!/usr/bin/env bash
# Validates the observability config with the tools that ship in the images (ADR-034): Prometheus config and alert
# rules (promtool check), the alert unit tests (promtool test rules), Alertmanager config (amtool) and the dashboard JSON.
# Needs Docker. Usage: bash tools/check-observability.sh
set -euo pipefail
cd "$(dirname "$0")/../infra/observability"
dir="$(pwd -W 2>/dev/null || pwd)"   # Git Bash on Windows: give Docker a Windows path
export MSYS_NO_PATHCONV=1
PROM=prom/prometheus:v3.5.0
AM=prom/alertmanager:v0.28.1
# promtool resolves rule_files relative to the config, so mount the folder where prometheus.yml expects alerts.yml.
docker run --rm -v "$dir:/etc/prometheus:ro" --entrypoint promtool "$PROM" check config /etc/prometheus/prometheus.yml /etc/prometheus/prometheus.load.yml
docker run --rm -v "$dir:/w:ro" -w /w --entrypoint promtool "$PROM" test rules alerts.test.yml
docker run --rm -v "$dir:/w:ro" --entrypoint amtool "$AM" check-config /w/alertmanager.yml
node -e "const d=JSON.parse(require('fs').readFileSync('grafana/dashboards/housevision.json','utf8')); if(!d.panels?.length) process.exit(1); console.log('dashboard: '+d.panels.length+' panels')"
echo "observability: ok"
