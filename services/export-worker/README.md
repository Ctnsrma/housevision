# export-worker
Exports of a saved design version (FR-EXP-12..25). Contract: `packages/contracts/openapi/export-worker.yaml`. Decision: ADR-033. Port 4013. PostgreSQL for the metadata and a directory (a Docker volume) for the files, both owned by this service alone.

| Endpoint | | Requirements |
|---|---|---|
| `POST /v1/exports` `{designId, versionId, format, scale?, paper?}` | 202 with the queued export | FR-EXP-13..20, 23..25 |
| `GET /v1/exports?projectId=` | the caller's exports in a project | FR-EXP-20 |
| `GET /v1/exports/{id}` | one of them; when ready, with a fresh 24-hour download link | FR-EXP-21 |
| `GET /v1/exports/{id}/file?expires=&sig=` | the file, as an attachment; no token, the signature is the permission | FR-EXP-21 |

| Format | What | Who (ROLES.md 4.3) | Plan entitlement |
|---|---|---|---|
| `pdf_plan` | one landscape sheet per floor at 1:50, 1:100 or 1:200 on A3 or A4: walls with door and window openings, door swings, room names, sizes and areas, plot dimensions, north arrow, title block | all but viewer | `pdf_plan` |
| `svg_plan` | the same sheets as one SVG in real paper millimetres | all but viewer | `pdf_plan` |
| `pdf_report` | requirements, rooms per floor, rule checks, scores, site analysis (advisory), cost estimate, plans | all but viewer | `pdf_report` |
| `xlsx` | the saved estimate's lines and totals, in rupees | all but viewer | `xlsx` |
| `dxf` | plans in feet, one layer per kind of element (walls, doors, windows, rooms, furniture, electrical, plumbing, annotations) | all but viewer | `dxf` |
| `gltf` | the 3D viewer's model, in metres | all but viewer | `gltf` |
| `json` | the complete layout, validation and metrics | Owner only | `json` |

PNG of the 3D view is made in the browser (the viewer's "Save image (PNG)" button, FR-EXP-12).

Rules worth knowing:
- **The data is gathered when the export is asked for,** with the caller's own token: design-svc (design, version), project-svc (name, region, role, Owner), site-svc (requirement version and site profile, report only), estimation-svc (the newest estimate saved for that version: report and spreadsheet). So every owning service applies its own rules, and the worker needs no credentials. The snapshot is kept in the row until the file is made, then dropped.
- **The file is made in the background** from `export.requested` (published by this service through its outbox) and `export.ready` tells notification-svc, which notifies the requester in the app (FR-EXP-20).
- **Plan formats** are the project Owner's (FR-EXP-23), kept from `subscription.changed` and `plan.updated`; before billing has said anything, `FALLBACK_FORMATS`. PDF and SVG on the Free plan carry a watermark (FR-EXP-24).
- **Every file** states the design version, the export date and that the design is preliminary (FR-EXP-15).
- **Links expire after 24 hours** (`LINK_TTL_HOURS`); asking for the export again gives a fresh one while the file exists. **Files are deleted after 7 days** (`RETAIN_DAYS`, checked every `SWEEP_EVERY_MS`), when the project is moved to the trash, and with the account.
- A user can have `MAX_QUEUED_PER_USER` exports waiting at once (429 beyond).
- The PDF, SVG, DXF, glTF and xlsx writers are in `src/render/`, written for this service with no dependencies. Wall thicknesses and storey heights are the viewer's INDICATIVE values.

Events in: `export.requested`, `subscription.changed`, `plan.updated`, the membership events (ADR-030), `project.deleted`, `user.deletion.requested`. Events out: `export.requested`, `export.ready`.

| Env | Default | |
|---|---|---|
| `DATABASE_URL` | — | required |
| `LINK_SECRET` | — | required, at least 32 characters; signs download links |
| `AMQP_URL` | — | without it exports stay queued |
| `PUBLIC_BASE_URL` | http://localhost:4000 | where download links point (in compose: the web container, which proxies `/v1`) |
| `FILES_DIR` | ./data/exports | |
| `PROJECT_URL` / `SITE_URL` / `DESIGN_URL` / `ESTIMATION_URL` | localhost:4002 / 4003 / 4004 / 4006 | called with the caller's token |
| `JWKS_URL` | http://localhost:4001/.well-known/jwks.json | |
| `LINK_TTL_HOURS` / `RETAIN_DAYS` / `SWEEP_EVERY_MS` / `MAX_QUEUED_PER_USER` | 24 / 7 / 900000 / 5 | |
| `FALLBACK_FORMATS` | png,json | Free's formats before billing-svc has announced plans |

    npm test -w @housevision/export-worker                                   # file writers
    TEST_DATABASE_URL=postgres://... npm test -w @housevision/export-worker  # and the API
