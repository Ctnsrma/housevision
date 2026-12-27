# collab-svc
Comments on the plan and the review flow that approves one design version (FR-COL-21..32). Contract: `packages/contracts/openapi/collab-svc.yaml`. Decision: ADR-027. Port 4008.

| Area | Endpoints | Requirements |
|---|---|---|
| Comments | `GET/POST /v1/projects/{id}/threads` (`?designId=&status=&author=&floor=`), `POST /v1/threads/{id}/comments`, `POST /v1/threads/{id}/resolve`, `…/reopen` | FR-COL-21..25, 27 |
| Reviews | `GET/POST /v1/projects/{id}/reviews`, `GET /v1/reviews/{id}`, `POST /v1/reviews/{id}/decisions`, `POST /v1/reviews/{id}/cancel` | FR-COL-28..32 |

Rules worth knowing:
- **Comments** (ROLES.md Matrix 1d):
  - every member may comment, the Viewer included, also on an approved project. Archived and trashed projects are read-only;
  - only the thread's author or the Owner resolves or reopens;
  - mentions must be project members.
  - An anchor is a floor point and, optionally, an element id. The web app draws it on the element wherever it has moved, or marks it "item removed".
- **Reviews:**
  - only the Owner submits a saved version. It must pass every hard rule and be the design's current revision; both are read from design-svc.
  - The Owner is always a reviewer, alongside the members they choose.
  - One open review per project; a new submission replaces it.
  - "Request changes" needs a comment and closes the review.
  - Approve is checked against design-svc again. If the design was edited since, the review is withdrawn (409).
  - When everyone left has approved, `design.version_approved` is emitted once.
  - Decisions are never changed or deleted (FR-COL-32).
- **Membership:** viewing reads this service's own copy of the membership, kept from project-svc events (`replica_members`, `replica_projects`); every change asks project-svc. A member the copy has not heard of yet is asked about; if project-svc is down then, the answer is 503 (ADR-030). Member lists, versions and design heads are read with the caller's token.

Events:
- Out (outbox): `comment.added` (with the design, author, mentions, earlier writers in the thread and a 200-character excerpt, for notification-svc; ADR-029), `review.requested`, `review.closed`, `design.version_approved`.
- In (queue `collab-svc.events`, idempotent):
  - `design.version_saved`: withdraws an open review of an older version (FR-COL-31);
  - `member.removed`: the member no longer blocks approval.

Not yet: image attachments (FR-COL-26), tasks (FR-COL-33), purging comments when a project is deleted.

```
npm test -w @housevision/collab-svc      # needs TEST_DATABASE_URL (see tools/test-all.sh)
docker compose -f infra/docker-compose.yml --profile services up --build collab-svc
```
