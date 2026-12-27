# project-svc
Projects, membership, invitations and share links (FR-PRJ, FR-COL-01..11, FR-EXP-01..10). Contract: `packages/contracts/openapi/project-svc.yaml`. Decisions: ADR-010.

| Area | Endpoints | Requirements |
|---|---|---|
| Projects | `GET/POST /v1/projects`, `GET/PATCH/DELETE /v1/projects/{id}`, `POST …/archive`, `…/restore`, `…/reopen` | FR-PRJ-01..19, 24 |
| Membership check | `GET /v1/projects/{id}/membership` (caller's role + state, the Owner and `limited`, for other services) | ADR-003, ADR-031 |
| Activity | `GET /v1/projects/{id}/activity` | FR-PRJ-23 |
| Members | `GET /v1/projects/{id}/members`, `PATCH/DELETE …/members/{userId}` | FR-COL-07..10 |
| Invitations | `GET/POST /v1/projects/{id}/invitations`, `DELETE …/{invitationId}`, `GET /v1/invitations/{token}` (public), `POST …/accept`, `POST …/decline` (public) | FR-COL-01..06, 11 |
| Ownership | `POST/DELETE /v1/projects/{id}/ownership-transfer`, `POST …/accept` | FR-PRJ-21, 22 |
| Share links | `GET/POST /v1/projects/{id}/share-links`, `DELETE /v1/share-links/{id}`, `GET /v1/shared/{token}` (public) | FR-EXP-01..10 |

Rules worth knowing:
- A project you cannot see is a **404**, not 403. Inside a project, actions your role lacks are 403 (`docs/requirements/ROLES.md`).
- Archived and trashed projects are read-only (Matrix 3). Approved projects refuse edits until the Owner reopens them.
- The database guarantees exactly one Owner (`members_one_owner_idx`).
- Share and invitation tokens are stored only as SHA-256 hashes. A share-link token is returned once, at creation.

Events out (outbox): `project.created`, `project.archived`, `project.deleted`, `project.restored`, `member.added|removed|role_changed`, `share_link.revoked`.
Events in: `user.registered`, `user.updated` → `user_directory` read model (names, emails, account types).

Plan limits (FR-BIL-03, 18, ADR-031): queue `project-svc.plans` takes `subscription.changed` and `plan.updated` into `entitlements` and `plan_limits`. Limits are the project **Owner's**. After a downgrade above them nothing is deleted:
- the Owner's most recently updated active projects stay writable, the rest are `limited` (read-only; archive and trash stay allowed, and archiving lifts the next one);
- the earliest collaborators keep access, the rest are paused (`members.paused_at`: no access, shown as `paused` in the member list), announced as `member.removed` with `reason: paused`, and come back as `member.added` with `reason: resumed`;
- an invitation accepted while the project is full is refused (409 `plan-limit`).

Project status from reviews (FR-PRJ-12, ADR-027): queue `project-svc.status` takes `review.requested` → In Review, `review.closed` → Design Selected and `design.version_approved` → Approved. Only the latest review counts (`projects.review_id`), and an Approved project changes only by reopening.

Not yet: preview images (FR-PRJ-07), duplicate project (FR-PRJ-15, needs site-svc requirements), member notifications on archive/delete (FR-PRJ-20, notification-svc), share-link password (FR-EXP-06).

| Env | Default | |
|---|---|---|
| `DATABASE_URL` | — | required |
| `AMQP_URL` | — | publish events, consume user events |
| `JWKS_URL` | http://localhost:4001/.well-known/jwks.json | identity-svc keys |
| `DEFAULT_MAX_ACTIVE_PROJECTS` / `DEFAULT_MAX_COLLABORATORS` | 3 / 5 | only until billing-svc has announced the Free plan (`plan.updated`) |
| `TRASH_RETENTION_DAYS` / `INVITATION_TTL_DAYS` | 30 / 7 | |
| `SMTP_URL`, `MAIL_FROM`, `APP_BASE_URL` | Mailpit / localhost:5173 | invitation emails |

    TEST_DATABASE_URL=postgres://... npm test -w @housevision/project-svc
