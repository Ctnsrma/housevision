# estimation-svc
Cost estimates and price catalogs (FR-EST). Contract: `packages/contracts/openapi/estimation-svc.yaml`. Decisions: ADR-022, ADR-026. Port 4006.

| Area | Endpoints | Requirements |
|---|---|---|
| Price catalogs | `GET/POST /v1/price-catalogs`, `GET /v1/price-catalogs/current?region=`, `GET /v1/price-catalogs/{version}` | FR-EST-06..08, 11; admin matrix |
| Estimates | `GET /v1/projects/{id}/estimates/context?designId=`, `GET/POST /v1/projects/{id}/estimates`, `GET /v1/estimates/{id}` | FR-EST-01..05, 12..25, 27 |
| Generation | `GET /v1/projects/{id}/cost-model?reqVersionId=&floors=` | FR-EST-28 |
| Own prices | `GET /v1/projects/{id}/prices`, `PUT/DELETE /v1/projects/{id}/prices/{itemId}` | FR-EST-10 |

Rules worth knowing:
- **The arithmetic lives in `@housevision/estimation`**, a pure package. The web app runs the same code on the plan on screen, using `/estimates/context`, so the live cost and a saved estimate agree to the paisa for the same layout.
- **An estimate is a snapshot:** one design version, one catalog revision, the inputs, the contingency and every priced line. It is never changed. Estimating again creates a new one (FR-EST-24, 25). `stale` (prices older than 90 days) is worked out when it is read.
- **Inputs come from their owners,** fetched with the caller's token (ADR-003: no service credentials):
  - the version's layout from design-svc;
  - construction type and budget from the requirement version the design was generated from (site-svc);
  - the foundation type, seismic zone and soil from site-svc's advisory foundation suggestion.
  - A project without requirements gets 409.
- **Catalogs** are rows keyed `<region>@<revision>` and are immutable.
  - Lookup goes from the most specific region to the broadest (`IN-PB-LDH`, then `IN-PB`, then `IN`).
  - A Content Admin or Super Admin publishes a new revision. It is refused (422, with each problem listed) if it lacks an item the takeoff needs, a price for any finish a layout can choose, ordered prices, or labour shares that add up to 1.
  - The seeded `IN@1` is a **placeholder** (`placeholder: true`), and every estimate made with it says so.
- **Roles (ROLES.md Matrix 1c):**
  - every member can view costs;
  - Owner, Architect, Designer and Technician can save an estimate, also on an approved project, since pricing changes nothing in the design;
  - Owner and Technician can enter their own prices.
  - Archived and trashed projects are read-only.
- **Membership:** viewing reads this service's own copy of the membership, kept from project-svc events (`replica_members`, `replica_projects`); every change asks project-svc. A member the copy has not heard of yet is asked about; if project-svc is down then, the answer is 503 (ADR-030). A project the caller cannot see is 404, and so are its estimates.

Events: out (outbox) `estimate.ready` with the range and price date; `admin.action` for each catalog revision, with the previous one as before (ADR-023). No consumers yet.

- **Cost model for generation** (FR-EST-28): the catalog, the project's own prices, the construction and foundation inputs for that number of floors, the budget and the default contingency (10%). design-svc asks for it when a generation starts and puts it in the job, so every candidate is priced with the same `estimate()` as a saved estimate. Every member may read it, like the editor's context.
- **Comparing two estimates** (FR-EST-26) needs no endpoint: both snapshots hold every priced line, and the web app runs `compareEstimates` from the package.

Not yet:

```
npm test -w @housevision/estimation-svc      # needs TEST_DATABASE_URL (see tools/test-all.sh)
docker compose -f infra/docker-compose.yml --profile services up --build estimation-svc
```
