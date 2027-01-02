# HouseVision

**Describe a house. Get several designs that all obey the rules, then edit them in 2D and 3D.**

HouseVision is an AI-assisted parametric house design and interactive 3D visualization system. You describe a plot and a brief in plain terms, for example 30 × 50 ft, G + 1, three bedrooms and a budget. A deterministic design engine then generates several floor plans and checks every one against the building rules. You can compare them, edit them together in real time, see a cost estimate and export drawings.

![HouseVision landing page with a live 3D house](docs/reports/img/landing.png)

> B.Tech CSE final-year project, Lovely Professional University, team of 6.

## What it does

- **Requirements to designs.** A requirement form, or a description in English or Hindi parsed by AI, goes to a multi-objective (NSGA-II) generator. It returns ranked, diverse options scored on budget, space, light and vastu.
- **Constraint-first.** Only the engine (`packages/design-engine`) decides whether a design is valid: setbacks, floor area ratio, room sizes and adjacency. AI parses, ranks and explains, but it never decides validity. A design that breaks a hard rule cannot be approved.
- **One edit path.** Every change is a validated, reversible command. Undo, version history, live collaboration (server-ordered, with presence), approvals and the AI assistant all use the same path. Approved versions are immutable.
- **2D and 3D.** The plan is drawn on paper per floor, and there is an orbiting Three.js view of the whole house.
- **Cost estimates** are ranges (low, likely and high) with a price date, broken down by trade. Money is kept in integer paise.
- **Around the design:** a site and plot form, projects with roles and invitations, notifications by e-mail and in the app, plans and billing (sandbox), export to PDF, SVG and DXF (plus a PNG of the 3D view), an admin console, and two-factor sign-in.

![The design editor: plan, checks, scores and cost](docs/reports/img/editor.png)

## Quick start (the full demo stack)

You need Docker Desktop, Node 22 and a Chromium browser.

    npm install
    docker compose -p housevision-demo --env-file infra/demo.env -f infra/docker-compose.yml --profile services up -d --build --wait

| Open | Address |
|---|---|
| Application | http://localhost:18080 |
| E-mail inbox (Mailpit) | http://localhost:18025 |

The demo stack sends every e-mail to **Mailpit**, not to a real mailbox. That includes the verification link you need after creating an account. To stop the stack, run the same command with `stop` in place of `up -d --build --wait`. [`docs/reports/CAPSTONE-1-DEMO.md`](docs/reports/CAPSTONE-1-DEMO.md) has an eight-minute walkthrough.

AI runs with `AI_PROVIDER=offline` by default: deterministic rules and no model calls. To use Claude, set `AI_PROVIDER=claude` for ai-svc; see [`services/ai-svc/README.md`](services/ai-svc/README.md).

## Development

    npm install
    npm run infra:up       # PostgreSQL, MongoDB, Redis, RabbitMQ, Mailpit (dev passwords only)
    npm test               # every workspace plus the tooling tests
    npm run lint           # ESLint, zero warnings
    npm run audit          # dependency scan (high and critical)
    bash tools/test-all.sh # every CI check, run in parallel, with a one-line summary per part

Set `TEST_DATABASE_URL`, `TEST_AMQP_URL`, `TEST_MONGO_URL` and `TEST_REDIS_URL` to include the database, broker and end-to-end tests; without them those tests are skipped. `tools/test-all.sh` defaults them to local test containers on ports 55432, 55672, 57017 and 56379.

To work on one part, run `npm test -w @housevision/<name>`, for example `-w @housevision/web` or `-w @housevision/design-engine`.

## Architecture

Microservices, with a database per service, events through an outbox and idempotent consumers, and references between services by id only. Everything is TypeScript on Node except `ai-svc`, which is Python (FastAPI, pgvector). The web app uses React, Vite, React Three Fiber, TanStack Query and Zustand. Storage is PostgreSQL, MongoDB, Redis, RabbitMQ and S3-compatible storage (MinIO locally).

| Service | Port | Responsibility |
|---|---|---|
| api-gateway | 4000 | One entry point: auth check, rate limits, routing |
| identity-svc | 4001 | Accounts, sessions, two-factor sign-in, verification |
| project-svc | 4002 | Projects, members, roles, invitations |
| site-svc | 4003 | Requirements and site analysis |
| design-svc | 4004 | Designs, commands, immutable versions |
| generation-worker | 4005 | NSGA-II generation runs (health endpoint only) |
| estimation-svc | 4006 | Cost estimates |
| admin-bff | 4007 | Admin console backend |
| collab-svc | 4008 | Plan comments and the review that approves a version |
| realtime-gateway | 4009 | WebSocket live editing and presence |
| notification-svc | 4010 | E-mail and in-app notifications |
| billing-svc | 4011 | Plans, subscriptions, payments (sandbox), invoices |
| ai-svc | 4012 | Requirement parsing, knowledge-base answers with citations, assistant |
| export-worker | 4013 | PDF plans and reports, SVG, DXF |

Every service has `src/`, `test/`, a `Dockerfile`, a `README.md` and `/healthz`. The contracts (OpenAPI and event JSON schemas) in `packages/contracts` are written before the code. Architecture: [`docs/hld/`](docs/hld/). Decisions: [`docs/adr/`](docs/adr/) (40 ADRs).

### Repository layout

    apps/web                  React front end
    packages/contracts        OpenAPI and event schemas
    packages/shared           logger, config, errors, HTTP app, outbox, idempotent consumer
    packages/design-engine    deterministic constraint engine, commands, generator
    packages/estimation       cost model
    services/*                one folder per service
    tests/integration         end-to-end flow across the real services
    tests/{a11y,security,load,evaluation}
    infra/                    Docker Compose, observability, production deploy
    docs/                     requirements, HLD, ADRs, reports, viva
    templates/service         scaffold used by tools/create-service.mjs

## Results

Measured against the evaluation plan (paper Table II). Full method and raw data: [`docs/reports/EVALUATION.md`](docs/reports/EVALUATION.md).

| Question | Target | Measured | Status |
|---|---|---|---|
| Validity: options passing every hard rule | 100% | 1,017 of 1,017 | Met |
| Latency: p95 time to first options | < 30 s | 2.39 s (one user) | Met at light load |
| Collaboration: convergence after concurrent edits | 100% | 10 of 10 rounds, 0 of 364 notes lost | Met |
| RAG: answers with the correct citation | > 90% | 92.0%; correct "I don't know" 96% | Met |
| Diversity: top-5 spread against random valid layouts | > random | 0.439 against 0.435 (p = 0.44) | Not met |
| Ranking: NDCG@5, learned against rule | learned ≥ rule | No learned ranker yet | Open |
| Usability: SUS, n ≥ 15 | ≥ 70 | Protocol ready, not run | Open |

## Quality

- **Tests** run alongside every change: unit, database, broker and end-to-end suites, the Python ai-svc suite, and checks on the deploy config. CI runs all of them on every push.
- **Security.** Review in [`docs/security/SECURITY-REVIEW.md`](docs/security/SECURITY-REVIEW.md) (ADR-036). CI runs live probes for IDOR across every API operation, and for every role against every cell of the permission matrix.
- **Accessibility.** WCAG 2.1 AA audit with axe-core, a keyboard walk and a 320 px reflow check on every page state (ADR-037). Report: [`docs/accessibility/ACCESSIBILITY-AUDIT.md`](docs/accessibility/ACCESSIBILITY-AUDIT.md).
- **Load.** k6 scripts in [`tests/load`](tests/load/README.md): 1,000 users for 15 minutes, 200 generation runs at once, and 20 editors on one design (ADR-035).
- **Observability.** Add `--profile observability` to the demo `up` for Prometheus (:19090), Alertmanager (:19093) and Grafana (:13000). `node tools/trace.mjs <correlationId>` prints one request's log lines from every service, in order (ADR-034).

## Deployment

One VM behind HTTPS (Caddy), with generated secrets, backups, restore, a deploy script and a smoke test. Steps: [`docs/deploy/DEPLOYMENT.md`](docs/deploy/DEPLOYMENT.md). Files: [`infra/deploy/`](infra/deploy/) (ADR-039).

## Adding a service

    npm run create-service -- my-svc --port 4014
    npm install && npm test -w @housevision/my-svc

## Documentation

| Document | What |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Project brief and non-negotiable principles |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Increments and backlog (all done) |
| [`docs/requirements/INDEX.md`](docs/requirements/INDEX.md) | 445 functional and 94 non-functional requirements, 50 use cases |
| [`docs/hld/`](docs/hld/) | High-level design |
| [`docs/adr/`](docs/adr/) | Architecture decision records |
| [`docs/reports/FINAL-REPORT.md`](docs/reports/FINAL-REPORT.md) | Final report |
| [`docs/reports/CAPSTONE-1-TEST-REPORT.md`](docs/reports/CAPSTONE-1-TEST-REPORT.md) | Capstone-I test report |
| [`docs/evaluation/USABILITY-STUDY.md`](docs/evaluation/USABILITY-STUDY.md) | Usability study protocol |
| [`docs/viva/VIVA-PREP.md`](docs/viva/VIVA-PREP.md) | Viva preparation |
| [`docs/GIT_WORKFLOW.md`](docs/GIT_WORKFLOW.md) | Branches, commits, tags |

## Limits

- The building rules and prices are **illustrative placeholders** for development, for example setbacks of 5/3/3/3 ft. They are not any authority's bylaws or market rates.
- Structural, soil and foundation output is **advisory**. Get professional advice before building.
- Payments run in sandbox mode only.
- Open team decision: the floor cap (1–4 floors or G + 2).
