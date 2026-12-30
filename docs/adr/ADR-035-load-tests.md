# ADR-035 — Load tests: k6 in Docker against the Compose stack, seeded through the public API
Status: accepted (2026-12-29).

## Context
These NFRs give numbers that only a load test can check:
- NFR-PERF-01: reads p95 ≤ 300 ms and p99 ≤ 1 s, "verified by a 15-minute load test of 1,000 concurrent users". Any breach fails the release check.
- NFR-PERF-02: writes p95 ≤ 500 ms.
- NFR-PERF-07: generation p95 ≤ 60 s.
- NFR-PERF-08: a change reaches the other editors with p95 ≤ 500 ms.
- NFR-SCAL-01: 1,000 concurrent users.
- NFR-SCAL-03: 200 generation jobs at the same time, queued and not rejected.
- NFR-SCAL-04: 20 editors on one design.

The tests have to run on the team's laptops and in the demo stack. There is no staging environment yet.

## Decision
- **Tool: k6, run from the `grafana/k6` image on the Compose network.** Scripts are plain JavaScript. Thresholds turn the NFR numbers into a pass or fail exit code, and WebSockets are built in. Nobody has to install anything except Docker. Locust would need Python and a separate WebSocket client. Artillery's thresholds are weaker.
- **Traffic goes through the web app's nginx** (`http://web:8080`), the same path a browser takes. It goes through the gateway, auth, rate limiting and the realtime proxy.
- **Seeded through the public API, not the databases** (`tests/load/seed.mjs`). It registers 70 accounts, verifies them through Mailpit, creates 3 projects each with requirements and a site, and generates designs. It does not write into any service's database (database per service), and the seed itself checks the full flow.
- **One session per simulated user.** Refresh tokens rotate and are single use (ADR-006), so users cannot share them. `seed.mjs sessions` signs in once per user before every run. Each user then refreshes its own access token a minute before it expires.
- **Rate limits are raised only for the run** with `infra/load.env`. It sets the gateway's per-user, per-IP and per-account login limits and the realtime connections per user through new `HV_*` Compose variables. Without the file, the defaults stay as they were. Every simulated user comes from one IP and 1,000 users share 70 accounts (the Free plan allows 3 projects per account). With the production limits, the run would only measure the rate limiter.
- **Three scenarios, one per target group** (`tests/load/README.md`):
  - `launch` is the release check. Reads are tagged `kind:read` and writes `kind:write`, so each has its own threshold. A `409` on an edit is expected and counted on its own, not as a failure.
  - `generation` checks that 200 runs at once are all queued and finish.
  - `editors` puts 20 sockets on one design. Each editor changes its own room, which is how people really co-edit, so edits rebase instead of conflicting. Each change carries its send time in `clientId`, and the other sockets measure how long it took to arrive. They all run in the same k6 process, so there is one clock.
- **A contract test** (`tests/load/test/contracts.test.ts`) checks that the commands and realtime frames the k6 scripts send still match `command.v1` and `realtime.v1`. k6 cannot import the contracts package.

## Results
The runs used one laptop for everything: an Intel i7-12650H (16 threads) with 16 GB, Docker Desktop with 16 CPUs and 8 GB, and the whole stack plus k6 on it. They ran on 2026-12-29 and 2026-12-30. Each launch run was 1,000 users with 5 min of ramp and 15 min of hold.

| Launch run | Reads p95 / p99 | Writes p95 | Failed | Throughput |
|---|---|---|---|---|
| 1. As built, one instance each | 3.23 s / 4.73 s | 3.35 s | 0.17 % | 375 req/s |
| 2. After the nginx keepalive fix | 1.36 s / 2.03 s | 2.07 s | 0 | 651 req/s |
| 3. + 2 api-gateway, 3 design-svc | 1.52 s / 2.49 s | 155 ms | 0 | 797 req/s |
| 4. + 2 estimation-svc | **383 ms** / 740 ms | 436 ms | 0 | 859 req/s |
| 5. + 2 site-svc, logger fix | 435 ms / 647 ms | 496 ms | 0 | 833 req/s |
| Target | 300 ms / 1 s | 500 ms | < 1 % | |

On this laptop, runs 4 and 5 meet every launch target except read p95, which is 383–435 ms against 300 ms. At that point every replica was at its one-core limit and Postgres was at about 1.9 cores, with the machine out of CPU. Adding another instance (run 5) only moved CPU between containers, so the laptop's limit is about 850 requests a second. Three more launch runs were voided because the laptop suspended in the middle: two with 3 gateways, and one after which Docker Desktop stopped starting and stopping containers until it was restarted.

| Generation, 200 runs requested at the same moment | Queued | Rejected | Finished | Request to designs p95 |
|---|---|---|---|---|
| A. Overlay without site-svc | 197 | 3 × 500 (logger bug, below) | 197 | 89 s |
| B. After the logger fix | 194 | 6 × 503 (site-svc timeout) | 194 | 91 s |
| C. + 2 site-svc | **200** | **0** | **200** | 129 s |
| Target | all | 0 | all | 60 s |

Run C meets NFR-SCAL-03: every run was queued and finished. It misses NFR-PERF-07 on this machine for want of cores, not because anything failed. The worker spread over up to 9.8 cores, about 6.4 CPU-seconds per run, so finishing 200 runs within 60 s needs about 21 cores. The deployment scales generation-worker on queue depth (HLD 7). In run B, 71 runs could not get the cost model from estimation-svc within the 2 s upstream timeout (HLD 4). They were not refused: as designed, they scored budget by wall length instead. With 2 site-svc instances (estimation reads from site-svc), that number fell to 4.

| Editors, 20 on one design for 7 min | Edits applied | Conflicts | Changes delivered | Change to other editors p95 / p99 | Edit p95 |
|---|---|---|---|---|---|
| Result | 2,074 | 14 | 39,406 (19 per edit) | **42 ms** / 93 ms | 42 ms |
| Target | | | | 500 ms | 500 ms |

NFR-SCAL-04 and NFR-PERF-08 are met with a wide margin.

### Found and fixed on the way
- **nginx opened a new upstream connection per request.** The `proxy_pass $variable` from ADR-034 (re-resolving the gateway's address) disables upstream keepalive. At about 400 req/s the gateway's listen queue overflowed (187,233 drops) and nginx used about 27k ephemeral ports. Most requests then waited out a 1 s SYN retry: the gateway measured p95 90 ms while k6 saw 3.2 s. Fix: an `upstream` block with `server … resolve` (open source since nginx 1.27.3), `keepalive 128` and a 30 s idle timeout, which stays below Fastify's 72 s. The re-resolution is kept. After it there were 0 overflows and 36 sockets in TIME_WAIT.
- **RabbitMQ's and MongoDB's health checks took up to 4 cores.** Every 3 s, `rabbitmq-diagnostics` boots an Erlang VM and `mongosh` a Node runtime. The idle broker swung between 0.6 % and 395 % CPU. They now use `start_interval: 2s` while starting and `interval: 30s` after that.
- **Logging a DOMException turned a warning into a 500.** ADR-034 made the shared logger copy errors onto their own prototype, to keep the type name. A fetch timeout (`AbortSignal.timeout`) throws a DOMException, and its `name`, `message` and `code` are enumerable getters that throw on anything but a real instance. pino's serializer reads them all. So design-svc's "estimation service not available" warning threw, and the request it was meant to protect failed. The copy is now a plain Error, with the original's name and constructor as own properties. It also keeps the error's own fields, such as a status, which the old copy dropped. A test covers it.
- **The editors script let its socket token expire after 5 minutes.** Re-auth sent the cached token, which could have seconds left. It now sends one that is good for longer than the re-auth interval.
- **One Node process per service caps it at roughly one core.** design-svc had a busy event loop (its `/healthz` took 240 ms against 16 ms for `/livez`), and profiling showed no single hotspot: driver I/O, JSON, BSON, fetch and GC. The architecture's answer is more instances (HLD 7). `infra/load.compose.yml` adds replicas for the load runs (2 api-gateway, 3 design-svc, 2 estimation-svc, 2 site-svc), and `prometheus.load.yml` scrapes each replica separately through DNS discovery. Their read models are safe with several consumers: updates apply only when newer, by event time or version.

Not fixed, for later: estimation context fans out to 4 HTTP calls per request (undici `fetch` was 20 % of its CPU). A per-request cache of the design and requirement would cut that.

## Consequences
- `bash tests/load/run.sh launch` is the release check that NFR-PERF-01 asks for. It exits non-zero on a breach.
- The scale-out overlay is part of the result. With one instance per service, this laptop tops out at about 650 req/s, short of 1,000 users. A deployment needs at least the instance counts in `infra/load.compose.yml`, and should scale on CPU.
- The laptop numbers are a lower bound, not a production figure. The stack, its databases and k6 all share one machine. Before launch, run the check again on deployment-sized hardware (Increment 4, deploy).
- `infra/load.env` must never be used in a deployment. It turns off brute-force protection in practice.
