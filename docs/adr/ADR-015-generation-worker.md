# ADR-015 — generation-worker: threads, delivery, cancel and progress
Status: accepted (2026-12-21)

## Context
HLD 2 makes generation a stateless, CPU-bound worker fed by a queue. The requirements it must meet:
- NFR-PERF-07: p95 ≤ 60 s, with a progress update at least every 2 s;
- NFR-SCAL-03: excess jobs are queued, not rejected;
- NFR-REL-04: no job is lost silently;
- FR-GEN-04: cancel.

ADR-014 already put the whole engine input in the job. Three things were open:
- how a worker with no database keeps the outbox and idempotency rules;
- how cancel and progress travel;
- how a CPU-bound task coexists with a broker connection.

## Decision
- **Engine threads.** The engine runs in a fixed pool of `worker_threads`, `CONCURRENCY` of them.
  - The main thread owns the broker and `/healthz`, so a long run never misses heartbeats.
  - A thread that crashes is replaced, and its job is retried.
  - Stopping uses a `SharedArrayBuffer` flag that the engine's `shouldCancel` reads every generation. A thread that does not stop within `STOP_GRACE_MS` is terminated.
  - Threads load the TypeScript engine through tsx, the same runtime as the services.
- **Delivery without a database.**
  - The job is acknowledged only after the outcome event is confirmed by the broker (publisher confirms). This replaces the outbox: if the publish fails, the job is retried, and if the process dies, the unacked job returns to the queue.
  - The outcome event id is `stableUuid(jobId, 'outcome')` and candidate ids are `stableUuid(designRequestId, candidate)`. Since generation is deterministic, a redelivered job produces the same event, and design-svc's dedupe drops it.
  - Errors are split two ways:
    - errors from the engine itself are deterministic and become `generation.failed`;
    - broker errors and dead threads are transient: they are retried 3 times, then the job is dead-lettered.
- **Back-pressure.** Prefetch equals the number of threads, so waiting jobs stay in RabbitMQ (NFR-SCAL-03) and more instances share the queue. The production target scales on queue depth (HLD 7).
- **Cancel** is a new event, `generation.cancelled`, sent by design-svc from its outbox when a run is cancelled.
  - Every instance listens on a private broadcast queue, a new `broadcast` option of the shared consumer.
  - A running job is stopped, and a job not yet started is skipped for `CANCEL_TTL_S`.
  - A cancel can be missed by an instance that started later. Its result is then discarded by design-svc, which costs only CPU.
- **Progress** is a new event, `generation.progress`, at most one per job per `PROGRESS_INTERVAL_MS` (default 1 s, capped at 2 s), always including the final generation.
  - Progress is ephemeral. design-svc applies it without the dedupe table, keeping only forward progress on a queued run, so duplicates and reordering are harmless.
  - A failed progress publish is only logged.
- **Time limit.** After `JOB_TIMEOUT_S` (default 120 s) the engine is asked to stop. The designs found so far are published, or `generation.failed: generation timed out` when there are none.

## Consequences
- HLD 4 gains `generation.progress` and `generation.cancelled`. The contracts test keeps the catalog and the schemas in step.
- Progress costs one design-svc row update per job per second. That is fine at Capstone scale; Redis is the step up if it is not.
- The worker needs only RabbitMQ, so local and CI runs are simple. Its tests run the real engine in threads, and a RabbitMQ test runs the whole loop.
