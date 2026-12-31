# ADR-036 — Security review: live IDOR and role-matrix probes in CI, plus four fixes
Status: accepted (2026-12-31).

## Context
NFR-SEC-14 asks for an authorization test for every cell of the permission matrix. NFR-SEC-13 asks for OWASP ASVS L2. Each service already had unit tests for its own permission checks. But nothing checked the whole system as deployed, through the gateway, with real ids from every service. Nothing noticed either when a new route was added without anyone thinking about who may call it.

## Decision
- **Two live probes against the Compose demo stack**, both in plain Node using the public API (`tests/security/`):
  - `idor.mjs`. An Owner builds one of everything: project, design, version, estimate, thread, review, invitation, share link, export, order, invoice, notification, AI response. Then a signed-in stranger calls **every contract operation that has an id in its path**, with those real ids and a valid body. Every call must be refused with 403 or 404, with none of the Owner's data in the answer, and afterwards the Owner's resources must be unchanged.
    - Two guards keep a refusal honest. A router 404 counts as a broken probe, not a pass. Each GET is repeated as the Owner, who must get 200.
  - `roles.mjs`. For each of owner, architect, designer, technician and viewer it checks every cell of ROLES.md Matrix 1 (project actions) and Matrix 2 (layer edits), in both directions: what is allowed must succeed, and what is refused must answer 403/404.
- **Every contract operation is probed or excluded with a written reason.** A unit test in `npm test` fails otherwise, so a new route cannot go unprobed. There are nine exclusions:
  - reference data that every signed-in user may read;
  - capability tokens, where possession is the proof (ADR-010, ADR-033); the probe still checks made-up tokens;
  - signed export URLs;
  - an internal route that the gateway does not expose.
- **The probes run at the production rate limits**, with no load overlay. They pace their own calls and honour `Retry-After`. They run in the CI `demo-stack` job after the stack is up, taking two to three minutes each.
- **Fixes made during the review** (details in `docs/security/SECURITY-REVIEW.md`):
  1. Only the gateway sets the API's security headers. Before, nginx added a second CSP.
  2. `security_events` is append-only through a trigger. Only the cascade from deleting a user removes rows, which keeps erasure possible.
  3. `loadConfig` refuses any value containing `dev_only` when `NODE_ENV=production`. The compose file's development secrets are all labelled that way.
  4. A test shows that `alg: none`, HS256 and foreign-key tokens are refused.

## Consequences
- An access-control regression anywhere in the system now fails CI, not just one in the service whose unit tests cover it.
- Adding an API operation means adding a probe line or an exclusion with a reason. That is a small cost, and deliberate.
- The probes create accounts and projects in the demo stack's databases. That is harmless there, but they must never be pointed at production.
- Open items stay with deployment: TLS and HSTS, encryption at rest, a secret store, GitHub Actions pinned by SHA, and a full ASVS L2 walk-through. File-upload checks (NFR-SEC-11) wait for the upload features.
