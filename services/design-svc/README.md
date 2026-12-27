# design-svc
Designs: generation runs, candidate designs, the working layout, versions and the selected design (FR-GEN, FR-EDT). Contract: `packages/contracts/openapi/design-svc.yaml`. Decisions: ADR-013 (generator), ADR-014 (this service), ADR-021 (editor), ADR-025 (items, notes, restore), ADR-026 (budget by cost), ADR-027 (reviews), ADR-028 (live editing).

| Area | Endpoints | Requirements |
|---|---|---|
| Generation | `POST/GET /v1/projects/{id}/design-requests`, `GET /v1/design-requests/{id}`, `POST …/{id}/cancel` | FR-GEN-01..06, 20..24, 29..34 |
| Designs | `GET /v1/projects/{id}/designs`, `PUT /v1/projects/{id}/selected-design`, `GET /v1/designs/{id}` | FR-GEN-25, 27, 28, FR-REQ-29 |
| Editing | `POST /v1/designs/{id}/commands` `{ baseRevision, command }` | FR-EDT-13..19 |
| Versions | `GET/POST /v1/designs/{id}/versions`, `GET …/versions/{versionId}` | FR-EDT, approval input |

Rules worth knowing:
- **Generation is asynchronous.**
  - The service reads the complete requirement version, the site profile and the rule set from site-svc, using the caller's token. It then publishes `generation.requested` carrying the whole engine input.
  - It also asks estimation-svc for the cost model (FR-EST-28) and adds it to the job as `cost`, with `priceSnapshotId` derived from the catalog version. If estimation-svc does not answer, the run still starts, budget is scored by wall length, and the request's assumptions say so.
  - generation-worker runs the engine and answers with `generation.completed` or `generation.failed`.
  - The same requirement version and seed give the same designs.
- **Every candidate is re-checked** with the design-engine before it is stored. An invalid one is dropped and logged, never shown.
- **Run limits:**
  - one queued run per project;
  - at most the Owner's `generationsPerDay` runs a UTC day across all their projects (FR-GEN-06, ADR-031; from `subscription.changed` / `plan.updated`). `GENERATION_DAILY_LIMIT` applies until billing-svc has spoken;
  - a run with no answer after `GENERATION_TIMEOUT_S` is marked failed.
- **One edit path:**
  - A command is checked against `command.v1.json`, then against the caller's layers (ROLES.md Matrix 2: rooms, stairs and openings belong to the Owner and Architect; materials also to the Designer; furniture to the Owner and Designer; electrical and plumbing to the Owner and Technician; notes to everyone but Viewers).
  - The layers are checked again on what the command changed once applied (`diffLayouts`), so an edit naming only an item id, a floor removal that takes someone else's items, and a restore are all judged by their effect.
  - It is then applied and validated by the engine, and written with a compare-and-set on the revision.
  - **Stale commands are rebased (FR-COL-17, ADR-028):** a command made on an older revision is applied to the head when it touches other elements than the commands saved since (rebuilt from the logged inverses); the answer says `rebased: true`. The same element changed by both, or a revision older than the log, is 409.
  - Each saved command is published on Redis (`rt:design:<id>`, with the caller's `clientId`) for realtime-gateway. It is fire-and-forget and never fails the edit; without `REDIS_URL` nothing is published.
  - The answer carries the exact inverse, the validation result and the new scores.
  - `GET /v1/designs/{id}` returns `context`, the inputs the design is judged by, so the editor can run the same checks before saving.
  - Drafts may be invalid.
- **Versions are immutable snapshots.** A version's `valid` flag is what approval checks. `approvedAt` is set once from `design.version_approved`.
- **Edits during review (FR-COL-31, ADR-027):**
  - while a review is open, the first command saves the new head as a version, "Edited during review";
  - the command's answer carries `versionSaved`;
  - collab-svc then withdraws the review.
  - Open reviews are known from collab-svc's events (`review_watch`).
- **Storage (ADR-004):**
  - MongoDB holds layout documents: `design_heads` (the working layout, its revision and the last 200 commands) and `layout_versions`.
  - PostgreSQL holds the index, the outbox and the dedupe table, and is the truth. A snapshot is written to MongoDB before its row. Ids of generated designs derive from the run, so a redelivered result rewrites the same documents.
- **Membership:** viewing reads this service's own copy of the membership, kept from project-svc events (`replica_members`, `replica_projects`); every change asks project-svc. A member the copy has not heard of yet is asked about; if project-svc is down then, the answer is 503 (ADR-030). A project the caller cannot see is 404.

Events:
- Out (outbox): `generation.requested`, `generation.cancelled`, `design.options_ready` (with `requestedBy`), `design.generation_failed` (worker failure, every candidate rejected, or timeout; for notification-svc, ADR-029), `design.version_saved`.
- In (queue `design-svc.events`, idempotent): `generation.completed`, `generation.failed`, `requirement.version_saved`, `review.requested`, `review.closed`, `design.version_approved`.
- Also in: `generation.progress`. It skips the dedupe table and only moves progress forward on a queued run, so the request shows `progress` (FR-GEN-03).

Not yet:
- Restoring an earlier version.
- Locking rooms and regenerating (FR-GEN-30).
- Layers for furniture and services.
- A `design.selected` event for the project status.
- Purging on `project.deleted`.
- The orphan-snapshot cleanup job.

| Env | Default | |
|---|---|---|
| `DATABASE_URL` | — | required |
| `MONGO_URL` / `MONGO_DB` | — / housevision_design | required |
| `AMQP_URL` | — | publish events and receive results |
| `JWKS_URL` | http://localhost:4001/.well-known/jwks.json | identity-svc keys |
| `PROJECT_URL` / `SITE_URL` / `UPSTREAM_TIMEOUT_MS` | http://localhost:4002 / http://localhost:4003 / 2000 | membership; requirements, site and rules |
| `ESTIMATION_URL` | http://localhost:4006 | cost model for generation; optional at run time |
| `GENERATION_DAILY_LIMIT` / `GENERATION_TIMEOUT_S` | 20 / 900 | the first is the fallback before billing-svc's plans arrive |

    docker run -d --name hv-test-mongo -p 57017:27017 mongo:7
    TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/hv_test TEST_MONGO_URL=mongodb://localhost:57017 npm test -w @housevision/design-svc
