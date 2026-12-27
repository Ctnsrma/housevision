# billing-svc
Plans, subscriptions, payments, invoices and the billing ledger (FR-BIL-01..27). Contract: `packages/contracts/openapi/billing-svc.yaml`. Decision: ADR-031. Port 4011. PostgreSQL, owned by this service alone.

| Area | Endpoints | Requirements |
|---|---|---|
| Plans | `GET /v1/billing/plans` (public), `PUT /v1/billing/plans/{id}` (super_admin) | FR-BIL-01, 02, 05 |
| Your plan | `GET /v1/billing/me`, `PUT /v1/billing/me/billing-details` (name, GSTIN) | FR-BIL-04, 14 |
| Changing plan | `POST /v1/billing/checkout` (Idempotency-Key), `GET /v1/billing/orders/{id}`, `POST /v1/billing/subscription/downgrade`, `…/cancel`, `…/resume`, `POST /v1/billing/trial` | FR-BIL-06, 11, 16, 17, 19 |
| Invoices | `GET /v1/billing/invoices`, `GET …/{id}`, `GET …/{id}/document` (printable HTML) | FR-BIL-13..15 |
| Provider webhook | `POST /v1/billing/webhooks/provider` (no token; signed) | FR-BIL-09, 10 |
| Admin | `GET /v1/billing/admin/users/{userId}` (support, finance, super_admin), `POST …/grant` (super_admin), `POST /v1/billing/admin/invoices/{number}/refund` (finance, super_admin) | FR-BIL-26, 27 |
| Sandbox | `GET /v1/billing/sandbox/orders/{providerOrderId}`, `POST …/pay`, `PUT /v1/billing/sandbox/settings` | development and demo only |

Rules worth knowing:
- **Only a verified webhook makes a plan paid.** The signature is the hex HMAC-SHA256 of the exact body (`X-Razorpay-Signature`); each `X-Razorpay-Event-Id` is processed once. A webhook for an order not saved yet gets 503, so the provider retries.
- **The provider is a sandbox for now** (`PAYMENT_PROVIDER=sandbox`). The web app's `/billing/checkout/{id}` page lets you pay or decline; the sandbox then posts a signed webhook to `SANDBOX_WEBHOOK_URL` (in compose: through the gateway), or straight into the app without one. `PUT /v1/billing/sandbox/settings {failRenewals:true}` makes your renewals fail, to see the grace period.
- **Upgrades apply now** for the difference over the time left; **downgrades and cancellations wait** for the period end. Under ₹1 to pay applies without a payment.
- **Renewals:** a tick every `TICK_MS` sends the renewal notice `RENEWAL_NOTICE_DAYS` before the charge, charges at the period end, keeps paid features `GRACE_DAYS` while retrying every `RETRY_INTERVAL_S`, then moves the account to Free.
- **The ledger is permanent** (a trigger refuses UPDATE, DELETE, TRUNCATE). Refunds are negative entries.
- **Invoices** are numbered `HV-<year>-<6 digits>` without gaps per UTC year, with the GST split and a snapshot of the billed-to details.
- Money is integer paise and prices include GST. **The plan prices and limits are PLACEHOLDERS (TBD-2)**, and so are the seller name and GSTIN.

Events out (outbox): `subscription.changed`, `plan.updated` (every plan again at start-up), `subscription.renewal_upcoming`, `payment.failed`, `admin.action` (`plan.updated`, `subscription.granted`, `payment.refunded`).
Events in: `user.registered`, `user.updated` → `customers` (names and emails on invoices).

Not yet: discount codes (FR-BIL-12), reconciliation with the provider (FR-BIL-25), the real provider adapter (implement `PaymentProvider` in `src/provider.ts`).

| Env | Default | |
|---|---|---|
| `DATABASE_URL` | — | required |
| `WEBHOOK_SECRET` | — | required, at least 16 characters; shared with the provider |
| `AMQP_URL` | — | publish events, consume the user directory |
| `JWKS_URL` | http://localhost:4001/.well-known/jwks.json | identity-svc keys |
| `APP_BASE_URL` | http://localhost:5173 | the checkout page link |
| `PAYMENT_PROVIDER` / `SANDBOX_WEBHOOK_URL` | sandbox / — | where the sandbox posts webhooks |
| `GST_RATE_BP` | 1800 | 18% |
| `SELLER_NAME` / `SELLER_GSTIN` | placeholders | printed on invoices |
| `TRIAL_DAYS` / `GRACE_DAYS` / `RENEWAL_NOTICE_DAYS` / `RETRY_INTERVAL_S` / `TICK_MS` | 14 / 7 / 3 / 86400 / 60000 | |

    TEST_DATABASE_URL=postgres://... npm test -w @housevision/billing-svc
