# ADR-029 — Notifications: an event-driven catalog in notification-svc, email with a digest, counts pushed through realtime-gateway
Status: accepted (2026-12-24).

## Context
FR-NOT-01 to 25 ask for:
- notifications for events from other modules, following a catalog;
- in-app and email channels, chosen by the user for each type;
- a daily digest and an hourly email cap;
- retries, and a list of emails that failed for good;
- one-click unsubscribe;
- delivery exactly once per event;
- the unread count shown in real time.

HLD 2 gives notification-svc MongoDB and Increment 3.

The events as they were did not say enough:
- `comment.added` lacked the design (for a link), the author and the thread's earlier writers;
- `design.options_ready` lacked who asked;
- a run that failed in design-svc itself (every candidate rejected, or timed out) emitted nothing.

## Decision
- **The catalog is code** (`services/notification-svc/src/catalog.ts`). Eight types:
  - mention, reply;
  - review requested, review outcome;
  - designs ready, generation failed;
  - project archived, project deleted.

  Each type has a label, default channels and a mandatory flag. `project_deleted` is mandatory (FR-NOT-14): the notice that a project and its designs will be purged is about the member's data. Recipients are computed per event:
  - never the actor;
  - only current members of the project (FR-NOT-04), from a member replica kept from `member.*` events. A newer stored `at` wins, so out-of-order events are harmless.
- **Producers carry what is needed**, with additive changes within v1:
  - `comment.added` gains `designId`, `authorId`, `reply`, `participants` (earlier writers, the author excluded) and `excerpt` (≤ 200 characters);
  - `design.options_ready` gains `requestedBy`;
  - the new `design.generation_failed` (design-svc) covers worker failure, all candidates rejected and timeout. It replaces notification-svc consuming the worker's `generation.failed`, which knows neither the project nor the requester.
  - The submitter of a review is remembered from the `review.requested` actor.
- **Exactly once without transactions** (FR-NOT-20):
  - notification and delivery ids derive from `eventId:type:userId`;
  - each notification keeps the event keys folded into it.

  A redelivered event is recognised before anything is written. MongoDB runs standalone (no replica set), as for design-svc.
- **Combining** (FR-NOT-17): an unread mention or reply about the same thread increments a count and takes the newest text.
- **Email** is a delivery log worked by a poller, not sent from the event handler:
  - **Retries:** a failure retries with doubling delays. After the last attempt the email is `failed` and listed for support (FR-NOT-21, 22). Others are not held up, because each email has its own due time.
  - **Hourly cap:** over `EMAILS_PER_HOUR` (10) for a user, an email waits for the digest (FR-NOT-19). Mandatory emails are exempt.
  - **Digest:** daily at 02:30 UTC (08:00 IST), one email lists what waited (FR-NOT-18). Its id derives from its first item, so a crash between writing it and marking its items does not send it twice.
  - **Users choose** "right away", "daily digest" or "off" per type (FR-NOT-13).
- **Unsubscribe** (FR-NOT-16):
  - a link and RFC 8058 `List-Unsubscribe` headers carry an HMAC token of user and type. They do not expire; all a token can do is turn one type of email off.
  - The endpoint is public at the gateway, which passes a mail client's form body through.
  - The web app has an `/unsubscribe` page.
- **Real time** (FR-NOT-07):
  - after a change to a user's unread count, notification-svc publishes `{type:'notification', userId, unread}` on Redis `rt:user:<userId>` (schemas/realtime.v1.json `userNotice`);
  - realtime-gateway subscribes to `rt:user:*` and sends `{type:'notification', unread}` to every signed-in socket of that user;
  - the web app holds its one socket open while signed in and shows the count in the header. A one-minute poll covers a missing socket.
- **Links** are web paths: `/designs/{id}?thread=…`, `/designs/{id}`, `/projects/{id}?tab=designs`, `/projects/{id}`. The design page opens the linked thread. Access is checked by the services when the page loads (FR-NOT-03).
- **Retention** (FR-NOT-12): TTL indexes delete notifications 90 days after their last change, and deliveries 90 days after creation.
- **Unchanged:** identity-svc and project-svc keep sending their own transactional emails (verification, reset, invitations). They own those flows, and the mail is part of the user's action.

## Not built yet
- push (FR-NOT-09);
- quiet hours (15);
- templates editable by an administrator (05);
- Hindi (06);
- bounce handling (24): needs a provider webhook;
- delivered/bounced statuses (23).

The catalog's words live in code until templates are editable.

## Consequences
- **Stale replicas:** members and display names are eventually consistent. A notification can name "Someone", or reach a member removed a moment before.
- **Missing addresses:** a user registered before notification-svc first ran has no email address in its directory, so their emails fail with "no email address on record". Fresh environments are not affected; a backfill would be needed for an existing one.
- **Duplicates across instances:** the poller claims an email with a 60 s lease. Two instances do not send the same email, but a crash mid-send can resend it once.
