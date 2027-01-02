# Security review — OWASP Top 10 (2021) and NFR-SEC

Date: 2026-12-31. Scope: every service, the web app, the Compose demo stack and CI, at main `932aa8a` plus branch `feat/security-review`.
Method: code reading, two live probes against the demo stack (ADR-036), the existing unit tests, `npm audit`, and checks of response headers.

## Summary

| | |
|---|---|
| Live IDOR probe (`tests/security/idor.mjs`) | 78 operations refused to a stranger, 9 excluded with a reason, 0 findings |
| Live role-matrix probe (`tests/security/roles.mjs`) | 177 cells (5 roles × 37 actions, ROLES.md Matrix 1 and 2), 0 findings |
| Fixed in this review | duplicate security headers on API responses; security events could be edited; development secrets accepted in production; no test for JWT algorithm confusion |
| Closed by the deployment (ADR-039) | TLS and HSTS (Caddy), encryption at rest (provider volumes and AES-256 backups), secret store (generated owner-only env file) |
| Still open | Actions pinned by SHA, ASVS L2 walk-through |
| Not built yet | file uploads (soil report, knowledge-base documents), so their checks (NFR-SEC-11) are not yet applicable |

No finding was rated high or critical.

## Findings

| # | Finding | Severity | Status |
|---|---|---|---|
| F1 | API responses through the web app's nginx carried **two** `Content-Security-Policy` headers, the SPA's and the gateway's, because nginx `add_header` at server level is inherited by `location /v1/`. Browsers apply both, which is confusing rather than weaker. | Low | Fixed: `location /v1/` sets only Permissions-Policy, so the gateway's headers stand alone. CI checks for exactly one CSP. |
| F2 | `security_events` (sign-ins, refresh-token reuse, recovery codes) could be updated or deleted by anyone with the service's database credentials. NFR-SEC-16 asks for tamper-resistant security logs. | Medium | Fixed: migration `005` adds a trigger. Rows cannot be updated, and can be deleted only by the cascade from deleting their user (right to erasure). Tested. `audit_log` in admin-bff already had such a trigger. |
| F3 | The HMAC secrets in `infra/docker-compose.yml` (`WEBHOOK_SECRET`, `LINK_SECRET`, `UNSUBSCRIBE_SECRET`) and the database and broker passwords are labelled `dev_only`, but nothing stopped a production deployment from reusing them. identity-svc already refused to start without its JWT and two-factor keys. | Medium | Fixed: `loadConfig` in packages/shared refuses any value containing `dev_only` when `NODE_ENV=production`. Every service reads its configuration through it. Tested. |
| F4 | JWT verification is pinned to EdDSA, but no test showed that `alg: none`, an HS256 token or a token from another key is refused. | Low | Fixed: test in `packages/shared/test/auth.test.ts`. |
| F5 | GitHub Actions are referenced by major tag (`actions/checkout@v4`), not by commit SHA. A compromised tag would run in CI. | Low | Open: pin by SHA when the repository is made public or gets deployment secrets. CI holds no secrets today. |
| F6 | An invitation link works for whoever holds it, whatever email it was sent to. | Accepted | By design (ADR-010): the token is the proof, it expires in 7 days, it is stored hashed and is single use, and the owner sees who accepted. |
| F7 | `npm audit`: 2 moderate advisories, both in `minimatch` under eslint (development only). No high or critical. | Low | Accepted. CI fails on high (NFR-SEC-12). |

## OWASP Top 10 (2021)

**A01 Broken access control.**
- Every project-scoped route checks membership and role in the service that owns the resource. The gateway only authenticates.
- Members are copied locally for viewing; every change goes to project-svc (ADR-030).
- Evidence: the IDOR probe calls every contract operation that has an id in its path, as a signed-in stranger, with the Owner's real ids and a valid body. Each call must answer 403 or 404 with none of the Owner's data in the body. Afterwards, twelve checks show nothing changed.
- A router 404 (`no route …`) counts as a broken probe, not a pass. Every GET is repeated as the Owner, who must get 200, so the stranger's refusal really was about permission.
- The role-matrix probe checks each cell of ROLES.md Matrix 1 (project actions) and Matrix 2 (layer edits) for owner, architect, designer, technician and viewer. It checks both directions: allowed must succeed, and refused must answer 403/404.
- A unit test (`tests/security/test/coverage.test.ts`) fails when a new contract operation is neither probed nor excluded with a reason.

**A02 Cryptographic failures.**
- Passwords: scrypt N=2^17 (NFR-SEC-04).
- Two-factor secrets: AES-256-GCM, sealed with `TWO_FACTOR_KEY` (ADR-024).
- Tokens: invitation, share, refresh and reset tokens are stored as SHA-256 hashes.
- Signatures: HMAC-SHA256 for webhooks, export links and unsubscribe links, all compared with `timingSafeEqual`.
- TLS, HSTS and encryption at rest (NFR-SEC-01, 02): provided by the deployment (ADR-039).

**A03 Injection.**
- Every SQL statement passes user values as `$n` parameters. The few interpolated fragments, the WHERE builders in collab-svc `threads.ts` and estimation-svc `estimates.ts`, interpolate only constant column names.
- Every request body and query is validated against the contract schemas (zod) before use (NFR-SEC-06).
- MongoDB queries take typed values, never operator objects from the request.
- The web app renders no raw HTML from data. The one `dangerouslySetInnerHTML` is the QR-code SVG produced client-side by the `qrcode` library.

**A04 Insecure design.**
- Constraint-first: the design engine decides validity, never a model (CLAUDE.md).
- Approval binds to an immutable version and is refused while a hard constraint fails.
- Rate limits (NFR-SEC-09): sign-in 5/min per account, auth 20/min per IP, API 100/min per user, shared across gateway instances through Redis. Token refresh is limited separately, 10/min per token and 300/min per IP (ADR-037), so page loads do not use up the sign-in budget.
- Lockout: 15 minutes after 5 failed sign-ins.
- Per-plan quotas on generation runs.

**A05 Security misconfiguration.**
- API responses: `default-src 'none'; frame-ancestors 'none'`, nosniff, `X-Frame-Options: DENY`, a strict referrer policy and Permissions-Policy (NFR-SEC-07, 10).
- The SPA has its own CSP.
- CORS answers only configured origins.
- Errors are `application/problem+json` without stack traces.
- Metrics are served on an internal port, not through the gateway (ADR-034).
- HSTS: sent by Caddy, the TLS proxy (ADR-039).

**A06 Vulnerable components.** `npm audit --audit-level=high` and `pip-audit` run in their own CI job (NFR-SEC-12). Current state: F7.

**A07 Identification and authentication failures.**
- EdDSA access tokens, 5 minutes by default and at most 15, with algorithm, issuer and audience pinned.
- Rotating single-use refresh tokens: reuse ends the whole session family and is logged.
- TOTP two-factor sign-in, required for admin roles.
- Passwords: at least 10 characters and checked against a breached-password list.
- Sign-in answers do not reveal whether an account exists.

**A08 Software and data integrity failures.**
- Payment webhooks are verified by HMAC before anything is read (FR-BIL-09).
- Outbox events are consumed idempotently.
- Approved versions are immutable.
- The AI's output is validated against `command.v1.json` and applied through the same command path as a user's edit.
- Open: F5.

**A09 Security logging and monitoring failures.**
- Security events cover registration, verification, sign-in, recovery-code use, refresh reuse and sign-out, and are now append-only (F2).
- The admin audit log is append-only.
- Logs are structured, carry correlation ids and have secrets redacted (ADR-034).
- Alerts fire on 5xx rate and latency.
- No IP addresses are stored with events (NFR-PRIV-02).

**A10 Server-side request forgery.** Server-side requests go only to configured internal base URLs, with path parts encoded. No endpoint fetches a URL that a user supplied.

**AI-specific (OWASP LLM top 10, ADR-032).**
- AI permission is the user's role ∩ the token's scope ∩ the tools offered. A viewer is offered no commands (`guard.py`, tested).
- Retrieved and uploaded content is wrapped in delimiters that cannot be closed from inside, and is treated as data.
- Personal details are removed before text leaves for an external model.
- design-svc validates every proposed command again when it is applied.

**CSRF (NFR-SEC-08).** Not applicable: the API takes bearer tokens in the `Authorization` header and sets no cookies.

## NFR-SEC status

| NFR | Status |
|---|---|
| 01 TLS 1.2+, HSTS | Met at deployment: Caddy, TLS 1.2/1.3, HSTS for one year, HTTP redirected (ADR-039) |
| 02 Encryption at rest | Met at deployment: provider-encrypted volumes, AES-256 backups, two-factor secrets sealed in the application (ADR-039) |
| 03 Secrets manager | Partial: a generated, owner-only env file on the VM with a copy in the team's password manager; dev values refused (F3); a cloud secret manager with Kubernetes (ADR-039) |
| 04 Password hashing | Met (scrypt) |
| 05 Short-lived tokens | Met (5 min access, capped at 15; rotating refresh) |
| 06 Schema validation, parameterized queries | Met |
| 07 CSP | Met (F1 fixed) |
| 08 CSRF | Not applicable (no cookies) |
| 09 Rate limits | Met |
| 10 Security headers | Met; HSTS from Caddy (ADR-039) |
| 11 Uploads | Not applicable yet: no upload endpoint is built. The gateway body limit is 1 MiB |
| 12 Dependency scan | Met (CI) |
| 13 ASVS L2 | Partial: this review covers V2–V5, V7–V9, V13. A walk-through of all chapters is open |
| 14 Authorization test for every matrix cell | Met: the role-matrix probe and the IDOR probe, in CI |
| 15 Signed webhooks | Met |
| 16 Tamper-resistant security logs | Met (F2 fixed) |

## How to rerun

```sh
docker compose -p housevision-demo --env-file infra/demo.env -f infra/docker-compose.yml --profile services up -d --wait
node tests/security/idor.mjs    # about 2 minutes, production rate limits
node tests/security/roles.mjs   # about 3 minutes
```

Both exit 0 with no findings, 1 with findings (listed at the end), and 2 if the probe itself failed. Environment: `BASE` (default `http://localhost:18080`) and `MAIL` (Mailpit, default `http://localhost:18025`).
