# ADR-031 — Billing: sandbox provider with signed webhooks, ledger, plan limits everywhere
Status: accepted (2026-12-27).

## Context
Increment 4 adds billing-svc (FR-BIL-01..27): plans, checkout, the payment provider's webhooks, invoices, a ledger, and plan limits that other services apply. The team has no payment provider account yet. The final prices and limits are still open (TBD-2).

## Decision

### Payments
- **Only a verified webhook makes a plan paid (FR-BIL-09).** The webhook is `POST /v1/billing/webhooks/provider` and needs no token: the signature is the permission.
  - The signature is the hex HMAC-SHA256 of the **exact body** with the shared `WEBHOOK_SECRET`, sent in `X-Razorpay-Signature`. This is Razorpay's format, the likely provider for India.
  - billing-svc keeps the raw body next to the parsed one.
  - api-gateway passes this one path on byte for byte. Its proxy would otherwise re-serialise the JSON and break the signature. This is tested in api-gateway and in the integration test.
- **Each provider event is processed once (FR-BIL-10),** by `X-Razorpay-Event-Id` in `provider_events`.
- **Webhooks that cannot apply.**
  - A webhook for an order not recorded yet answers 503, so the provider retries. This happens when a renewal's webhook beats the order id being saved.
  - Money for an order that no longer applies (superseded, already paid, wrong amount) is recorded in the ledger as `unapplied` for a refund. It is never applied twice.
- **The provider is a local sandbox (`PAYMENT_PROVIDER=sandbox`).**
  - It keeps its own orders and offers a checkout page in the web app (`/billing/checkout/:id`) where the user picks success or failure.
  - It sends signed webhooks through the same path a real provider uses. In compose and the integration test that path goes through the gateway.
  - Card, UPI and bank details never reach HouseVision, with the sandbox or a real provider (FR-BIL-08).
  - The real adapter implements `PaymentProvider` (createOrder, chargeRenewal, refund). It is the one piece left to add once there is an account.

### Plans and subscriptions
- **Plans:** Free, Pro and Professional. Prices include GST, in integer paise. The values are **PLACEHOLDER (TBD-2)**: Free ₹0, Pro ₹499 a month or ₹4,990 a year, Professional ₹1,499 a month or ₹14,990 a year. A super admin changes prices and limits (FR-BIL-02); each change bumps the plan's version and emits `plan.updated`. Paid periods keep the price they were paid at.
- **Checkout (FR-BIL-06, 16).**
  - An upgrade applies at once. Within the same billing period it charges the difference in unused value and keeps the period end.
  - Monthly to annual starts a new year, less what is left of the month.
  - If less than ₹1 is left to pay, the plan changes without a payment.
  - A downgrade is never a checkout.
- **Downgrade (FR-BIL-17) and cancel (FR-BIL-19)** take effect at the period end. Resume undoes either.
- **Trial (FR-BIL-11):** one 14-day Pro trial per user, with no payment details.
- **Complimentary plan (FR-BIL-27):** granted by a super admin until a date.
- **Renewal (FR-BIL-20..22).** A one-minute tick does the following:
  - Emits `subscription.renewal_upcoming` 3 days before the charge, once per period.
  - At the period end, charges the renewal at the scheduled plan and period.
  - On failure, keeps paid features through a 7-day grace period, retrying daily.
  - After that, moves the account to Free.

### Records
- **Ledger (FR-BIL-23, 24):** one row per money or plan event. A trigger refuses UPDATE, DELETE and TRUNCATE.
- **Invoices (FR-BIL-13..15).**
  - One invoice per payment, numbered `HV-<year>-<6 digits>` with no gaps per UTC year.
  - The GST split uses `GST_RATE_BP` (18%).
  - The billed-to name, email and GSTIN are a snapshot taken at the time of the invoice.
  - The printable document is HTML; save it as PDF from the browser.
  - Seller name and GSTIN are placeholders in config.
- **Refunds (FR-BIL-26):** full or partial, by finance or super_admin, through the provider. They are recorded on the invoice, in the ledger (negative amount) and in the audit log.
- **Audit:** admin actions (`plan.updated`, `subscription.granted`, `payment.refunded`) go to admin-bff in a new **billing** area, visible to Finance and the Super Admin.

### Plan limits in other services
**Plan limits reach other services as events, never as reads of billing's database.**
- `subscription.changed` carries a user's plan and its limits. `plan.updated` carries a plan's new limits; billing-svc announces every plan at start-up, and older versions are ignored.
- A user billing-svc has never mentioned is on Free as last announced. Before billing ever spoke, each service's configured defaults apply.
- **project-svc** applies the active-project and collaborator limits by the project **Owner's** plan (FR-BIL-03, BR-05).
- **FR-BIL-18, downgrade above the limits.** Nothing is deleted.
  - The Owner's most recently updated active projects stay writable; the rest become read-only (`limited`). Archiving or trashing one lifts the next, and both stay allowed on a read-only project.
  - The earliest collaborators keep access; the rest are paused. A pause is emitted as `member.removed` with `reason: paused`, so every membership copy, open socket and notification follows.
  - When the limits allow again, collaborators come back as `member.added` with `reason: resumed`.
  - The membership answer carries `ownerId` and `limited`, and the shared `authorize` refuses changes to a limited project, so every service enforces it.
- **design-svc** counts a UTC day's generation runs across all the Owner's projects against the Owner's `generationsPerDay` (FR-GEN-06).
- **notification-svc** sends two new types. `billing` (renewal notice, failed payment) is mandatory, at the user level, with no project. `access_paused` (paused or back) is the other.

## Not built yet
- Discount codes (FR-BIL-12) and reconciliation against the provider (FR-BIL-25).
- The real provider adapter.
- AI-message and export-format limits: their services do not exist yet. The limits are in the events for them.

## Consequences
- The whole payment path can be tried end to end without an account or real money, including failures and the grace period. Switching to the real provider changes one adapter and the secret.
- **A limit change reaches project-svc and design-svc a moment after the payment** (event lag, normally under a second). The integration test waits for it.
- **The prices and limits are placeholders.** The team must set them (TBD-2) before launch; a super admin can do it without a deploy.
