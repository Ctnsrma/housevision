# site-svc
Requirements (FR-REQ) and site analysis (FR-SITE-01..16). Contract: `packages/contracts/openapi/site-svc.yaml`. Decisions: ADR-011.

| Area | Endpoints | Requirements |
|---|---|---|
| Requirement versions | `GET/POST /v1/projects/{id}/requirements`, `GET …/requirements/latest[?complete=true]`, `GET …/requirements/{versionId}` | FR-REQ-01..26, 28..32 |
| Autosave draft | `GET/PUT /v1/projects/{id}/requirements/draft` | FR-REQ-20, 27 |
| Site profile | `GET/PUT /v1/projects/{id}/site` | FR-SITE-01, 02, 04..09 |
| Foundation (advisory) | `GET /v1/projects/{id}/site/foundation-suggestion[?floors&constructionType]` | FR-SITE-10..16 |
| Rules | `GET /v1/projects/{id}/site/rules`, `GET /v1/rule-sets[?region]`, `GET /v1/rule-sets/{version}` | FR-REQ-26 |
| Rules admin | `POST /v1/rule-sets` (Content Admin, Super Admin): the next revision for a region; every room and construction type needed; impossible values refused with each problem listed | FR-ADM-04, 09, 10, 12; ADR-023 |

Rules worth knowing:
- **Feasibility is decided by the design-engine** (`checkRequirement`), not here. Hard issues block `complete`; the budget check only warns.
- Versions are immutable. Saving needs an `Idempotency-Key` and emits `requirement.version_saved`.
- **Membership:** viewing reads this service's own copy of the membership, kept from project-svc events (`replica_members`, `replica_projects`); every change asks project-svc. A member the copy has not heard of yet is asked about; if project-svc is down then, the answer is 503 (ADR-030).
- **Everything under `/site` is advisory**, and every result carries the disclaimer. Unknown soil values are conservative regional defaults, marked `assumed`.
- Seeded rule sets `IN@1` and `IN-PB@1` are **placeholders** (setbacks 5/3/3/3 ft). Replace them with sourced data as a new revision (`POST /v1/rule-sets` or the admin console); a published version is never edited. Restoring an old one publishes its values again.

Events out (outbox): `requirement.version_saved` `{projectId, reqVersionId, version, complete, supersedes}`; `admin.action` for each rules revision, with the previous one as before. Events in: none.

Not yet:
- North suggested from the map location (FR-SITE-03).
- Soil values extracted from reports (FR-SITE-08, via ai-svc).
- Vastu, sunlight and daylight (FR-SITE-17..26, need layouts).
- Purge on `project.deleted`.

| Env | Default | |
|---|---|---|
| `DATABASE_URL` | — | required |
| `AMQP_URL` | — | publish events (without it they stay in the outbox) |
| `JWKS_URL` | http://localhost:4001/.well-known/jwks.json | identity-svc keys |
| `PROJECT_URL` / `PROJECT_TIMEOUT_MS` | http://localhost:4002 / 2000 | membership checks |

    TEST_DATABASE_URL=postgres://... npm test -w @housevision/site-svc
