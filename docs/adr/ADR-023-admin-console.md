# ADR-023 — Admin console, admin-bff and the audit log
Status: accepted (2026-12-23)

## Context
Increment 2 asks for "admin-bff + admin console: rules, prices, users". FR-ADM-03 requires a permanent log of every admin action, with the values before and after. FR-ADM-04/05/07/09/10/12 cover regional rules and prices, FR-ADM-06 spreadsheet import, and FR-ADM-19/20 finding and deactivating accounts. ROLES Matrix 4 splits admin duties: Support handles accounts, Content Admin handles rules and prices, and the Super Admin can do everything, including roles. HLD 2 lists admin-bff at the edge and describes platform configuration as "library + tables + audit event stream, not a service".

## Decision
- **Changes stay with their owners.** Rules are published at site-svc (`POST /v1/rule-sets`), prices at estimation-svc (`POST /v1/price-catalogs`, ADR-022), and accounts and roles are managed at identity-svc (`/v1/admin/users…`). Each service checks the role itself; the console only hides links. admin-bff does not proxy writes, because the gateway already routes them and a second path would be a second place to get permissions wrong.
- **The audit trail is an event.** A shared helper (`enqueueAdminAction` in packages/shared) writes `admin.action` into the producer's outbox in the same transaction as the change. The event carries the actor, action, target, a one-line summary, an optional reason, and the full value before and after. A change therefore cannot commit without its log entry, and the log cannot claim a change that rolled back.
- **admin-bff owns the permanent log** (its own PostgreSQL database `housevision_admin`). It consumes `admin.action` idempotently. A trigger refuses UPDATE, DELETE and TRUNCATE on `audit_log`. A small directory fed by `user.registered` and `user.updated` puts names on entries. Each admin reads only their own area (content or users); the Super Admin reads both. admin-bff also serves the console's overview, calling site-svc and estimation-svc with the admin's token. A section whose service is down is marked unavailable and the others still load.
- **Revisions only grow.** A rules or price change publishes the next revision of that region (`IN-PB@2`). Requirement versions and estimates keep the revision they were made with (FR-ADM-09). "Restore" publishes an older revision's values again as the newest (FR-ADM-10), so restoring is itself logged and nothing is rewritten. The console shows the changes against the newest revision before publishing.
- **Validation is the owner's** (FR-ADM-12). site-svc requires every room type, construction type and soil type, and rejects impossible values with wide limits: negative setbacks, zero areas, a FAR outside 0–10. Every problem is listed. Price checks stay as in ADR-022.
- **Spreadsheet import happens in the browser** (FR-ADM-06). A CSV with id, low, likely, high in rupees (and optionally GST and wastage) updates items already in the list. Any bad row rejects the whole file, with every row's problem listed. The result is then published like a manual edit, so the server checks it again. New items are not created from a file, because an item needs a name, unit and surfaces.
- **Estimation factors** (FR-ADM-07) are edited as checked JSON in an "advanced" panel. The service validates every value. A dedicated form can come later if content admins need one.
- **Account rules:**
  - Support cannot deactivate an admin account; that needs a Super Admin.
  - Nobody deactivates themselves.
  - A Super Admin cannot remove their own Super Admin role.
  - Removing a role ends the user's sessions, so it applies within one access-token lifetime (5 min). A role that is added applies at the next sign-in.
  - User search shows account facts only, never projects.

## Consequences
- The log shows an action a moment after it happens (outbox relay, then the broker). The console refreshes after each change, and the integration test waits for the log to show it.
- Catalog entries carry full catalogs as before and after, roughly 15 KB each. That is acceptable at admin volumes.
- **Open: two-factor sign-in for admin accounts (FR-ADM-02, Must).** It is the next roadmap line. Until it lands, admin roles are granted only by the CLI or by an existing Super Admin, and every use is logged.
- Not done yet:
  - scheduled changes (FR-ADM-11);
  - impact counts before publishing (FR-ADM-13);
  - Vastu rules, libraries, knowledge base and templates (FR-ADM-08, 14–17), which arrive with their services;
  - dashboards and feature flags (FR-ADM-27, 28).
