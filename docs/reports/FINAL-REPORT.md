# HouseVision: AI-based parametric house design and interactive 3D visualization
**Capstone Project II — final report.** B.Tech Computer Science and Engineering, Lovely Professional University.

> Front matter for the team to complete before submission: the title page (team members' names, registration numbers, section, supervisor), the certificate, the declaration and the acknowledgement, in the same format as the Capstone-I report (`docs/deliverables/HouseVision_Capstone_Project_I_Report.docx`).

## Abstract
A family planning a house in India usually meets an architect with a list of rooms, a plot size and a budget. Only after several weeks of drawings does it learn whether the list fits the plot, the building rules and the money.

HouseVision shortens that loop. The user states requirements in a form or in plain words. The system then:
- generates several valid floor plans within seconds;
- lets the user and their architect edit them together in 2D and 3D;
- estimates the cost as a range, with a price date;
- exports drawings, models and reports.

The central design decision is **constraint-first**. A deterministic design engine alone decides whether a layout is valid: setbacks, floor area ratio, room sizes, overlaps and circulation. It generates options with a seeded multi-objective genetic algorithm (NSGA-II). Artificial intelligence is used only where it is safe: parsing requirements, explaining, answering questions with citations, and suggesting edits. Every AI suggestion passes through the same validated command path as a human edit.

The system has 15 services behind an API gateway, following database-per-service, the outbox pattern and idempotent event consumers. The web client is in React with Three.js.

In evaluation:
- 1,017 of 1,017 generated designs were valid;
- options arrived within 2.4 s at p95 on a quiet system;
- concurrent editors converged in 10 of 10 rounds;
- 92% of questions were answered with the correct citation.

The options were no more varied than random valid layouts, and the usability study (SUS) is still to be run with participants. More than 700 automated tests, live security and accessibility probes, and the evaluation all run in continuous integration. The system deploys to a single VM behind HTTPS with one command.

## 1 Introduction
### 1.1 Objective
HouseVision aims to let a non-expert go from requirements to a set of valid, editable, costed house designs in under ten minutes (NFR-USE-04), and to hand those designs to an architect with a full history.

### 1.2 Problem statement
- Early house design is slow and opaque. Whether a list of rooms fits a plot under the local setback and floor-area rules only becomes clear after drafting.
- Cost surprises come late.
- Family members and architects exchange drawings by message, with no shared version history.
- Generic AI image and plan generators produce attractive layouts that can silently violate the rules. Their output cannot be trusted as a plan.

### 1.3 Proposed solution
HouseVision treats a design as **one structured layout document** (rooms, walls, openings, items, floors), changed only through **validated, reversible commands**. Undo, versions, live collaboration and the AI assistant all use that one edit path:
- **Generate:** a seeded NSGA-II search produces options that are valid by construction and checked again before they are shown.
- **Edit:** a 2D plan editor and a 3D viewer show the same document.
- **Check:** the engine reports every rule a change breaks. Approval of a version is refused while any hard rule fails, and approved versions cannot be changed.
- **Estimate:** quantities are taken from the layout and priced by region, as low, likely and high, with the price date.
- **Collaborate:** owners, architects and viewers share projects, comment, review a fixed version, and edit together live.

### 1.4 Role of AI, and its limits
| AI does | AI never does |
|---|---|
| Parse a plain-language brief into the requirements form (the user confirms it) | Decide whether a design is valid |
| Explain why an option ranks where it does | Save an edit without the engine's check |
| Answer questions from a knowledge base, citing the section | Follow instructions found in retrieved or uploaded text |
| Suggest edits as commands, which the user applies | Act beyond the user's own permission and the token's scope |

Structural, soil and foundation output is labelled **advisory**. The building-rule values in this version are **illustrative placeholders** (for example, setbacks of 5/3/3/3 ft), to be replaced with the applicable local bye-laws.

### 1.5 Scope
The requirements cover 445 functional requirements in 14 modules, 94 non-functional requirements and 50 use cases (`docs/requirements/`). This version covers these modules:
- identity, projects, requirements and site;
- generation and the editor;
- collaboration, estimation and AI;
- billing (sandbox provider), notifications, export and administration.

Out of scope for this version:
- uploads (soil reports, knowledge-base documents);
- a real payment provider;
- learned ranking;
- native mobile apps.

## 2 System description
### 2.1 Users and roles
- **Platform roles:** user, support, admin and super-admin. Admin roles must use two-factor sign-in.
- **Project roles:** Owner, Architect, Editor, Commenter and Viewer.
- **Guests:** they can open a share link.

Permissions follow `docs/requirements/ROLES.md` and deny by default. Matrix 1 and 2 there are checked live, cell by cell, by the role-matrix probe (Section 5).

### 2.2 Assumptions and dependencies
- Plots are rectangular, with one to four floors. Whether the cap is 1–4 or G+2 is still open (TBD-4).
- Rule sets are per region, versioned and replaceable.
- Prices are regional and carry a date.
- An SMTP relay, a payment provider account and an Anthropic API key are optional external dependencies. Each has an offline or sandbox stand-in, so the system runs fully without them.

### 2.3 Non-functional priorities
The priorities are correctness (no invalid design is ever shown), security (OWASP Top 10, project-scoped authorization), performance (reads p95 ≤ 300 ms, options p95 ≤ 30 s), accessibility (WCAG 2.1 AA), and reproducibility (the same seed gives the same designs).

## 3 Design
### 3.1 Architecture
HouseVision is an **event-driven microservice system in one monorepo** (ADR-001). The diagram is `docs/diagrams/arch_report.png`, and the details are in `docs/hld/`.

| Service | Owns | Store |
|---|---|---|
| identity-svc | Accounts, sessions, two-factor, security events | PostgreSQL |
| project-svc | Projects, membership, invitations, share links | PostgreSQL |
| site-svc | Requirement versions, site, rule sets, foundation advice | PostgreSQL |
| design-svc | Designs, layout documents, versions, generation jobs | PostgreSQL and MongoDB |
| generation-worker | Runs the generator off the request path | (stateless) |
| estimation-svc | Cost models, estimates, comparisons | PostgreSQL |
| collab-svc | Comments and version-bound reviews | PostgreSQL |
| realtime-gateway | Presence and live changes over WebSocket | Redis pub/sub |
| notification-svc | Notification catalogue, e-mail and digests | MongoDB |
| billing-svc | Plans, checkout, signed webhooks, ledger, entitlements | PostgreSQL |
| ai-svc (Python) | Requirement parser, retrieval with citations, assistant | PostgreSQL with pgvector |
| export-worker | Drawings (SVG, PDF), models (glTF), reports, share snapshots | PostgreSQL and a volume |
| admin-bff | Admin console and audit log | PostgreSQL |
| api-gateway | Routing, authentication, rate limits, security headers | Redis |
| web | React single-page application, served by nginx | — |

**Rules that hold across all services:**
- Each service has its own database, and no service reads another's (ADR-004).
- Services refer to each other's data by ID. Read models are copies fed by events.
- Every event is written to an outbox in the same transaction as the change, and every consumer is idempotent (ADR-006). So a crash never loses or duplicates an effect, and a failing side effect such as an e-mail never fails the user's action.
- Contracts (OpenAPI and event JSON Schemas) are written first, in `packages/contracts` (ADR-005).
- Money is integer paise, time is UTC, and IDs are UUIDs.

### 3.2 The design engine
`packages/design-engine` is a pure TypeScript library, shared by the services and the browser (ADR-002).
- **Layout document and commands (ADR-012).** 19 command types cover rooms, walls, openings, items, notes and floors. Each command validates its input, applies the change, and returns its inverse, which makes undo exact. Metrics (areas, floor area ratio, circulation, daylight) are recomputed after every command.
- **Rules.** 24 hard rules block approval. They include setbacks, floor area ratio, minimum room sizes, overlaps, the entrance facing the road, stairs stacked and aligned across floors, every room reachable, windows on outside walls, and upper walls supported from below. Soft goals are scored, weighted by the user's priorities: space, cost, light and, optionally, Vastu.
- **Generator (ADR-013).** A seeded NSGA-II search, in three islands, over a real-valued genome: 6 global genes plus 5 per room (floor, band, order, size, window), with SBX crossover and polynomial mutation. Each genome decodes to a complete layout, with its doors, windows and stair, and is scored on several objectives. The diagram is `docs/diagrams/pipeline_paper.png`.
  - Invalid layouts are discarded.
  - Options are picked from the Pareto front with a minimum distance between them (diversity).
  - The same seed and generator version always give the same designs (FR-GEN-31).
  - Budget is scored from the estimate's cost model (ADR-026).

### 3.3 Collaboration
Live editing uses **server-ordered commands** (ADR-028):
1. Every client sends a command with the revision it saw.
2. design-svc applies commands one at a time. It rebases a command onto newer revisions when they touch different elements, and refuses it with 409 when they touch the same one.
3. realtime-gateway pushes each accepted change to the other editors.

A CRDT (Yjs) was planned at first and then rejected. With a CRDT, each browser merges edits on its own, so an edit the engine refuses would already be showing on other screens and would have to be taken back. Server ordering keeps one validated edit path. Membership is copied to viewing services, but every change asks project-svc, so removing a member takes effect at once for changes (ADR-030).

### 3.4 Data design
The E-R diagram is `docs/diagrams/er.png` and the data flow diagrams are `dfd0`–`dfd2`. Each service's schema lives in its `migrations/` folder, applied in order at start-up.

### 3.5 Security design
- **Passwords and tokens:**
  - passwords hashed with scrypt;
  - short-lived EdDSA access tokens;
  - rotating, single-use refresh tokens stored as hashes;
  - two-factor codes with a sealed secret (ADR-008, ADR-024).
- **Authorization:** project-scoped and deny-by-default.
- **Tokens and links:** share and invitation tokens are hashed; export and unsubscribe links are HMAC-signed.
- **Rate limits:** sign-in 5/min per account, auth 20/min per IP, API 100/min per user.
- **Audit:** security events and the admin audit log are append-only (ADR-036).
- **AI permission** = user permission ∩ token scope ∩ the tools offered, and retrieved text is treated as data (ADR-032).

## 4 Implementation
### 4.1 Technology
- **Languages:** TypeScript throughout, except ai-svc in Python (FastAPI).
- **Services:** Node.js with Fastify.
- **Web:** React, Vite, Three.js through React Three Fiber, TanStack Query and Zustand, organized by Feature-Sliced Design.
- **Storage and messaging:** PostgreSQL 16 with pgvector, MongoDB 7, Redis 7 and RabbitMQ 3.
- **Tooling:** npm workspaces, Vitest, pytest, ESLint, Docker Compose, GitHub Actions, k6, Playwright-core with axe-core.

The repository has about 24,000 lines of application code and 13,000 lines of tests.

### 4.2 Increments
Work followed the roadmap (`docs/ROADMAP.md`) in increments. Each increment ended with its services running, tested and documented. Every decision is recorded as an architecture decision record, 39 of them (`docs/adr/`).

| Increment | Delivered |
|---|---|
| 0 Foundation | Monorepo, contracts, shared runtime (outbox, idempotent consumers, errors, logging), service template, CI |
| 1 Core (Capstone-I) | identity, projects, site and requirements, design engine with commands and generator, design-svc, generation worker, web shell, 3D viewer, end-to-end test |
| 2 Editor and estimation | 2D plan editor, items, notes and versions, cost estimation with comparisons, admin console, two-factor sign-in |
| 3 Collaboration | Comments and reviews, live co-editing, presence, notifications by e-mail and digest |
| 4 Billing, AI, export | Plans and checkout (sandbox), AI parser, retrieval and assistant, exports and share links |
| Hardening | Observability, load tests, security review, accessibility audit, evaluation, deployment |

### 4.3 Notable implementation choices
- **The generator runs in worker threads** inside generation-worker, fed by RabbitMQ. Progress and cancellation are reported through events (ADR-015).
- **The 3D model is derived from the layout document**, never edited directly. Sections are clipping planes (ADR-017).
- **The AI has two providers:** an offline rule-based one, used by default and in tests, and Claude. Both pass the same output checks (ADR-032).
- **Exports take a snapshot at request time.** The server has its own writers for SVG and PDF drawings, glTF models and PDF reports. The browser adds DXF, spreadsheet, JSON and PNG (ADR-033).
- **Observability** uses Prometheus metrics on an internal port, correlation IDs as trace IDs, fingerprinted errors, and alert rules with unit tests (ADR-034).

## 5 Testing
### 5.1 Automated tests
`tools/test-all.sh` runs every suite against real PostgreSQL, MongoDB, Redis and RabbitMQ in containers. It also runs lint, the type check and the build. CI runs it on every push. All 709 tests pass.

| Suite | Tests | Suite | Tests |
|---|---|---|---|
| web | 147 | project-svc | 22 |
| design-engine | 97 | api-gateway | 22 |
| shared runtime | 57 | billing-svc | 20 |
| contracts | 42 | notification-svc | 19 |
| identity-svc | 41 | collab-svc | 16 |
| ai-svc (pytest) | 40 | generation-worker | 14 |
| site-svc | 38 | estimation-svc | 12 |
| design-svc | 31 | realtime-gateway | 11 |
| export-worker | 30 | admin-bff | 6 |
| estimation library | 23 | evaluation, accessibility, load, security, integration tooling | 21 |

Statement coverage of the design engine was 97.9% at Capstone-I, against a target of 80%. The end-to-end integration test (ADR-018) starts the real processes behind the gateway and runs from sign-up to a selected design.

### 5.2 Non-functional testing
| Test | Method | Result |
|---|---|---|
| Load (ADR-035) | k6: 1,000 users for 15 min, a burst of 200 generation runs, 20 editors on one design | Writes, failures and the collaboration targets were met. On the laptop, read p95 was 383–435 ms against 300 ms, and generation p95 under the burst was 129 s against 60 s, both for lack of CPU. Rerun on deployment hardware |
| Security (ADR-036) | Live IDOR probe over every contract operation; role-matrix probe over 177 cells; code review against the OWASP Top 10 | 0 findings in both probes. Four fixes. No high or critical issue |
| Accessibility (ADR-037) | axe-core WCAG 2.1 AA, Tab walk and 320 px reflow on 20 page states in Chrome | 0 violations after fixes. A screen-reader pass is still open |
| Deployment (ADR-039) | The production stack on a laptop behind Caddy with TLS: smoke check, IDOR and role probes, latency and convergence over HTTPS | See Section 7 |

The security, accessibility, latency and convergence checks run in CI against the full Docker stack.

## 6 Results: the evaluation plan
The evaluation follows Table II of the project's research paper. The method is in ADR-038, and the full report is `docs/reports/EVALUATION.md`.

| Measure | Target | Result | Status |
|---|---|---|---|
| Validity | 100% | 1,017 of 1,017 designs (210 runs), confirmed by an independent check | Met |
| Diversity (mean pairwise distance in the top 5) | > random baseline | 0.439 against 0.435 (p = 0.44). Quality is 7% higher than random; the diversity step adds 11% distance | Not met |
| Ranking, NDCG@5 | learned ≥ rule | Needs the study's ratings. No learned ranker yet | Open |
| Latency, p95 time to first options | < 30 s | 2.39 s, quiet system | Met |
| Collaboration convergence | 100% | 10 of 10 rounds, 4 editors, 0 of 364 acknowledged notes lost | Met |
| RAG answers with the correct citation | > 90% | 92.0%, and 96% correct declines (100 questions) | Met |
| Usability (SUS) | ≥ 70 with n ≥ 15 | Protocol and scoring ready (`docs/evaluation/USABILITY-STUDY.md`) | To run |

**Interpretation:**
- **Validity is the core claim, and it holds.** The constraint-first design made it checkable twice over.
- **Diversity:** the target as worded compares against random *valid* layouts, which are naturally spread out. HouseVision's options are as spread out and clearly better. A max-min selection is the planned fix, in a new generator version.
- **RAG:** the 92% is probably optimistic, because the team wrote both the corpus and the questions.
- **Latency:** the < 30 s figure holds without load. Under a 200-run burst it does not (Section 5.2).

## 7 Deployment
The system deploys to one Ubuntu VM with Docker Compose (ADR-039, runbook `docs/deploy/DEPLOYMENT.md`).
- **Caddy** is the only public entry point. It obtains a Let's Encrypt certificate, redirects HTTP to HTTPS and sends HSTS.
- **Production mode:** every service runs with `NODE_ENV=production` and refuses development secrets.
- **Secrets:** all are generated fresh into an owner-only file.
- **Internal services:** every store and broker requires a password, and nothing else is published.
- **Backups:** nightly and encrypted, with a tested restore.
- **Deploys:** `deploy.sh <tag>` backs up, builds, starts and runs a smoke check. Rolling back is deploying the previous tag.

**Laptop trial.** The stack ran on a laptop with a local certificate authority (`HV_DOMAIN=localhost`):
- the smoke check passed;
- the IDOR and role-matrix probes (177 cells) found nothing over HTTPS;
- latency p95 was 3.8 s through TLS;
- live collaboration converged over secure WebSockets.

**A bug found by the trial.** design-svc had been left without the Redis password. Its live updates were silently dropped, while edits still saved, as designed. The trial found it, and a test now renders the production configuration and fails on any unauthenticated store URL, development secret or public port.

## 8 Conclusion and future work
HouseVision shows that AI can help with house design without being trusted with correctness:
- a deterministic engine decides validity;
- one command path carries every change, from a person or from the AI;
- the AI parses, explains, cites and suggests.

The result produced only valid designs, fast enough for interactive use, with live collaboration that converges. It has been tested, probed for security and accessibility, evaluated against its research targets, and made deployable.

**Limitations:**
- The rule values are placeholders.
- The usability study and ranking evaluation need participants.
- The options are not more varied than random valid layouts.
- On one laptop, the load targets for reads and for generation bursts are missed.
- Billing uses a sandbox.
- Uploads, learned ranking and the screen-reader pass are not built.

**Future work:**
1. Load the real bye-laws for the first region, with an architect's review.
2. Run the usability study (SUS, n ≥ 15) and collect option ratings.
3. Use max-min selection for diversity, in a new generator version.
4. Train a learned ranker on recorded choices, adopted only if it beats the rule ranking by 5% NDCG@5.
5. Move to Kubernetes with autoscaling of the generation worker on queue depth.
6. Integrate a real payment provider.
7. Add soil-report and document uploads with malware scanning.
8. Do a screen-reader pass and an ASVS L2 review.

## References
1. K. Deb, A. Pratap, S. Agarwal and T. Meyarivan, "A fast and elitist multiobjective genetic algorithm: NSGA-II," *IEEE Transactions on Evolutionary Computation*, vol. 6, no. 2, pp. 182–197, 2002.
2. J. Brooke, "SUS: A 'quick and dirty' usability scale," in *Usability Evaluation in Industry*, Taylor & Francis, 1996.
3. A. Bangor, P. Kortum and J. Miller, "Determining what individual SUS scores mean: adding an adjective rating scale," *Journal of Usability Studies*, vol. 4, no. 3, pp. 114–123, 2009.
4. K. Järvelin and J. Kekäläinen, "Cumulated gain-based evaluation of IR techniques," *ACM Transactions on Information Systems*, vol. 20, no. 4, pp. 422–446, 2002.
5. W3C, *Web Content Accessibility Guidelines (WCAG) 2.1*, 2018.
6. OWASP Foundation, *OWASP Top 10: 2021*.
7. P. Lewis et al., "Retrieval-augmented generation for knowledge-intensive NLP tasks," *NeurIPS*, 2020.
8. The project's architecture decision records ADR-001 to ADR-039 and HLD 1–9, in the repository.

## Appendix A: running the system
```sh
npm ci
docker compose -p housevision-demo --env-file infra/demo.env -f infra/docker-compose.yml --profile services up -d --build --wait
# open http://localhost:18080 ; e-mails at http://localhost:18025
bash tools/test-all.sh                       # every test suite
npm run eval -w @housevision/design-engine   # the generator evaluation
```

## Appendix B: repository map
| Path | Contents |
|---|---|
| `apps/web` | React client |
| `services/*` | The 14 back-end services and workers |
| `packages/design-engine` | Layout document, commands, rules, generator |
| `packages/contracts`, `packages/shared`, `packages/estimation` | Contracts, shared runtime, estimation library |
| `tests/*` | Integration, load, security, accessibility and evaluation suites |
| `infra/` | Compose stacks, observability, production deployment |
| `docs/` | Requirements, HLD, ADRs, reports, runbooks |
