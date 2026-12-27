# ADR-030 — Membership copies for viewing; every change asks project-svc
Status: accepted (2026-12-27, team decision). Accepts ADR-003 in a stricter form.

## Context
Until now design-svc, collab-svc, site-svc and estimation-svc asked project-svc on every request whether the caller is a member, and with which role. That has two effects:
- **Good:** removal takes effect at once.
- **Bad:** project-svc has to be up for anything to work, including viewing, and every request waits on it.

HLD 3 planned membership read models fed by events. ADR-003 proposed using them for everything except delete, approve, share and export.

The open question was how long a removed member may keep access. The copy lags the event by normally under a second, and an access token lives about 5 minutes. The token carries no project membership, so only the copy's lag matters.

## Decision
The team chose **the copy for viewing, project-svc for every change**:

- **Viewing uses the local copy.** This covers designs and versions, design runs, comments and reviews, requirements and drafts, site profile, foundation advice, rules, prices, cost model and estimates. The call is `membership.read`, from `@housevision/shared` `createMembershipAccess`.
  - The tables are `replica_members` and `replica_projects`, in each service's own database.
  - They are fed by `project.created|archived|deleted|restored`, `member.added|removed|role_changed` and `user.deletion.requested`, through the service's dedupe transaction.
- **Every change asks project-svc** (`membership.get`), as before: edits, generation, versions, selection, comments, reviews and decisions, requirements, site, prices, estimates. So a removed member can never change anything after removal.
- **Out-of-order events are harmless.** A row changes only for an event with a newer `occurredAt`.
- **Trashed projects follow project-svc's rule:** they are visible only to the Owner.
- **A member the copy has not heard of is asked about.** This covers a project created a moment ago, a member just added, and data from before the copy existed. The answer is kept with the oldest possible stamp, so the next real event replaces it. A refusal is not kept: a stranger is asked about every time. If project-svc is down at that point, the answer is 503, as before.
- **User identity in a view comes from the verified token.** The copy is keyed by user, so `read` takes the subject of the bearer token that the request's auth hook has already verified.
- **realtime-gateway keeps asking project-svc** when a socket joins a design. It has no database, joins are rare, and it already closes a removed member's rooms on `member.removed` (ADR-028).
- **notification-svc keeps its own Mongo copy** (ADR-029). It only decides recipients there.

## Consequences
- **Viewing survives an outage:** designs, comments, requirements and estimates keep opening while project-svc is down, for members the copy knows. Changes still need project-svc (fail closed, 503).
- **A short window after removal:** the removed member may still view for the moment it takes the removal event to arrive. The integration test checks that every service refuses them once it has.
- **A role change also lags in viewing.** This matters only for what a page offers; the change itself is checked against project-svc.
- **Two new queues:** `site-svc.events` and `estimation-svc.events`. site-svc and estimation-svc now consume events, and estimation-svc gets a `processed_events` table.
- **Not covered:** the AI service (Increment 4) should use the same helper when it is built.
