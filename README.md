# HouseVision
AI-based parametric house design and interactive 3D visualization. Start with `CLAUDE.md`, then `docs/ROADMAP.md`.

    npm install
    npm test            # all workspaces + tooling tests; set TEST_DATABASE_URL, TEST_AMQP_URL, TEST_MONGO_URL
                        # (and TEST_REDIS_URL) to include the database, broker and end-to-end tests
    npm run lint        # also: npm run audit; bash tools/test-all.sh runs every CI check side by side
    npm run infra:up    # PG, Mongo, Redis, RabbitMQ, Mailpit (dev passwords only)

## Demo
`docs/reports/CAPSTONE-1-DEMO.md` starts the full stack in Docker and walks through it. Results: `docs/reports/CAPSTONE-1-TEST-REPORT.md`.

## Observability
Add `--profile observability` to the demo stack's `up` for these, each with its demo port:
- Prometheus on :19090;
- Alertmanager on :19093, which sends alerts to Mailpit;
- Grafana on :13000 with the "HouseVision services" dashboard.

`node tools/trace.mjs <correlationId>` prints every service's log lines for one request, in order. The id is in the `x-correlation-id` response header and in every error body. See ADR-034.

## Load tests
k6 scripts in `tests/load` check the performance and scale targets against the demo stack: 1,000 users for 15 minutes, 200 generation runs at once, and 20 editors on one design. See `tests/load/README.md` and ADR-035.

The security review is in `docs/security/SECURITY-REVIEW.md`. Two live probes in `tests/security` run in CI against the demo stack. One has a stranger call every API operation with someone else's ids (IDOR). The other checks every role against every cell of the permission matrix. See ADR-036.

The accessibility audit (`tests/a11y`, ADR-037) also runs in CI. It checks every page in Chrome with axe-core against WCAG 2.1 AA, walks it by keyboard, and checks that nothing scrolls sideways at 320 px. The report is in `docs/accessibility/ACCESSIBILITY-AUDIT.md`.

Deployment to one VM behind HTTPS is in `docs/deploy/DEPLOYMENT.md` (ADR-039). `infra/deploy/` holds the production override, Caddy, the secret generator, and the backup, restore, deploy and smoke scripts. The final report is `docs/reports/FINAL-REPORT.md` and the viva preparation is `docs/viva/VIVA-PREP.md`.

The evaluation plan (paper Table II, ADR-038) is in `docs/reports/EVALUATION.md`, with raw results in `docs/reports/evaluation/`. CI runs the 100-question RAG evaluation on every push, and short latency and convergence checks against the demo stack. The usability study protocol (SUS, option ratings for NDCG@5) is in `docs/evaluation/USABILITY-STUDY.md`, and the scripts are in `tests/evaluation`.

## Layout
- `packages/contracts` — event schemas + OpenAPI (write these first)
- `packages/shared` — logger, config, errors, HTTP app, outbox, idempotent consumer
- `packages/design-engine` — deterministic constraint engine
- `services/*` — one folder per service; `apps/web` — frontend
- `tests/integration` — the end-to-end flow across the real services (ADR-018)
- `templates/service` + `tools/create-service.mjs` — new service scaffold

## New service

    npm run create-service -- identity-svc --port 4001
    npm install && npm test -w @housevision/identity-svc
    docker build -f services/identity-svc/Dockerfile -t housevision/identity-svc .

Ports: gateway 4000, identity 4001, project 4002, site 4003, design 4004 (generation-worker 4005, health only).
