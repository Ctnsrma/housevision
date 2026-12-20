# ADR-009 — API gateway
Status: accepted (2026-12-20)

## Decision
- **Own small gateway** (Fastify + `@fastify/reply-from`), not Kong/Traefik/NGINX: one language, the same logging/correlation/problem conventions, and the edge rules can be unit-tested. TLS terminates at the proxy in front (HLD 8).
- **Routing:** an ordered regex table in code (`routes.ts`), matched on the raw path. Paths with dot segments, empty segments or encoded slashes are refused, so the gateway's routing and auth decision are made on the same path the service receives.
- **Auth at the edge and in each service:** the gateway rejects missing or invalid tokens early, using identity's JWKS with jose's cache and key-rotation handling. It forwards the original `Authorization`; it does **not** inject trusted user headers, so a service never trusts the network. Project-level permission stays in the services (NFR-SEC-14).
- **Rate limits:** fixed one-minute windows. Login is keyed by a hash of the email (no PII in Redis), public auth endpoints by client IP, the API by user id. Redis is shared across instances, with in-memory as the fallback. On Redis errors the gateway **fails open**: account lockout (FR-IDN-13) still guards login, and a Redis outage must not take the whole API down.
- **Missing services → 503**, so the gateway can be deployed before every service exists (services come online by increment).
- Timeouts: 10 s gateway→service (login hashing ~0.6 s). The HLD's 2 s default stays for service-to-service calls.

## Consequences
Fixed windows allow up to 2x the limit at window edges; acceptable for these limits. A sliding window can replace it inside `RateLimiter` without touching the routes.
