# HLD 3 — Data ownership and storage
Rules: one writer per datum; reference by ID; copy only as marked read model; store by shape; paise/UTC/UUID.

Read models: membership (from project-svc) in design/collab/site/estimation/notification/export (ai later), used for viewing only; every change asks project-svc (ADR-030); user email and display name (from identity-svc) in notification (ADR-029); entitlements (from billing-svc) in project/collab/ai/export; regional rules fetched from site-svc and cached by rule-set version; price catalog snapshot id passed in generation jobs.

Design aggregate across stores: (1) write immutable version doc to Mongo; (2) one PG transaction inserts DESIGN_VERSION + outbox row; (3) orphan Mongo docs are cleaned by a periodic job. PG row is the truth.

Consistency: strong inside a service, eventual between services; approvals strong in collab-svc and checked against design-svc at write time; live edits are server-ordered commands, rebased when they touch other elements and pushed through realtime-gateway (ADR-028).
Retention: soft-delete projects 30 days then purge; notifications and the email log 90 days (FR-NOT-12); `user.deletion.requested` fan-out for DPDP; daily backups + PITR for ledger and design metadata; share tokens/passwords hashed only.
See ADR-003 for revocation.
