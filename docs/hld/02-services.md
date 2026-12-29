# HLD 2 — Service decomposition
A context becomes a service only if it differs in scaling profile, data shape/store, failure tolerance, or change rate/owner.

| Service | Context | Owns | Store | Lang | Inc |
|---|---|---|---|---|---|
| identity-svc | Identity & Access | users, credentials, sessions, roles | PG, Redis | TS | 1 |
| project-svc | Project | projects, members, invitations, share links | PG | TS | 1 |
| site-svc | Requirements & Site | requirement versions, site profile, regional rules | PG | TS | 1 |
| design-svc | Design (core) | layout docs, versions, command log | Mongo + PG index | TS | 1 |
| generation-worker | Design | stateless job runner (CPU) | queue | TS | 1 |
| estimation-svc | Estimation | estimates, price catalog | PG | TS | 2 |
| collab-svc | Collaboration | comments, reviews, approvals | PG | TS | 3 |
| realtime-gateway | Collaboration | presence, live edits (ephemeral) | Redis | TS | 3 |
| notification-svc | Notification | notifications, prefs, delivery log | Mongo | TS | 3 |
| billing-svc | Billing | plans, subscriptions, ledger | PG | TS | 4 |
| ai-svc | AI Assistance | knowledge-base passages and embeddings, AI usage, ratings (no prompt or answer text, ADR-032) | PG+pgvector | Python | 4 |
| export-worker | Export & Sharing | export files + metadata; the Owner's plan formats (copy) | PG + file volume (S3-ready, ADR-033) | TS | 4 |

Edge: api-gateway (routing, auth check, rate limit), realtime-gateway, mcp-adapter (Open Host Service), admin-bff. Platform Configuration = library + tables + audit event stream, not a service.
Why generation is a worker: CPU-bound, bursty, must not starve edits. Why collab and realtime split: durable facts vs ephemeral state.
