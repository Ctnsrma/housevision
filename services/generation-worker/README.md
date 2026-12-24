# generation-worker
Runs design generation off the request path (FR-GEN-02..04, 31; NFR-PERF-07, NFR-SCAL-03, NFR-REL-04). It is stateless: it uses a queue and no database. Decisions: ADR-013 (generator), ADR-015 (this worker), ADR-026 (budget by cost).

```
generation.requested ──► [jobs queue] ──► engine thread (design-engine generate) ──► generation.completed | generation.failed
                                               │ every ≤ 1 s                       └► generation.progress
generation.cancelled ──► [per-instance broadcast queue] ──► stop the running job, or skip it when it arrives
```

How it works:
- **The job is self-contained.** `generation.requested.input` carries the engine request, so the worker calls no other service.
- **Budget is scored by cost** (FR-EST-28) when the job carries `cost` (a price catalog, the project's own prices, the inputs and the budget). The engine thread builds `costScorer` from `@housevision/estimation` and passes it to `generate()`. Without it, budget is scored by wall length.
- **Engine threads.** The engine is CPU-bound, so it runs in `CONCURRENCY` worker threads (default: cores − 1). The main thread keeps the broker connection and `/healthz` responsive. Prefetch equals the number of threads, so extra jobs wait in RabbitMQ rather than being refused.
- **Jobs are never lost silently.**
  - A job is acknowledged only after its outcome is confirmed by the broker. If the instance dies, the job returns to the queue.
  - Broker errors and crashed threads are retried 3 times, then the job goes to `generation-worker.jobs.dead`.
- **Same job, same outcome.**
  - The engine is deterministic for a given seed, and the outcome event id and candidate ids derive from the job id.
  - A redelivered job therefore publishes an identical event, which design-svc's dedupe drops.
  - Engine errors are deterministic too, so they become `generation.failed` rather than retries.
- **Cancel** (FR-GEN-04): `generation.cancelled` reaches every instance.
  - A running job is asked to stop and publishes nothing. A thread that ignores the request is terminated after `STOP_GRACE_MS`.
  - A job not yet started is skipped while the cancel is remembered (`CANCEL_TTL_S`).
  - An instance that started after the cancel still runs the job, and design-svc discards the result.
- **Time limit:** after `JOB_TIMEOUT_S` the engine stops and the designs found so far are published. If it found none, `generation.failed` reports a timeout.

| Env | Default | |
|---|---|---|
| `AMQP_URL` | — | required |
| `CONCURRENCY` | cores − 1 | engine threads = jobs in flight |
| `JOB_TIMEOUT_S` / `STOP_GRACE_MS` | 120 / 5000 | per-job limit; grace before terminating a thread |
| `PROGRESS_INTERVAL_MS` | 1000 | at most 2000 (NFR-PERF-07) |
| `CANCEL_TTL_S` | 3600 | how long a cancel is remembered |
| `PORT` | 4005 | `/healthz` only |

    npm test -w @housevision/generation-worker                    # unit tests and real engine threads
    TEST_AMQP_URL=amqp://guest:guest@localhost:55672 npm test -w @housevision/generation-worker   # adds the RabbitMQ run

Scaling: run more instances against the same queue. The production target scales on queue depth (HLD 7).
