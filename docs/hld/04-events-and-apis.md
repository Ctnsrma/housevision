# HLD 4 — Communication and event catalog
Envelope (all events): `{ id (uuid), type, version, occurredAt (UTC ISO), producer, correlationId, actor?:{userId}, data }`. Routing key = `type`. At-least-once; consumers dedupe on `id`. Schemas live in `packages/contracts/events/*.json`; changing a payload bumps `version` (additive changes only within a version).

| Event | Producer | Consumers | Key data |
|---|---|---|---|
| user.registered | identity | notification, billing (invoice names), project | userId, email, displayName? |
| user.updated | identity | project, collab, notification | userId, displayName |
| user.deletion.requested | identity | all | userId |
| project.created | project | site, design, collab, estimation (membership copies, ADR-030), notification | projectId, ownerId, region |
| member.added / member.removed / member.role_changed | project | design, collab, site, estimation (membership copies, ADR-030), ai, notification, realtime (pushes them; closes a removed member's sockets) | projectId, userId, role, reason? (paused / resumed by the Owner's plan, ADR-031) |
| project.archived | project | design, collab, site, estimation, export, notification, realtime | projectId |
| project.deleted | project | design, export, collab, site, estimation, notification, realtime | projectId, purgeAt (in trash; purged after) |
| project.restored | project | design, export, collab, site, estimation, realtime | projectId, from (archive/trash) |
| requirement.version_saved | site | design | projectId, reqVersionId, version, complete, supersedes |
| generation.requested (JOB) | design | generation-worker | designRequestId, reqVersionId, ruleSetVersion, priceSnapshotId, seed, input, cost (catalog + inputs + budget, ADR-026) |
| generation.completed | generation-worker | design | designRequestId, candidates[] |
| generation.failed | generation-worker | design | designRequestId, reason |
| generation.progress | generation-worker | design | designRequestId, generation, generations, feasible (ephemeral, ≤ 1/s per job) |
| generation.cancelled | design | generation-worker (every instance) | designRequestId |
| design.options_ready | design | notification | projectId, designIds, requestedBy |
| design.generation_failed | design | notification | projectId, designRequestId, requestedBy, reason (worker failure, every candidate rejected, or timeout; ADR-029) |
| design.version_saved | design | estimation, collab, ai, export, realtime | designId, versionId |
| design.version_approved | collab | design, project, notification, export, realtime | versionId, reviewerId (once, when every reviewer and the Owner approved; ADR-027) |
| review.requested | collab | design, project, notification, realtime | versionId, reviewers (Owner included) |
| review.closed | collab | design, project, notification, realtime | reviewId, versionId, outcome: changes_requested / superseded / cancelled (ADR-027) |
| comment.added | collab | notification, realtime | threadId, designId, authorId, mentions, reply, participants (earlier authors), excerpt (ADR-029) |
| estimate.ready | estimation | notification, design | versionId, low/likely/high paise |
| subscription.changed | billing | project, design (plan limits, ADR-031), ai, export | userId, planId, entitlements, source, currentPeriodEnd |
| plan.updated | billing | project, design, ai, export (plan limits; older versions ignored, ADR-031, ADR-032, ADR-033) | planId, version, entitlements |
| subscription.renewal_upcoming | billing | notification | userId, planId, period, amountPaise, chargeAt (3 days before, FR-BIL-20) |
| payment.failed | billing | notification | userId, planId, amountPaise, renewal, graceUntil, reason |
| export.requested (JOB) | export-worker API | export-worker | exportId, projectId, versionId, format (the data is gathered at request, ADR-033) |
| export.ready | export-worker | notification | exportId, projectId, userId, format, fileName, url (signed, 24 h), expiresAt |
| share_link.revoked | project | none yet | linkId (the guest view asks project-svc on every load, so nothing is cached to drop; ADR-033) |
| live change (Redis `rt:design:<id>`, not the broker) | design | realtime | designId, revision, command, actorId, clientId: ephemeral, one per saved command (ADR-028) |
| unread count (Redis `rt:user:<id>`, not the broker) | notification | realtime | userId, unread: ephemeral, after each new or read notification (ADR-029) |
| admin.action | identity, site, estimation, billing | admin-bff (permanent audit log, FR-ADM-03) | action, target, summary, before, after; actor = the admin |

Synchronous calls (REST): gateway → services; design → site (rules, cached); collab → design (version exists + hard constraints pass, at approval); sensitive actions → project (not the replica). Timeouts 2 s default, retries with jitter only on idempotent calls, circuit breaker around site/ai/billing.
API style: versioned `/v1`, JSON, cursor pagination, RFC 7807 problem errors, `Idempotency-Key` header on creates/payments, correlation id header `X-Correlation-Id`.
