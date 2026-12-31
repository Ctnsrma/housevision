# HLD 8/9 — Deployment and cross-cutting
Local: docker-compose (PG, Mongo, Redis, RabbitMQ, MinIO). Capstone demo: single VM/managed containers, one compose stack, TLS at proxy. Production target: Kubernetes, HPA on queue depth for generation-worker, managed PG/Mongo, CDN for web. CI: lint, type-check, unit, contract, integration (containers), build images; CD to staging on main.
Security (STRIDE highlights): Spoofing → JWT + short expiry + MFA option; Tampering → TLS, signed webhooks, immutable approved versions; Repudiation → audit event stream; Info disclosure → IDOR checks via project-scoped RBAC default-deny, hashed share tokens; DoS → rate limits, job queue limits, per-plan quotas; Elevation → AI permission intersection, no cross-service DB access, secrets in env/secret store.
Observability (ADR-034):
- **Logs:** structured JSON with `service` and `correlationId` on every line, personal data masked.
- **Metrics:** RED metrics per route, plus event outcomes, job durations, outbox backlog and AI calls. Each service serves them on its internal port 9464. RabbitMQ provides queue depth.
- **Tracing:** the correlation id serves as the trace id (`tools/trace.mjs`). OpenTelemetry is deferred.
- **Errors:** grouped by fingerprint.
- **Health:** `/livez` and `/healthz`.
- **Alerts and dashboard:** Prometheus alerts with unit tests, sent by e-mail through Alertmanager, and a Grafana dashboard (compose profile `observability`).
Load tests (ADR-035): k6 scripts in `tests/load` run against the Compose stack through nginx, with sessions seeded through the public API. Thresholds come from NFR-PERF-01/02/07/08 and NFR-SCAL-01/03/04, and `run.sh launch` is the release check.
Security review (ADR-036, `docs/security/SECURITY-REVIEW.md`): live IDOR and role-matrix probes in `tests/security` run in CI against the demo stack, and every contract operation must be probed or excluded with a reason. Security events and the admin audit log are append-only. Development secrets are refused in production. TLS, HSTS, encryption at rest and a secret store come with the deployment.
Resilience: timeouts, retries with jitter, circuit breakers, bulkheads (generation isolated), graceful degradation (AI/billing/notification down ≠ editing down).
