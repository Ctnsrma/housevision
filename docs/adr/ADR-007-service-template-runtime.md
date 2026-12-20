# ADR-007 — Service template and runtime
Status: accepted (2026-12-20)

## Decision
- HTTP basics live in `@housevision/shared` `createHttpApp()` (Fastify 5): correlation id from/to `x-correlation-id` (malformed ids replaced), one structured log line per request, RFC 7807 for every error and 404, `GET /healthz` with optional readiness checks (503 when one fails), graceful SIGTERM shutdown. Services stay thin and fixes reach all of them.
- `templates/service` + `tools/create-service.mjs <name> --port <n>` generate a service: `src/{config,app,main}.ts`, test, Dockerfile, README. `buildApp()` is separate from `main.ts` so tests use `app.inject()` without a port.
- Runtime: TypeScript run directly with `tsx` (`node --import tsx`). Workspace packages ship `.ts` sources, so there is no per-package build step; `npm run build` is a type-check. Revisit (bundle with esbuild) if cold start or image size matters.
- Docker: build context is the repo root, `npm ci --omit=dev --workspace=<svc>`, runs as `node`, HEALTHCHECK on `/healthz`. `.dockerignore` excludes docs, apps, tests and env files.
- Port plan: gateway 4000, identity 4001, project 4002, site 4003, design 4004, generation-worker 4005.

## Consequences
Images contain the whole `packages/` tree (small today). Type errors are caught by CI `npm run build`, not at runtime.
