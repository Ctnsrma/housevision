# ADR-033 — Exports and sharing: snapshot at request, own file writers, a volume for files, signed links
Status: accepted (2026-12-28).

## Context
Increment 4's last service is export-worker (FR-EXP-12..25): plans at scale, a report, a spreadsheet, CAD and 3D files, and the full design data, made in the background with expiring download links. Share links (FR-EXP-01..11) were built in project-svc in Increment 2 (ADR-010), but nothing showed a guest the design. ADR-019 left the object store open, because MinIO's image could not be pulled in December 2026.

## Decision

### Getting the data
- **The data is gathered when the export is asked for, with the caller's token.** export-worker calls design-svc, project-svc, site-svc and estimation-svc, as estimation-svc already does (ADR-003: no service credentials). Each owning service applies its own visibility rules. There are no cross-service database reads.
- The **role and the Owner come from project-svc** (current, not the local copy), because export permission and the Owner's plan are checked on every request.
- The gathered **snapshot is stored with the export row** until the file is made, then dropped. So the background job never needs a token, and the file matches what the user could see when they asked.
- Exports are made from **saved versions only**. A version never changes (CLAUDE.md), so the file names the version it came from.

### Making the files
- **Background jobs.** The API writes the row and `export.requested` through the outbox. The same service consumes `export.requested`, makes the file, and emits `export.ready`. notification-svc then notifies the requester in the app; email is off by default for this type (FR-EXP-20).
  - Only a queued export is made, so redelivery is harmless.
  - A file that cannot be made is marked failed, not retried.
  - A storage failure is retried by the broker.
- **The PDF, SVG, DXF, glTF and xlsx writers are written for this service** (`services/export-worker/src/render`), with no libraries.
  - Why: the formats needed are small (vector lines, arcs and text in the standard PDF fonts; DXF R12 entities; glTF JSON with an embedded buffer; one stored-zip worksheet), and the network has made installing packages unreliable.
  - The tests check each file's structure: PDF cross-reference offsets, zip CRCs, glTF accessors.
  - The plans were also looked at in a browser.
- **One drawing for every format.** A floor becomes a 2D drawing once: wall pieces with gaps at openings, door swings into the room, window lines, room labels. The SVG and PDF writers draw that same sheet through one small canvas interface, and DXF writes the same geometry.
- **The 3D model is the viewer's own.** `buildModel` moved from the web app into the design engine, so the glTF export matches what the user saw.
- **Scale (FR-EXP-13):** 1:50, 1:100 or 1:200 on A3 or A4 landscape.
  - The default is the largest scale that fits.
  - A scale that does not fit is refused when the export is asked for (422), not after.
- **Every file** states the design version, the export date and the preliminary-use disclaimer (FR-EXP-15). PDF and SVG on the Owner's Free plan carry a watermark, drawn first so the drawing stays readable (FR-EXP-24).
- **PNG of the 3D view is made in the browser** (FR-EXP-12), with a caption band giving the date and the disclaimer. It is not watermarked.

### Permissions and plans
- **Roles** follow ROLES.md 4.3 (FR-EXP-25). Every role but viewer may export plans, the report, the spreadsheet, DXF and glTF. The full design data (JSON) is for the Owner only.
- **Formats** must be in the project Owner's plan (FR-EXP-23).
  - Kept from `subscription.changed` and `plan.updated`, as design-svc keeps its limits (ADR-031). Billing re-announces every plan at start-up.
  - The SVG plan counts as `pdf_plan`.
  - When the plan does not include a format, the answer is 409 `plan-limit`.
- **An export is visible only to the member who asked for it,** and only while they are a member.

### Storage and links
- **Files go in a directory behind a `BlobStore` interface.** In compose that directory is a named volume.
  - The MinIO service is removed from compose: it was never pulled and nothing else needed it.
  - An S3 adapter can replace the directory without changing anything else. That is needed only when the service runs on more than one host.
- **Download links are HMAC-signed** over the export id and expiry. They are served by export-worker through the gateway with no token, like the billing webhook. A link expires 24 hours after it is issued (FR-EXP-21).
  - Opening the export in the app issues a fresh link while the file exists.
  - A bad signature answers 403. An expired link or a deleted file answers 410.
  - Files are always sent as attachments with `nosniff` and a sandboxing CSP, so an SVG never runs in the page.
- **Files are deleted** 7 days after they are made (FR-EXP-22), when the project is moved to the trash, and with the account.

### Share links: the guest view
- **design-svc serves the guest view:** `GET /v1/shared/{token}/design`, public.
  - It asks project-svc whether the link is live (which also counts the view). project-svc's answer now includes the project id, which grants nothing by itself.
  - It then returns the fixed version or the latest approved one.
  - The layout is returned only when the Owner chose to show the 3D model or the plans, and without notes, which may name people (FR-EXP-08).
- The web app's **`/s/:token` page** shows the 3D model and the plans. It is kept out of search engines by `X-Robots-Tag` from the web server and the API, and by a robots meta tag (FR-EXP-09).
- The Owner makes, copies and revokes links on the project's **"Sharing and exports"** tab. A link can be copied only when it is made, because only its hash is kept (ADR-010).

## Consequences
- **Not built yet:**
  - Sharing the estimate and the site analysis with guests: the guest view has no token for estimation-svc or site-svc, so the options are disabled in the UI.
  - Fixed-version links from the UI (the API supports them), password protection (FR-EXP-06, Could) and link previews in messaging apps (FR-EXP-11).
  - A PNG watermark on the Free plan.
- **`export.requested` and `export.ready` changed while still unused.** `export.requested` uses the plan entitlement names for formats and adds `projectId`. `export.ready` names the requester, the project, the format and the file. No producer or consumer existed before, so they stay at v1.
- **One host.** The file directory ties export-worker to one host until the S3 adapter exists. Files made but not recorded (a crash between writing and committing) stay in the directory; they are few and harmless.
