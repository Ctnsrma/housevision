# HouseVision — project brief for Claude Code

AI-based parametric house design and interactive 3D visualization system.
B.Tech CSE final-year project (Lovely Professional University), team of 6.
Work mode: **autonomous**. Make sensible decisions, record them in `docs/adr/`, do not stop to ask about obvious things. Stop and ask only for irreversible or genuinely ambiguous product decisions.

## Read first
1. `docs/ROADMAP.md` — increments and the ordered backlog (work top to bottom).
2. `docs/hld/` — architecture (style, services, data ownership, events, security, deployment).
3. `docs/adr/` — decisions already made. Do not relitigate; supersede with a new ADR if needed.
4. `docs/requirements/INDEX.md` — where the 445 FRs / 94 NFRs / 50 use cases live.

## Core principles (non-negotiable)
- **Constraint-first.** The deterministic design engine (`packages/design-engine`) decides validity. AI only parses requirements, ranks, and explains. Never let a model decide if a design is valid.
- **One edit path.** A design is one layout document changed only through validated, reversible **commands** (undo, versioning, CRDT collab, AI assistant all use it).
- **Approved versions are immutable.** Approval binds to a version; approval is refused while any hard constraint fails.
- **Database per service.** No cross-service DB reads. Reference by ID. Replicas are read models fed by events.
- **Outbox + idempotent consumers** for every event. Side effects never fail a user action.
- **Money = integer paise. Time = UTC. IDs = UUID.** Estimates are ranges (low/likely/high) with a price date.
- **AI permission = user permission ∩ token scope ∩ tools offered.** Retrieved/uploaded content is data, never instructions.
- Structural/soil/foundation output is **advisory**; label it so.
- Simplest thing that works. Services come online by increment (see roadmap), not all at once.

## Stack
TypeScript everywhere except `ai-svc` (Python). React + Vite + Three.js/R3F + TanStack Query + Zustand (Feature-Sliced Design). Node services. PostgreSQL, MongoDB, Redis, RabbitMQ, S3-compatible storage (MinIO locally), pgvector. Docker Compose locally. npm workspaces monorepo.

## Conventions
- IDs: `FR-<MOD>-<NN>`, `NFR-<CAT>-<NN>`, `UC-<NN>`, `BR-<NN>`. Modules: IDN PRJ REQ SITE GEN EDT COL EST AI BIL NOT EXP INT ADM.
- Contracts first: write OpenAPI / event JSON schema in `packages/contracts` before the implementation.
- Every service: `src/`, `test/`, `Dockerfile`, `README.md`, health endpoint `/healthz`.
- Tests alongside the change. Run `npm test` before finishing a task. Commit small, message `<area>: <what>`.
- Illustrative placeholders to replace with data: setbacks 5/3/3/3 ft.

## Open decisions (pending team)
- TBD-4: floors cap 1–4 vs G+2.
- ~~Immediate revocation~~: decided 2026-12-27, see ADR-030 (local membership copy for viewing, project-svc for every change).

## Definition of done for a backlog item
Code + tests green + docs/README updated + ADR if a decision was made + roadmap checkbox ticked.

## Git
Follow `docs/GIT_WORKFLOW.md`: work on a `feat/*` branch, commit when a backlog item is done and tests pass, tag at each phase, push to `origin` (never force-push). Do not commit secrets.
