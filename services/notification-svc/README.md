# notification-svc
In-app notifications, email, the daily digest and each user's channel choices (FR-NOT-01..25). Contract: `packages/contracts/openapi/notification-svc.yaml`. Decision: ADR-029. Port 4010. MongoDB, owned by this service alone.

| Area | Endpoints | Requirements |
|---|---|---|
| Inbox | `GET /v1/notifications` (`?cursor=&limit=&unread=true`), `GET /v1/notifications/unread-count`, `POST /v1/notifications/{id}/read`, `POST /v1/notifications/read-all` | FR-NOT-10, 11 |
| Preferences | `GET/PUT /v1/notifications/preferences` | FR-NOT-13, 14 |
| Unsubscribe | `POST /v1/notifications/unsubscribe?token=` (no sign-in; RFC 8058 one-click) | FR-NOT-16 |
| Failed emails | `GET /v1/notifications/deliveries/failed` (support, super_admin) | FR-NOT-22 |

## What notifies whom
Never the person who acted. Only people who are members of the project when it is sent (FR-NOT-04), from a member list kept from `member.*` events.

| Type | From | To | Email by default |
|---|---|---|---|
| `mention` | `comment.added` | the members mentioned | right away |
| `reply` | `comment.added` (a reply) | earlier writers in the thread, unless mentioned in it | digest |
| `review_requested` | `review.requested` | the reviewers | right away |
| `review_outcome` | `review.closed`, `design.version_approved` | changes requested: the submitter and the Owner. Approved: also the approvers. Cancelled or replaced: the reviewers | right away |
| `designs_ready` | `design.options_ready` | who started the run | right away |
| `generation_failed` | `design.generation_failed` | who started the run | digest |
| `project_archived` | `project.archived` | every member | digest |
| `project_deleted` | `project.deleted` | every member. **Mandatory**: cannot be turned off (FR-NOT-14) | right away |
| `access_paused` | `member.removed` / `member.added` with `reason: paused` / `resumed` | the collaborator whose access the Owner's plan paused or gave back (FR-BIL-18; paused members are no longer members, so this one skips that check) | right away |
| `billing` | `subscription.renewal_upcoming`, `payment.failed` | the account holder; no project (`projectId: null`). **Mandatory** (FR-BIL-20, 21) | right away |

Rules worth knowing:
- **Once per event** (FR-NOT-20). Ids derive from the event id, and every notification keeps the event keys it folded in, so a redelivery changes nothing. No transactions are needed.
- **Combined** (FR-NOT-17): an unread `mention` or `reply` about the same thread gains a count ("3 new replies in a thread you wrote in") instead of a new line.
- **Email:**
  - a worker sends queued emails every `DELIVERY_POLL_MS`;
  - a failed send is retried after `DELIVERY_RETRY_MS`, doubling each time; after `DELIVERY_ATTEMPTS` it is `failed` and listed for admins (FR-NOT-21, 22);
  - over `EMAILS_PER_HOUR` for a user, the rest wait for the digest (FR-NOT-19);
  - the digest goes out daily at `DIGEST_AT_UTC` (02:30 UTC = 08:00 IST), one email listing everything waiting (FR-NOT-18).
  - Statuses: queued, sent, failed, digest (waiting), digested (FR-NOT-23).
  - Every email that can be turned off has an unsubscribe link and `List-Unsubscribe` headers. The token is an HMAC of user and type (FR-NOT-16).
- **Real time** (FR-NOT-07): after each change to a user's unread count it is published on Redis `rt:user:<userId>`. realtime-gateway sends it to that user's open pages.
- **Kept 90 days** (FR-NOT-12): Mongo TTL indexes on notifications and the delivery log.
- **A failure here never fails the action that caused it** (FR-NOT-25). That action finished in another service; this one only reads events.
- Identity and invitation emails are still sent by identity-svc and project-svc, which own those flows.
- **Not built yet:** push (FR-NOT-09), quiet hours (15), templates editable by an admin (05), Hindi (06), bounce handling (24).

Events in (queue `notification-svc.events`): `user.registered`, `user.updated`, `user.deletion.requested`, `member.added|removed|role_changed`, `comment.added`, `review.requested`, `review.closed`, `design.version_approved`, `design.options_ready`, `design.generation_failed`, `project.archived`, `project.deleted`.

| Env | Default |
|---|---|
| `MONGO_URL` / `MONGO_DB` | required / `notification` |
| `UNSUBSCRIBE_SECRET` | required, 32+ characters |
| `AMQP_URL` | unset = no events, so nothing is notified |
| `REDIS_URL` | unset = counts are not pushed (pages poll every minute) |
| `SMTP_URL` / `MAIL_FROM` | unset = emails stay queued |
| `APP_BASE_URL` | `http://localhost:5173`, for links in emails |
| `EMAILS_PER_HOUR` / `DIGEST_AT_UTC` | 10 / `02:30` |
| `DELIVERY_ATTEMPTS` / `DELIVERY_RETRY_MS` / `DELIVERY_POLL_MS` | 5 / 60000 / 2000 |
| `JWKS_URL` | identity-svc on localhost |

```
npm test -w @housevision/notification-svc      # TEST_MONGO_URL runs the service tests against MongoDB
docker compose -f infra/docker-compose.yml --profile services up --build notification-svc
```
