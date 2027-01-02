# Roadmap and backlog (work top to bottom; tick when done)
Increment 1 = Capstone-I (Aug–Dec 2026). Increments 2–4 = Capstone-II (Jan–May 2027).

## Increment 0 — Foundation
- [x] Repo, workspaces, docker-compose, CI skeleton
- [x] design-engine: types + hard-constraint validators (setback, FAR, envelope, reachability) + tests
- [x] packages/contracts: event envelope + JSON schemas for events in HLD 4; OpenAPI stubs
- [x] packages/shared: logger (JSON + correlationId), config loader (zod), problem+json errors, outbox helper, idempotent consumer helper
- [x] Service template (Fastify + TS + /healthz + Dockerfile) and generator script

## Increment 1 — Core (Capstone-I)
- [x] identity-svc: register, verify email, login, refresh, logout, reset, roles (FR-IDN)
- [x] api-gateway: routing, JWT verify, rate limit, correlation id
- [x] project-svc: projects, members, invitations, share links, outbox events (FR-PRJ)
- [x] site-svc: requirement versions, site profile, rule sets, soil/SBC → foundation suggestion (FR-REQ, FR-SITE)
- [x] design-engine: command model (add/move/resize room, walls, openings), undo/redo, metrics (daylight, circulation, adjacency, compactness)
- [x] design-engine: seeded NSGA-II generator + diversity filter + tests for determinism and 100% validity
- [x] design-svc: store layout (Mongo) + index (PG), versions, generate endpoint, job publish/consume
- [x] generation-worker: consume jobs, run engine, publish results
- [x] web: app shell, auth pages, project list, requirement form, options gallery
- [x] web: 3D viewer (R3F) rendering a layout doc; orbit, sections
- [x] Integration test: register → project → requirements → generate → view
- [x] Capstone-I demo script + test report (`docs/reports/`)

## Increment 2 — Editor and estimation
- [x] web editor: select/move/resize, snapping, dimensions, layers, undo/redo, material customization (FR-EDT; ADR-021)
- [x] web editor, second part: version history with restore and compare, measure tool, annotations, typed command line, furniture and component library, electrical and plumbing layers, box select, ortho mode; in 3D: walk-through, orthographic view, section along any line (FR-EDT; ADR-025)
- [x] estimation-svc: quantities, price catalog admin, cost range, material suggestions (FR-EST; ADR-022)
- [x] estimation, second part: cost-based budget score in generation (FR-EST-28), compare two estimates (FR-EST-26; ADR-026)
- [x] admin-bff + admin console: rules, prices, users, permanent audit log (FR-ADM; ADR-023)
- [x] identity: two-factor sign-in, required for admin accounts (FR-ADM-02, FR-IDN-21; ADR-024)

## Increment 3 — Collaboration, real time, notifications
- [x] collab-svc: comments, mentions, reviews, version-bound approval (FR-COL-21..32; ADR-027)
- [x] realtime-gateway: presence, selections, live changes; server-ordered commands with rebase instead of a CRDT; layer rights stay in design-svc; item locks (FR-COL-20) not done (FR-COL-13..19; ADR-028)
- [x] notification-svc: in-app, email, push, preferences, digests (ADR-029; push, quiet hours, admin-edited templates, Hindi and bounce handling not built yet)
- [x] membership read models + ADR-003 revocation behaviour (ADR-030: the copy for viewing, project-svc for every change)

## Increment 4 — Billing, AI, export, hardening
- [x] billing-svc: plans, checkout, signed webhooks, ledger, entitlements (ADR-031; sandbox provider until there is an account; prices are TBD-2 placeholders)
- [x] ai-svc: NL requirement parser (schema output), RAG over pgvector with citations, design assistant via commands, guardrails, MCP adapter (ADR-032; offline rules by default, Claude when configured; extraction, project-history answers, learned ranking and agent runs not built yet)
- [x] export-worker: drawing (SVG/PDF), model (glTF), report (PDF), share links (ADR-033; also DXF, spreadsheet, JSON, PNG in the browser, guest view)
- Hardening:
  - [x] Observability: metrics, alerts, dashboard, correlation-id tracing, error fingerprints, AI call records (ADR-034; OpenTelemetry and browser error collection not built yet)
  - [x] Load tests: k6 launch (1,000 users), generation burst (200 runs) and 20-editor scenarios against the Compose stack (ADR-035). On the laptop, read p95 (383–435 ms) and generation p95 (129 s) miss their targets for lack of CPU; rerun on deployment hardware
  - [x] Security review (OWASP/IDOR): live IDOR probe over every contract operation and role-matrix probe (177 cells) in CI; append-only security events, dev secrets refused in production, single API header set (ADR-036, docs/security/SECURITY-REVIEW.md). TLS, HSTS, encryption at rest, secret store and SHA-pinned actions are open until deployment
  - [x] Accessibility audit: axe-core WCAG 2.1 AA, keyboard and 320 px reflow checks on every page in Chrome, in CI; label, reflow and sign-out fixes; token refresh limited apart from sign-in (ADR-037, docs/accessibility/ACCESSIBILITY-AUDIT.md). Screen-reader pass and page titles open
- [x] Evaluation plan runs: validity 1,017/1,017, latency p95 2.4 s, convergence 10/10, RAG 92% cited and 96% declines met; diversity equal to random (not met); RAG and regression checks in CI (ADR-038, docs/reports/EVALUATION.md). SUS and NDCG@5 await the usability study (docs/evaluation/USABILITY-STUDY.md)
- [x] Deploy + final report + viva prep: one-VM production stack behind Caddy (TLS, HSTS), generated secrets, authenticated stores, encrypted backups with a tested restore, scripted deploy and smoke check; tried end to end on a laptop (ADR-039, docs/deploy/DEPLOYMENT.md). Final report docs/reports/FINAL-REPORT.md, viva pack docs/viva/VIVA-PREP.md. Open: the team's VM and domain, the usability study
