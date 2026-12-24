# ADR-027 — collab-svc: comments and version-bound reviews
Status: accepted (2026-12-24)

## Context
Increment 3 starts with collab-svc: comments on the plan (FR-COL-21..27) and the review flow that ends in an approved project (FR-COL-28..32). Several rules meet here:
- CLAUDE.md: an approval binds to one version, approved versions are immutable, and approval is refused while a hard constraint fails.
- ROLES.md: who may comment, resolve, submit and approve; Matrix 3 says edits during review create a new version and reset approvals.
- HLD 3 gives collab-svc its own database and gives project-svc the project status.

The design engine stays the judge of validity, and design-svc owns versions.

## Decision
**Comments**
- A thread has an anchor `{ floor, x, y, elementId?, view }` and one or more comments.
- Every member may comment, the Viewer included.
- Only the thread's author or the Owner may resolve or reopen. A reply reopens a resolved thread.
- Filters: status, author (anyone who commented in the thread) and floor.
- An approved project still takes comments, since comments do not change the design. Archived and trashed projects are read-only.
- **Mentions** must be project members, read from project-svc when the comment is posted (422 otherwise). The author's own id is dropped.
  - `comment.added` carries the mentions, so notification-svc can notify people when it arrives (FR-COL-23).
  - Until then, mentions are only shown on the comment.
- **An anchor follows its element** (FR-COL-27). The stored x, y is where the comment was made. The web app draws the pin at the element's current centre while the element is still on that floor; otherwise it draws it at the stored point, dashed, marked "item removed".
  - Doing this when the plan is drawn needs no event from the design and no rewrite of comments when elements move or are deleted.
  - DOMAIN.md's `DesignItemDeleted` consumer is therefore not needed.
- Names come from project-svc's member list in the web app. collab-svc stores only ids.

**Reviews**
- **Only the Owner submits.** A review is for one saved version, and the version must meet two conditions:
  - it is **valid**: design-svc's stored engine result, so no hard violations (409 otherwise);
  - it is **current**: its revision equals the design's head revision (409 "the design has changed since this version").
- **The Owner is always a reviewer.** The chosen reviewers must be other project members. With no one chosen, the Owner's approval alone approves; a project with one member can still be approved.
- **One open review per project.** A new submission supersedes the open one in the same transaction. It sends no `review.closed`, so the project stays In Review.
- **Each decision is a row that never changes** (FR-COL-32): reviewer, version, decision, comment, time.
  - "Request changes" needs a comment, and it closes the review (`review.closed`, outcome `changes_requested`). The Owner edits and submits again.
  - The Owner can cancel (`cancelled`).
- **Approve is checked again when it is recorded.** collab-svc reads the version and the design head from design-svc with the caller's token:
  - an invalid version is refused;
  - if the head has moved on, the review is closed as superseded and the approval is refused (409).
- When every remaining reviewer has approved, collab-svc emits `design.version_approved` **once**, naming the review and the approvers. Nothing else emits it.
- **Edits during review (FR-COL-31)** use two safeguards, because an edit and an approval can race:
  1. design-svc keeps `review_watch` (project → design, review, version), fed by `review.requested`, `review.closed` and `design.version_approved`.
     - The first command on a watched design claims the row (`DELETE … RETURNING`) and saves the new head as a version labelled "Edited during review".
     - The command response carries `versionSaved`, and the web app tells the editor that the review was withdrawn.
     - Saving this version is a side effect: a failure is logged and never fails the edit.
  2. collab-svc consumes `design.version_saved`. Any open review of that design for another version is superseded, which emits `review.closed`.
  - The head-revision check on approve covers the time before either event arrives.
- **A member who is removed** (`member.removed`) no longer blocks approval. If everyone left has approved, the version is approved.
  - The Owner cannot be removed from a review.
- design-svc stores `approved_at` and the review id on the version from `design.version_approved`. Versions never change otherwise, and the web app shows an "Approved" badge.

**Project status**
- project-svc takes the status from review events, through a consumer of its own (`project-svc.status`):
  - `review.requested` → In Review;
  - `review.closed` → Design Selected;
  - `design.version_approved` → Approved.
- `projects.review_id` holds the latest review. An event about any other review is ignored, so events arriving out of order cannot undo a newer submission.
- An Approved project changes only when the Owner reopens it, as before. The existing `authorize(..., writable)` then makes design edits and submissions return 409.

## Consequences
- **New pieces:** collab-svc runs on port 4008 with database `housevision_collab`. The gateway sends `/v1/projects/{id}/threads|reviews` and `/v1/threads|reviews/...` to it. The integration flow comments on a design, submits it and approves it end to end.
- **Contracts:**
  - `review.requested` adds projectId, designId and reviewId (its reviewers include the Owner).
  - `design.version_approved` adds reviewId and approvers.
  - `review.closed` is new.
  - design-svc's command response gains `versionSaved`, and VersionSummary gains `approvedAt`.
- **Dependencies:** collab-svc reads design-svc and project-svc on submit and approve. If either is unavailable, it fails closed (503), as membership checks do.
- **Not done:**
  - image attachments (FR-COL-26, Could);
  - tasks (FR-COL-33, Could);
  - sending mention notifications (notification-svc);
  - deleting comments when a project is purged (with the project.deleted consumers in the membership read-model item).
