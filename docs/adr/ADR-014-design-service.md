# ADR-014 — design-svc: generation jobs, layout storage and the edit path
Status: accepted (2026-12-21)

## Context
HLD 7 sends generation through design-svc to generation-worker and back. HLD 3 and ADR-004 split a design between MongoDB (layout documents) and PostgreSQL (index; PG is the truth). ADR-012 fixed the command model, and ADR-013 the generator. Four questions remained:
- what the job carries;
- how results are trusted;
- where the working layout lives;
- how concurrent edits are handled.

## Decision
- **The job carries the whole engine input.**
  - design-svc reads the requirement version, the site profile and the rule set from site-svc, forwarding the caller's token. It then puts the feet-converted `GenerationRequest` (minus the seed) into `generation.requested.input`.
  - The worker needs no other service and no user token, and a stored request replays exactly.
  - The payload fields were added as optional, which is additive within v1. The result events gained scores, labels, provenance and an explanation the same way.
  - The unit conversion moved into the engine (`toFeet`), so site-svc and design-svc share it.
- **Generation needs a complete requirement version** (FR-GEN-01).
  - A missing site profile falls back to north along +y with the road at the front. This is recorded in the request's `assumptions` and shown to the user rather than refused.
  - Placeholder rule sets are noted the same way.
- **Run limits:**
  - one queued run per project, using a per-project advisory lock;
  - a daily cap per project from config, a placeholder for plan entitlements (FR-GEN-06, FR-BIL-03);
  - a run with no answer after a timeout is marked failed, so a lost job never wedges a project.
  - Cancelling marks the run, and late results are discarded. The worker will check the status in its own item.
- **Results are re-checked.**
  - `generation.completed` is applied in the dedupe transaction.
  - Each candidate is checked against `layout.v1.json` and then by `validate()`, using `designChecks(input)` from the engine: the same rules and options the generator used. Anything invalid is dropped and logged.
  - Design and version ids are derived (SHA-1, v5 layout) from the run and candidate, so a redelivery rewrites the same MongoDB documents instead of leaving orphans.
- **The working layout** (head) is one MongoDB document per design: layout, `revision`, last validation, and the last 200 commands with their inverses.
  - A command is a single atomic update conditioned on `revision` (compare-and-set). This needs no Mongo transactions or replica set.
  - A stale `baseRevision` gets 409 with the current revision.
  - The PG `designs.valid` flag is an index, updated only forward (`head_revision < new`).
- **Undo is a command.** The response carries the exact inverse, and the client's per-actor History (ADR-012) sends it back through the same path. No server undo stack is needed.
- **Layer permissions** (ROLES.md Matrix 2) are enforced on the server per command, through batches. Rooms, stairs, floors and openings belong to the Owner and Architect. Other layers arrive with their commands.
- **Versions are immutable snapshots:**
  - the MongoDB document is written first;
  - then one PG transaction numbers the version, stores `valid` and the hard-violation count, and enqueues `design.version_saved`.
  - A crash in between leaves an orphan document for the cleanup job (HLD 3).
  - Generated designs start at version 1 (`source: generated`).
- **Outdated designs:** design-svc keeps the latest requirement version per project from `requirement.version_saved`, ignoring older ones that arrive out of order. Designs from older versions are marked `outdated`.
- **Membership** is checked synchronously with project-svc, as in ADR-011. The client moved to `@housevision/shared` and is reused by site-svc. Read models stay with the ADR-003 item.

## Consequences
- The worker is a pure function of the job, which makes it easy to scale and test. The tests here run the real engine as the worker.
- Jobs are a few kilobytes larger. That is acceptable.
- The head log is bounded. Long-term history lives in versions.
- Selecting a design does not yet emit an event. Project status "Design Selected" (FR-PRJ-11) needs a `design.selected` event in a later contract change.
- Restoring a version (Matrix 1b) and FR-GEN-30 room locking are open.
