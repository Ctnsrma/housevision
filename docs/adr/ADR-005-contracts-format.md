# ADR-005 — Contract formats and event payload details
Status: accepted (2026-12-20)

## Context
HLD 4 lists events and key data but not exact schemas. `packages/contracts` must be the single source of truth.

## Decision
- Event schemas: JSON Schema 2020-12, one file per `type` and `version`, validated at runtime with Ajv (+ ajv-formats). Producers use `createEvent` (validates before publish); consumers call `validateEvent`.
- Payloads are closed (`additionalProperties: false`) so drift is caught in tests; additive optional fields allowed within a version.
- `occurredAt` must be UTC (`Z`). Money fields are integer paise named `*Paise`; estimates carry `priceDate`.
- Project roles enum: `owner, architect, designer, technician, viewer` (Roles & Permissions Matrix §1.1).
- Additions beyond HLD 4 "key data", to let consumers act without cross-service reads: `projectId` on `generation.requested`, `design.version_saved`, `share_link.revoked`; optional `projectId/designId` on `design.version_approved`; `exportId` on `export.requested`; optional `expiresAt` on `export.ready`; optional `previousRole` on `member.role_changed`; `candidates[]` items = `{candidateId, layout, metrics?}`.
- Export formats: `svg, pdf, gltf, report_pdf`.
- OpenAPI 3.1 YAML, shared components in `openapi/common.yaml`, servers `/v1`.

## Consequences
Schema changes are code-reviewed and tested. Breaking changes require a new version file and consumers supporting both during rollout.
