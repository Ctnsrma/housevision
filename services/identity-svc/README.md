# identity-svc
Accounts, sessions and access tokens (FR-IDN). Contract: `packages/contracts/openapi/identity-svc.yaml`. Decisions: ADR-008.

| Area | Endpoints | Requirements |
|---|---|---|
| Register / verify | `POST /v1/auth/register`, `/verify-email`, `/verify-email/resend` | FR-IDN-01..08, NFR-PRIV-04 |
| Login / sessions | `POST /v1/auth/login`, `/refresh`, `/logout`, `/logout-all`; `GET/DELETE /v1/users/me/sessions` | FR-IDN-10..17, NFR-SEC-05 |
| Passwords | `POST /v1/auth/password-reset`, `/password-reset/confirm`, `/v1/users/me/password` | FR-IDN-17..20 |
| Profile / audit | `GET/PATCH /v1/users/me`, `GET /v1/users/me/security-events` | FR-IDN-22, 30 |
| Admin | `GET /v1/admin/users?q=` and `POST /v1/admin/users/{id}/deactivate`, `/reactivate` (Support, Super Admin; an admin account needs a Super Admin; not yourself); `PUT /v1/admin/users/{id}/roles` (Super Admin; you keep your own Super Admin; removing a role ends sessions) | FR-IDN-29, FR-ADM-19, 20; ADR-023 |
| Keys | `GET /.well-known/jwks.json` — other services verify access tokens with it | — |

Events (outbox → RabbitMQ): `user.registered`, `user.updated`, `admin.action` (every admin change, with the value before and after; kept by admin-bff).

Not yet: Google login (FR-IDN-11), 2FA (21), email change (23), professional profile (24-25), account deletion (26-28; needs project-svc).

## Run

    npm run infra:up                                   # PG, RabbitMQ, Mailpit (emails at http://localhost:8025)
    DATABASE_URL=postgres://hv:hv_dev_only@localhost:5432/housevision \
    AMQP_URL=amqp://hv:hv_dev_only@localhost:5672 npm run dev -w @housevision/identity-svc

Migrations run on start. First admin: `DATABASE_URL=... npm run grant-role -w @housevision/identity-svc -- you@example.com super_admin`.

| Env | Default | |
|---|---|---|
| `DATABASE_URL` | — | required |
| `AMQP_URL` | — | events stay in the outbox until set |
| `JWT_PRIVATE_KEY` | throwaway key | Ed25519 PKCS#8 PEM; **required in production**. Generate: `openssl genpkey -algorithm ed25519` |
| `ACCESS_TOKEN_TTL_SEC` | 300 | 60..900 |
| `REFRESH_TTL_DAYS` | 30 | |
| `SMTP_URL`, `MAIL_FROM` | Mailpit | |
| `APP_BASE_URL` | http://localhost:5173 | links in emails |
| `SCRYPT_N` | 131072 | OWASP; tests use 1024 |

## Test

    TEST_DATABASE_URL=postgres://... npm test -w @housevision/identity-svc   # HTTP flow tests need PostgreSQL
