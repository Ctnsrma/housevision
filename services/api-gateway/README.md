# api-gateway
Single entry point for clients (HLD 2/4). Decisions: ADR-009.

What it does to every `/v1/*` request:
1. **Path check:** refuses `.`/`..`/empty or encoded-slash segments (400). It routes on exactly what the service will see.
2. **Routing** by owning service (`src/routes.ts`): identity (`/auth`, `/users`, `/admin/users`), site (`/projects/{id}/requirements|site`, `/rule-sets`), design (`/projects/{id}/design-requests`, `/design-requests`, `/designs`), estimation (`/projects/{id}/estimates|prices`, `/estimates`, `/price-catalogs`), collab (`/projects/{id}/threads|reviews`, `/threads`, `/reviews`), notification (`/notifications`), billing (`/billing`), ai (`/ai`), export-worker (`/exports`; the signed `/exports/{id}/file` needs no token), admin-bff (`/admin/audit`, `/admin/overview`), design also serves the guest view `/shared/{token}/design` (public); project (`/projects`, `/invitations`, `/share-links`, `/shared`). Unknown → 404. Service not configured yet → 503.
3. **Auth:** every route except the public auth endpoints and the one-click email unsubscribe (`POST /notifications/unsubscribe`, its signed token is the permission), the plan list (`GET /billing/plans`) and the payment provider's webhook (`POST /billing/webhooks/provider`, its signature is the permission; its body is passed on byte for byte so the signature still matches) needs a valid access token (EdDSA, checked against identity-svc JWKS). The `Authorization` header is forwarded and services verify again.
4. **Rate limits (NFR-SEC-09):** login 5/min per account, public auth endpoints 20/min per IP, everything else 100/min per user. 429 + `Retry-After`; `RateLimit-*` headers. Redis-backed when `REDIS_URL` is set; fails open if Redis is down.
5. **Forwarding:** `X-Correlation-Id` (kept or created), `X-Forwarded-For/Proto`. Upstream down → 502, timeout → 504 (problem+json).
6. **Headers:** security headers (NFR-SEC-10), `Cache-Control: no-store` on API responses, CORS for `CORS_ORIGINS` only.

| Env | Default |
|---|---|
| `IDENTITY_URL`, `PROJECT_URL`, `SITE_URL`, `DESIGN_URL`, `ESTIMATION_URL`, `COLLAB_URL`, `ADMIN_URL`, `NOTIFICATION_URL`, `BILLING_URL`, `AI_URL` | unset = 503 for that service |
| `JWKS_URL` | `IDENTITY_URL/.well-known/jwks.json` |
| `REDIS_URL` | in-memory counters (per instance) |
| `CORS_ORIGINS` | `http://localhost:5173` (comma list) |
| `TRUST_PROXY` | `false`; set `true` behind the TLS proxy so limits use the client IP |
| `UPSTREAM_TIMEOUT_MS` | 10000 (the compose stack uses 90000: a Claude-backed AI answer can take tens of seconds) |
| `RATE_LOGIN_PER_ACCOUNT_PER_MIN` / `RATE_AUTH_PER_IP_PER_MIN` / `RATE_API_PER_USER_PER_MIN` | 5 / 20 / 100 |
| `RATE_REFRESH_PER_TOKEN_PER_MIN` / `RATE_REFRESH_PER_IP_PER_MIN` | 10 / 300. Token refreshes (every page load) are not counted with sign-ins: a refresh token cannot be guessed (ADR-037) |

    IDENTITY_URL=http://localhost:4001 npm run dev -w @housevision/api-gateway
    npm test -w @housevision/api-gateway          # TEST_REDIS_URL adds the Redis limiter test
