#!/usr/bin/env bash
# Local shortcut: every check CI runs, with independent parts side by side. Prints one summary per part.
# Suites that share the test databases or broker run one after another inside a single group.
cd "$(dirname "$0")/.." || exit 1
: "${TEST_DATABASE_URL:=postgres://postgres:test@localhost:55432/hv_test}"
: "${TEST_AMQP_URL:=amqp://guest:guest@localhost:55672}"
: "${TEST_MONGO_URL:=mongodb://localhost:57017}"
: "${TEST_REDIS_URL:=redis://localhost:56379}"
export TEST_DATABASE_URL TEST_AMQP_URL TEST_MONGO_URL TEST_REDIS_URL NO_COLOR=1

# Every suite is vitest. Two suites, tsc, eslint and the integration stack run at once, so each vitest gets a few workers
# instead of one per core: oversubscribed, timing-sensitive tests (timeouts, the generator) fail for no real reason.
suites() { local rc=0 out; for w in "$@"; do out=$(npm test -w "@housevision/$w" -- --maxWorkers=4 2>&1) || { rc=1; echo "$out" | tail -80; }; echo "$w: $(echo "$out" | grep -E '^ +Tests ' | xargs)"; done; return $rc; }

suites shared identity-svc api-gateway project-svc site-svc design-svc estimation-svc collab-svc realtime-gateway notification-svc billing-svc admin-bff generation-worker export-worker integration-tests & a=$!
{ r=0; suites contracts web design-engine estimation load-tests security-tests a11y-tests evaluation || r=1
  py=services/ai-svc/.venv/Scripts/python; [ -x "$py" ] || py=services/ai-svc/.venv/bin/python
  out=$(cd services/ai-svc && "../../$py" -m pytest -q test 2>&1) && echo "ai-svc: $(echo "$out" | tail -1)" || { r=1; echo "$out" | tail -60; }
  out=$(node --test tools/test/*.test.mjs 2>&1) && echo "tools: ok" || { r=1; echo "$out" | tail -40; }
  out=$(bash tools/check-observability.sh 2>&1) && echo "observability: ok" || { r=1; echo "$out" | tail -40; }; exit $r; } & b=$!
{ out=$(npm run build 2>&1) && echo "build: ok" || { echo "$out" | grep -E "error|Error" | head -40; false; }; } & c=$!
{ out=$(npm run lint 2>&1) && echo "lint: ok" || { echo "$out" | tail -60; false; }; } & d=$!
rc=0; for p in $a $b $c $d; do wait "$p" || rc=1; done
[ $rc = 0 ] && echo "ALL GREEN" || echo "FAILED"
exit $rc
