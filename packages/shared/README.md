# @housevision/shared
Cross-cutting helpers every Node service uses. See ADR-006.

| Module | What | Requirement |
|---|---|---|
| `logger` | pino JSON logs with `service`, `correlationId`; drops password/token/secret keys, masks emails and phone numbers | NFR-OBS-01, NFR-PRIV-05 |
| `correlation` | `withCorrelation(id, fn)` / `getCorrelationId()` (AsyncLocalStorage); header `x-correlation-id` | NFR-OBS-01 |
| `config` | `loadConfig(zodSchema)` — fail fast listing every bad env var; `baseConfigSchema` | — |
| `errors` | `ProblemError` + `notFound()`, `conflict()`, `fromZod()`…; `toProblem(err)` → RFC 7807, unknown errors become a bare 500 | HLD 4 |
| `db` | `inTransaction(pool, fn)` over any `pg.Pool` | — |
| `outbox` | `OUTBOX_DDL`, `enqueueEvent(tx, evt)` in the business transaction, `OutboxRelay` (SKIP LOCKED, backoff, multi-instance safe) | ADR-001, NFR-REL-05 |
| `consumer` | `PROCESSED_EVENTS_DDL`, `idempotentHandler({pool, consumer, handle})` — dedupe row + effects in one transaction; malformed events throw `NonRetryableError` (dead-letter) | NFR-REL-05 |
| `membership` | `createHttpMembershipClient(projectUrl)` calls project-svc `/membership` with the caller's token (fails closed with 503); `authorize(m, {roles, writable})` applies ROLES.md roles and project-state overrides | ROLES.md Matrix 1, 3 |
| `membership-replica` | `createMembershipAccess(pool, http)`: `read` answers views from the service's own copy (`MEMBERSHIP_REPLICA_DDL`, fed by `applyMembershipEvent` for `MEMBERSHIP_EVENTS`), `get` asks project-svc for changes | ADR-030 |
| `amqp-consumer` | `startAmqpConsumer`: durable queue with retries and `<queue>.dead`, or `broadcast: true` for a private per-instance queue (every instance hears every message) | ADR-001, ADR-015 |
| `metrics` | Prometheus registry (`prom-client`): `hv_http_*` per route template, `hv_events_handled_total` and `hv_event_handling_duration_seconds` from `startAmqpConsumer`, `hv_outbox_pending` from `OutboxRelay`, `hv_errors_total`; `captureError(logger, err, where)` logs the stack with a `fingerprint`; `startMetricsServer(port)` | NFR-OBS-02, 06, ADR-034 |
| `http` | `createHttpApp`: correlation id, RFC 7807 errors, a log line and metrics per request, `/livez` and `/healthz`. `startHttpApp` also serves `/metrics` on `METRICS_PORT` (default 9464, `off` to disable), never on the public port | NFR-OBS-01, 02, 04 |
| `ids` | `stableUuid(...parts)`: a deterministic v5-shaped id, so retried work rewrites instead of duplicating | ADR-014 |

```ts
await inTransaction(pool, async tx => {
  await tx.query('INSERT INTO projects ...', [...]);
  await enqueueEvent(tx, createEvent({ type: 'project.created', producer: 'project-svc', correlationId: getCorrelationId()!, data }));
});
new OutboxRelay(pool, rabbitPublisher, { logger }).start();
```

## Tests
`npm test -w @housevision/shared`. PostgreSQL tests run when `TEST_DATABASE_URL` is set (CI does); locally:

    docker run -d --rm --name hv-test-pg -e POSTGRES_PASSWORD=test -e POSTGRES_DB=hv_test -p 55432:5432 postgres:16
    TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/hv_test npm test -w @housevision/shared
