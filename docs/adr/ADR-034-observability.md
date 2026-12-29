# ADR-034 — Observability: Prometheus metrics on an internal port, correlation-id tracing, alerts with unit tests
Status: accepted (2026-12-29).

## Context
NFR-OBS-01..07 ask for:
- structured logs with a shared correlation id;
- RED metrics plus queue depth and job durations;
- end-to-end tracing;
- health checks;
- alerts at given thresholds;
- errors grouped by cause;
- a record of every AI call.

HLD 8 names OpenTelemetry traces, RED metrics, dashboards and alerts.

Already in place before this item:
- pino JSON logs that mask personal data;
- the correlation id: taken from `x-correlation-id` or made by the first service, passed on every service-to-service call and every event, and returned in every error body;
- `/healthz` with dependency checks.

Missing:
- metrics, alerts and dashboards;
- error grouping;
- the AI call record;
- all of the above in ai-svc, which also ignored the correlation id.

## Decision

### Metrics (NFR-OBS-02)
- **Prometheus format, through `prom-client`, in `@housevision/shared`.** Every Node service gets the metrics without changing its own code:
  - `createHttpApp` counts every request;
  - `startAmqpConsumer` counts every event;
  - `OutboxRelay` reports its backlog.
- ai-svc uses `prometheus_client`, with the same metric names and labels.
- **Series:**
  - `hv_http_requests_total{service, method, route, status}` and `hv_http_request_duration_seconds` (a histogram). These are rate, errors and duration.
  - `hv_events_handled_total{queue, type, outcome}`, where the outcome is processed, duplicate, retry or dead.
  - `hv_event_handling_duration_seconds{queue, type}`. On the generation and export queues this is the job duration.
  - `hv_outbox_pending` (counted when Prometheus scrapes).
  - `hv_errors_total{type, where}`.
  - The `hv_ai_*` series described below.
  - The default process metrics.
- **Queue depth comes from RabbitMQ's own Prometheus plugin**, which the image already enables. It is read per queue, which includes the `.dead` queues.
- **Labels are kept low-cardinality.**
  - A route is its template (`/v1/designs/:id`).
  - Where only a catch-all matched (the gateway's proxy), ids, numbers and tokens in the path become `:id`.
  - Unmatched 404s share one label.
  - The event type comes from the message body, because a retried message is re-sent straight to its queue and its routing key is then the queue name.
- **Served on a port of its own, 9464, and never on the public port.**
  - Compose does not publish it and the gateway has no route to it, so the gateway cannot expose another service's metrics, or its own.
  - `METRICS_PORT=off` turns it off.
  - On a shared host in development, the services after the first run without metrics instead of failing to start.

### Health (NFR-OBS-04)
- `/livez` means the process answers. It does not check dependencies, so an orchestrator does not restart a service because the database is slow.
- `/healthz` stays the readiness check, with dependency checks. Compose health checks keep using it.

### Tracing (NFR-OBS-03)
- **The correlation id is the trace id; OpenTelemetry is not added for now.**
  - The id already crosses every HTTP hop and every event, and every log line carries it.
  - `tools/trace.mjs <id>` reads the stack's JSON logs, keeps that id's lines and prints them as a waterfall: each request from its start, with its duration, service, route and status, and any error with its fingerprint.
  - The id is in the browser's response header and in every error body, so a user's error report leads straight to its trace.
- **Why not OpenTelemetry now:**
  - It adds an SDK of about 30 packages to every service, a collector and a trace store, on a network that has made installing packages unreliable.
  - For a single-region stack of this size, the correlation id answers the same question: which services did this request touch, in what order, and where did it fail.
- **To change this later:** the id is a W3C-compatible random value, and pino and Fastify have OpenTelemetry instrumentation. Adding it later means a new ADR, not a rewrite.
- Open gap: the realtime round trip (NFR-PERF-08) is not measured yet.

### Errors (NFR-OBS-06)
- Every unexpected error is logged once, with its stack, a **fingerprint** and where it happened (http, an event, an unhandled rejection), and is counted in `hv_errors_total`.
  - The fingerprint hashes the error type and the first stack frame in our own code, without line numbers. The same bug gets the same fingerprint whatever its message, and keeps it across edits that only move lines.
  - Grouping by cause is a search for `"unexpected error"` grouped by `fingerprint`.
  - Deliberate problem responses (409, 422) are not errors.
  - A failed event carries the fingerprint too.
- Messages and stacks are masked like every other log field.
- Fixed along the way: error log lines named every error type `Object`. The masking ran before pino's error serializer and turned errors into plain objects; it now keeps the error's class.
- Not built: errors in the browser are not collected yet.

### AI calls (NFR-OBS-07)
- **Every call to Claude** gets one log line (`ai call`) and metrics:
  - the kind of call: parse, answer or assist;
  - the model that actually answered (a server-side fallback may answer instead);
  - the outcome;
  - input, output and cache tokens;
  - estimated cost;
  - latency;
  - the provider's request id.
- **Never logged:** the prompt, the answer or the user id.
- **Cost is in millionths of a US dollar, as integers.** It is an estimate at list price, like paise for rupees. A model missing from the price table is logged with no cost rather than a guessed one.
- The token counts sit under `usage`, because the log masker redacts any field whose name contains "token".

### ai-svc logs
- ai-svc now writes proper JSON lines, with the same fields as the Node services.
- It reads and returns `x-correlation-id`, passes it to project-svc and design-svc, binds an event's correlation id while handling it, and puts it in every problem body.

### Alerts (NFR-OBS-05)
Prometheus rules in `infra/observability/alerts.yml`, with thresholds from the NFRs:

| Alert | Fires when |
|---|---|
| HighErrorRate | 5xx above 2% for 5 minutes, with some traffic |
| ReadLatencyHigh | read p95 above 300 ms for 10 minutes (NFR-PERF-01) |
| WriteLatencyHigh | write p95 above 500 ms for 10 minutes (NFR-PERF-02) |
| JobsSlow | generation or export p95 above 60 s (NFR-PERF-07, 11) |
| AiAnswersSlow | AI answer p95 above 10 s (NFR-PERF-10) |
| QueueGrowing | a queue's slope stays positive for 15 minutes |
| DeadLetters | any dead-lettered message |
| OutboxBacklog | more than 100 events waiting for 10 minutes |
| ServiceDown | a service misses scrapes for 2 minutes |

- **The rules have unit tests** (`alerts.test.yml`, run by promtool). Each test feeds made-up series and states which alerts fire, when, and with what text, including cases that must not fire: low traffic, and a queue that grows and then drains.
- **Alertmanager sends e-mail.** Locally it goes to Mailpit; a deployment sets the address and the relay.

### Dashboards
- Grafana is provisioned with the Prometheus data source and one dashboard, "HouseVision services", with these rows:
  - requests (rate, 5xx share and p95 by service, plus the slowest and busiest routes);
  - events and jobs (outcomes, job p95, queue depth, dead letters, outbox backlog);
  - AI (calls, tokens, cost over the last 24 hours, latency);
  - errors and health (errors by type, services answering, alerts firing).
- Lines on the panels mark the NFR thresholds.
- **The stack is a compose profile, `observability`.** It runs Prometheus with 7 days of retention, Alertmanager and Grafana. The ports are bound to localhost, and Grafana is read-only for anonymous local viewers.
- `tools/check-observability.sh` validates the config, runs the alert tests and checks Alertmanager and the dashboard, using the tools inside the images. It runs in `test-all.sh` and in CI. CI also checks that the metrics answer on the internal port and that the gateway returns 404 for `/metrics`.

### Found while checking it in the running stack
Watching the stack with these tools showed four existing faults, fixed here:
- **A database restart took six services down for good.**
  - pg emits `error` on its pool when the database closes an idle connection. With no listener, Node exits.
  - Compose had no restart policy, so nothing brought them back.
  - Fix: every pool now goes through `watchPool` (log it, reconnect on the next query); app services have `restart: unless-stopped`; an unhandled rejection exits after logging, as Node's default does, rather than carrying on in an unknown state.
  - ai-svc's connection pool lent out connections the restart had closed, failing one request each. It now tests a connection before lending it.
  - Checked by restarting Postgres under the running stack: no service restarted, and none returned errors.
- **Restarting identity-svc logged everyone out for up to 10 minutes.**
  - Without `JWT_PRIVATE_KEY` it makes a new key at every start, but kept the fixed key id `identity-1`.
  - Verifiers held the old key under that id and rejected every new token until their cache expired.
  - Fix: a throwaway key now gets a key id of its own, so verifiers see an unknown id and fetch the new key. A configured key keeps its id.
- **Restarting the gateway broke the web app until nginx was restarted.** nginx resolved `api-gateway` once, at start-up, and kept the old address. Fix: it now asks Docker's DNS again every 10 seconds.
- **RabbitMQ could fail to start for good.** Its health check runs as root. Run before the broker's first boot finished, it created a root-owned Erlang cookie that the broker could not read. Fix: the check waits for the broker's own cookie.

## Consequences
- A service added later gets metrics, health and error capture from the shared package, with nothing to write.
- Seeing one request across services means reading logs, not a trace UI. The tool makes that one command, but there are no flame graphs.
- Log aggregation is still `docker compose logs`. A deployment needs a log store (Loki, or the platform's own) that can search by `correlationId` and `fingerprint`.
- Thresholds of the alerts live in one file next to their tests. Changing an NFR target means changing both.
