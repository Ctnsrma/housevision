# HouseVision
AI-based parametric house design and interactive 3D visualization. Start with `CLAUDE.md`, then `docs/ROADMAP.md`.

    npm install
    npm test            # all workspaces + tooling tests (set TEST_DATABASE_URL to include PostgreSQL tests)
    npm run infra:up    # PG, Mongo, Redis, RabbitMQ, MinIO (dev passwords only)

## Layout
- `packages/contracts` — event schemas + OpenAPI (write these first)
- `packages/shared` — logger, config, errors, HTTP app, outbox, idempotent consumer
- `packages/design-engine` — deterministic constraint engine
- `services/*` — one folder per service; `apps/web` — frontend
- `templates/service` + `tools/create-service.mjs` — new service scaffold

## New service

    npm run create-service -- identity-svc --port 4001
    npm install && npm test -w @housevision/identity-svc
    docker build -f services/identity-svc/Dockerfile -t housevision/identity-svc .

Ports: gateway 4000, identity 4001, project 4002, site 4003, design 4004 (generation-worker 4005, health only).
