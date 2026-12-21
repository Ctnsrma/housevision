# ADR-010 — Projects, membership and share links
Status: accepted (2026-12-21)

## Decision
- **Visibility:** a non-member gets 404 for a project, never 403, so project ids cannot be probed (IDOR, HLD 7). Inside a project the role matrix decides (403). Trashed projects are visible only to the Owner.
- **One Owner** is a database invariant: a partial unique index on `members(project_id) WHERE role = 'owner'`. Ownership transfer is a two-step offer/accept. On accept, both roles swap in one transaction and **the previous Owner stays as Viewer**: the FRs do not say, and Viewer keeps their access without granting professional layers they may not hold.
- **Invitations:** a 7-day emailed token, stored hashed. Possessing the token is the proof (the email went only to that address), so the accepting account's email need not match. FR-COL-10 (professional roles need the matching account type) is checked on accept from the token's `acct` claim, and on role change from the user directory. Inviting the same email again replaces the pending invitation.
- **Plan limits** (FR-PRJ-24, FR-COL-11) read an `entitlements` read model, falling back to **placeholder** defaults (3 active projects, 5 collaborators) until billing-svc publishes `subscription.changed`. Collaborators = non-Owner members + pending invitations. Checks are serialised per Owner with an advisory lock. Restoring a project counts against the limit.
- **Trash:** soft delete, `project.deleted` carries `purgeAt`, and an hourly job deletes rows after 30 days. Consumers purge their own data at `purgeAt`.
- **New events** `project.deleted` and `project.restored` added to the HLD 4 catalog. `user.registered` gains optional `displayName` and `accountType` (additive, still v1) to feed the user directory.
- **Share links:** 256-bit token, hashed, returned once. The guest view returns only project name, region and the chosen `shows`: no members, comments or coordinates (FR-EXP-08). It sends `X-Robots-Tag: noindex` (FR-EXP-09) and counts views (FR-EXP-10).
- **Idempotency-Key** is required on project create; the response is stored per (user, key) and replayed.
- **Membership endpoint** `GET /v1/projects/{id}/membership` lets other services check the caller's role synchronously for sensitive actions, using the caller's own token (ADR-003). No service credentials are needed.

## Consequences
The member list shows names only once the user events have been consumed; before that `displayName` is null. FR-PRJ-12 status changes wait for design/collab events.
