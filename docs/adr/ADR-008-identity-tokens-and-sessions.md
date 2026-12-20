# ADR-008 — Identity: password hashing, tokens and sessions
Status: accepted (2026-12-20)

## Context
FR-IDN-09..19 and NFR-SEC-04/05 need one-way password storage, short-lived access, revocable sessions and no account enumeration. Other services must verify users without calling identity-svc on every request.

## Decision
- **Passwords:** scrypt (N=2^17, r=8, p=1, 16-byte salt), Node built-in crypto, so there are no native modules and Docker/Windows/CI builds stay simple. OWASP lists scrypt as acceptable next to Argon2id. The cost is configurable (`SCRYPT_N`). Minimum 10 characters; a short common-password list rejects the worst choices (FR-IDN-08, Should).
- **Access token:** JWT, EdDSA (Ed25519), 5 minutes (ADR-003, within NFR-SEC-05's 15 min). Claims: `sub`, `sid`, `roles` (platform), `acct` (account type), `ev` (email verified), `iss=housevision-identity`, `aud=housevision`. Public key at `/.well-known/jwks.json`; `@housevision/shared` `createTokenVerifier` checks it. Project roles are **not** in the token: they come from the membership read model (ADR-003).
- **Refresh token:** 256-bit opaque value, stored as SHA-256 only, one `sessions` row per device, fixed 30-day life (FR-IDN-14). Each refresh rotates it. Presenting the previous token again revokes the session (reuse detection). Two tabs refreshing at the same moment can trip this; the client must serialise refreshes. Returned in the JSON body. The web app may move it to an httpOnly SameSite cookie later.
- **Revocation latency:** logout, password change and deactivation revoke sessions at once; access tokens already issued live ≤5 min.
- **Enumeration:** register and reset always return the same 202. Login has one 401 message for unknown email, wrong password, lock and deactivation. For unknown emails a dummy hash is checked so timing matches.
- **Lockout:** 5 consecutive failures lock the account for 15 minutes (FR-IDN-13). Per-IP limits are the gateway's job (NFR-SEC-09).
- **Emails:** sent directly over SMTP (Mailpit in dev) after the transaction commits; failures are logged, never returned. Moves to notification-svc in Increment 3.
- **Roles bootstrap:** CLI `grant-role`; no role-granting API yet.

## Consequences
Key rotation needs a second `kid` in JWKS (not built). Account deletion (FR-IDN-26/27) waits for project-svc.
