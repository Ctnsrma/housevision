# ADR-006 — Shared runtime helpers (logging, errors, outbox, idempotency)
Status: accepted (2026-12-20)

## Decision
- **Logging:** pino, JSON to stdout, ISO UTC time, `service` + `correlationId` on every line. Sanitising happens in the logger itself (not by convention): keys matching password/secret/token/authorization/cookie/api key/otp/signature are replaced with `[REDACTED]`; emails and phone numbers in any string are masked (NFR-PRIV-05).
- **Correlation:** AsyncLocalStorage; HTTP header `x-correlation-id`; consumers bind the event's `correlationId`.
- **Config:** zod schemas over env vars, validated once at startup.
- **Errors:** RFC 7807 `application/problem+json`; unknown errors map to a generic 500 with no detail.
- **Outbox:** table per service DB (`OUTBOX_DDL`), written in the business transaction; a polling relay claims rows with `FOR UPDATE SKIP LOCKED`, publishes, marks `published_at`; failures back off exponentially (cap 300 s). Polling (not LISTEN/NOTIFY or CDC) is the simplest thing that works at our scale.
- **Idempotent consumers:** `processed_events(consumer, event_id)` row inserted in the same transaction as the handler's effects; duplicate → skip. Schema-invalid messages are non-retryable (dead-letter).
- PostgreSQL integration tests run in CI via a service container.

## Consequences
At-least-once delivery end to end: a crash between publish and commit can republish; consumers must use `idempotentHandler`. Mongo-only services (none yet) would need their own dedupe store.

## Amendment (2026-12-21)
Outbox rows are published in `seq` (bigserial) order, not `created_at`: every row written in one transaction shares the same `now()`, so `created_at` could publish e.g. `member.added` before `project.created`. Services add the column with a new migration.
