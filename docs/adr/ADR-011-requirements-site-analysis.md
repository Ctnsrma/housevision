# ADR-011 — Requirements, site analysis and rule sets (site-svc)
Status: accepted (2026-12-21)

## Context
site-svc owns requirement versions, the site profile and regional rules (HLD 2, 3). Hard constraints must be decided deterministically (constraint-first). Site and soil output is advisory. HLD 3 lists no membership read model for site-svc.

## Decision
- **Feasibility lives in the design-engine.** `checkRequirement(input, rules, { unit })` in `packages/design-engine` implements FR-REQ-21..25: per-floor area against the buildable area after setbacks, FAR, rooms at minimum sizes, attached bathrooms, floor placements, and a soft budget warning. It returns issues with JSON-pointer field paths and suggested fixes. site-svc only stores and serves the result. design-svc and the generator use the same function and the same rule-set version, so they cannot disagree.
- **Units.** Documents are stored as entered, in feet or metres (FR-REQ-02). The engine works in feet. Messages and figures come back in the document's unit. Money is integer paise.
- **Versions are immutable.** Every save is a new `requirement_versions` row (gap-free per project under an advisory lock). Each row stores the check result and the rule-set version it was checked against.
  - `complete=true` is refused (422) while a hard issue remains (FR-REQ-28) or while `aiPrefilled` lists unconfirmed fields (FR-REQ-31).
  - Incomplete or invalid versions can still be saved, but only complete versions are meant to be generated from.
  - Saving emits `requirement.version_saved` with additive fields `version`, `complete` and `supersedes`. design-svc marks designs from the superseded version outdated (FR-REQ-29).
  - The autosave draft is separate, free-form and mutable (FR-REQ-27). It returns per-field errors (FR-REQ-20).
- **Setback override (FR-REQ-32).** Only an Architect can set or change it, and a justification of at least 10 characters is required. Any editor may keep it unchanged or drop it, since dropping it returns to the stricter regional rules. The version row is the history record: who, when, what and why.
- **Authorization uses a synchronous membership check.** Every request calls project-svc `GET /v1/projects/{id}/membership` with the caller's own token, with a 2 s timeout.
  - A 404 stays a 404. An outage is a 503, so we fail closed.
  - This follows ADR-003 (fresh permissions, no service credentials). It avoids a replica that would lag right after a project is created.
  - The membership response gains `region`, which selects the rule set.
  - Roles follow ROLES.md 2.2: all members read; Owner and Architect edit requirements; Owner, Architect and Technician edit the site.
  - Archived, trashed and approved projects are read-only.
- **Rule sets** are rows keyed `<region>@<revision>` and are immutable. A change is a new revision.
  - Lookup goes from the most specific region prefix to the broadest (`IN-PB-LDH` → `IN-PB` → `IN`), taking the latest revision.
  - They are cached by version in-process, and `GET /v1/rule-sets/{version}` is served `immutable`.
  - The seeded `IN@1` and `IN-PB@1` are **PLACEHOLDERS**: setbacks 5/3/3/3 ft, FAR 1.75, illustrative room minimums and costs. They are flagged `placeholder: true` in every check result until sourced data replaces them.
- **Foundation suggestion (FR-SITE-10..16)** is explainable rules over soil type, safe bearing capacity, groundwater, floors and construction type. It returns isolated, combined, raft or pile with reasons, risks, the IS 1893 seismic zone from the rule set, and a fixed advisory disclaimer on every result.
  - Unknown values use conservative regional defaults and are labelled `source: default, assumed: true`. Any assumption recommends a soil test.
  - Load-bearing walls map to "combined" (strip footings), because the FR list has no strip type.
- **TBD-4** (floor cap) stays open: 1–4 floors are accepted as in FR-REQ-05.

## Consequences
- Every site-svc request costs one call to project-svc. If this becomes hot, a short-lived (seconds) membership cache can be added for reads only.
- project-svc does not yet move a project to `requirements_complete`. A consumer of `requirement.version_saved` (`complete: true`) in project-svc is a follow-up.
- Soil values extracted from uploaded reports (FR-SITE-08) arrive later through ai-svc. The API already accepts `source: report`.
- FR-SITE-03 (north from the map) and the Vastu, sun and daylight items (FR-SITE-17..26) depend on the layout and belong to the engine and web increments.
