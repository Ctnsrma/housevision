# HLD 7 — Runtime flows
**Generate options:** web → gateway → design-svc `POST /designs:generate` (validates req + membership) → outbox `generation.requested` → worker runs seeded NSGA-II with engine → `generation.completed` → design-svc stores candidates (Mongo + PG), emits `design.options_ready` → notification + WS push. Failure → `generation.failed`; user sees reason; retry is safe (same seed).
**Edit:** command → role/layer-lock check → engine validate → apply → version history → push to viewers (Redis → realtime-gateway; a stale command is rebased first, ADR-028) → `design.version_saved` (debounced snapshot).
**Approve:** reviewer POST approve(versionId) → collab-svc calls design-svc (hard constraints pass? version immutable?) → writes review + outbox `design.version_approved`.
**Upgrade plan:** web → billing-svc creates checkout → provider → webhook (verified, idempotent) → ledger append → `subscription.changed` → entitlement caches update.
