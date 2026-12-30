# Load tests (ADR-035)

[k6](https://grafana.com/docs/k6/) scripts that drive the Compose demo stack the way browsers do: through the web app's nginx, with real signed-in sessions. They check the performance and scale NFRs and fail when a target is missed.

| Scenario | What it does | Targets (threshold) |
|---|---|---|
| `launch.js` | Up to 1,000 users (5 min ramp, 15 min hold). Each one loads the dashboard and a project, opens a design and its estimate context, and in a quarter of visits edits the roof finish. It waits 1–3 s between the project and the design, and 2–5 s before the next visit. | reads p95 < 300 ms and p99 < 1 s (NFR-PERF-01); writes p95 < 500 ms (NFR-PERF-02); < 1 % failed requests; 1,000 concurrent users (NFR-SCAL-01) |
| `generation.js` | 200 users ask for designs on 200 different projects at the same moment, then poll until each run ends. | every run queued, none rejected or failed (NFR-SCAL-03); request to designs p95 < 60 s (NFR-PERF-07) |
| `editors.js` | 20 people of one project are joined to one design over `/realtime`. Each changes its own room's floor finish every 2–6 s; the other 19 sockets time how long the change takes to arrive. | change to other editors p95 < 500 ms (NFR-PERF-08); 20 editors on one design (NFR-SCAL-04) |

A `409` on an edit is the right answer when someone else changed the same thing first. It is counted (`edit_conflicts`) and does not count as a failure.

## Running

You need Docker and Node 22. k6 runs from the `grafana/k6` image on the stack's network, so there is nothing else to install.

```bash
# 1. The demo stack, with the rate limits raised (every simulated user comes from one IP and shares 70 accounts), and
#    with 2 api-gateway, 3 design-svc (infra/load.compose.yml; HV_GATEWAY_REPLICAS, HV_DESIGN_REPLICAS) and 2 estimation-svc (HV_ESTIMATION_REPLICAS).
docker compose -p housevision-demo --env-file infra/demo.env --env-file infra/load.env \
  -f infra/docker-compose.yml -f infra/load.compose.yml --profile services --profile observability up -d --wait

# 2. Test data, once per stack: 70 accounts with 3 projects each, designs generated for the first.
node tests/load/seed.mjs accounts      # about 1–2 minutes

# 3. Before every run: fresh sessions (refresh tokens are single use, so a run uses up the ones it was given).
node tests/load/seed.mjs sessions

# 4. One scenario. Options after the name go to k6.
bash tests/load/run.sh launch                       # the full release check, about 21 minutes
bash tests/load/run.sh launch -e VUS=50 -e HOLD=1m  # a short run
bash tests/load/run.sh generation
bash tests/load/run.sh editors -e DURATION=5m
```

k6 prints the summary and exits non-zero when a threshold fails. The summary is also saved to `tests/load/.data/results/<scenario>-<UTC time>.json`. While a run is going, the Grafana dashboard (http://localhost:13000) shows the request rates, latencies, queue depths and errors per service.

`infra/load.env` only exists for these runs. It raises the gateway's per-user, per-IP and per-account login limits and the realtime connections per user. Never use it in a deployment. Without it, the gateway rate-limits the test after the first few hundred requests.

`infra/load.compose.yml` runs more instances of the three services that hit one core's limit, as a deployment scales them out (HLD 7). With one instance each, the laptop stack tops out at about 650 requests a second. The overlay drops those services' host ports, because replicas cannot share them, and points Prometheus at `prometheus.load.yml`, which scrapes each replica separately. To go back to the normal stack, run `up` again without the overlay and without `infra/load.env`.

`seed.mjs` settings, from the environment: `BASE` (http://localhost:18080), `MAIL` (Mailpit, http://localhost:18025), `ACCOUNTS` (70), `SESSIONS` (1000), `EDITOR_SESSIONS` (20), `CONCURRENCY` (8). `run.sh` settings: `NETWORK` (housevision-demo_default), `BASE` (http://web:8080), `K6_IMAGE`.

Seeded data and tokens are kept in `tests/load/.data/` and are not committed. The Free plan allows 10 generation runs per account per day. Seeding uses 1 per account and `generation.js` uses 3, so after about 3 burst runs in a day, seed new accounts.

## Results

Results from the runs are in ADR-035 and include the machine they ran on. One laptop runs the whole stack and k6 at the same time, so a missed target there does not prove a production deployment would miss it too. A pass, though, sets the minimum the stack can handle.
