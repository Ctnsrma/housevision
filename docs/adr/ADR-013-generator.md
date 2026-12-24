# ADR-013 — Seeded NSGA-II layout generator
Status: accepted (2026-12-21); the budget objective is superseded by ADR-026 when a cost model is available

## Context
FR-GEN-07..34 ask for 3–5 valid, meaningfully different candidate layouts. The candidates are scored on space, cost, light and (optionally) Vastu, weighted by the user's priority ranking. Generation must be reproducible from a seed (FR-GEN-31), explain itself when it fails (FR-GEN-33/34), and finish within 60 s at p95 (NFR-PERF-07).

The constraint-first principle sets one rule: the generator **proposes** layouts and `validate()` **decides** whether they are valid. No candidate is returned unless `validate(layout).valid === true`.

## Decision
- **Search:** NSGA-II (`nsga2.ts`):
  - constraint-domination: a feasible design beats any infeasible one, and among infeasible designs the smaller total violation wins;
  - SBX crossover and polynomial mutation on a real-valued genome in [0,1];
  - a mulberry32 PRNG. There is no `Math.random`, no clock and no I/O, so the same request plus seed gives byte-identical output.
  - The search runs in **islands** (default 3). Each island has its own seed, derived from the request seed, and the generation budget is split between them. Islands bring diversity cheaply.
- **Genome → layout decoder** (`generator.ts`). The genome holds 6 global genes plus 5 genes per room slot (floor, band, order, size, window).
  - The building is a **corridor-and-band plan** on the buildable envelope.
    - The corridor runs away from the road side.
    - There are bands on both sides when the envelope is wide enough. Otherwise there is one band with a corridor, or **chain mode** on narrow plots: no corridor, and rooms reached through each other, with the PASS_THROUGH soft check penalising that.
  - Room lengths are snapped to a 0.5 ft grid, with a minimum of 4 ft so a door always fits. Corner points are rounded, so neighbouring rooms share edges exactly.
  - Upper floors may be shorter. The space left over becomes a road-end terrace.
  - **Load-bearing:** upper floors keep the ground-floor length, and their cuts are matched to the walls below by a small dynamic programme (FR-GEN-13).
  - The decoder writes doors, windows, the stair (same position on every floor, FR-GEN-12) and attached-bath doors itself. Every decoded genome is a schema-valid Layout v1 document, whether or not it is a valid design.
- **The programme** comes from the requirement: living or living+dining, kitchen on the ground floor, bedrooms, bathrooms (the first k attached through `Room.attachedTo`), extras and parking.
  - Ground-only room types and user floor placements become fixed floors.
- **Validation added to the engine** (also used by the editor):
  - PASS_THROUGH (soft);
  - STAIR_ALIGNMENT, ATTACHED_BATHROOM, ENTRANCE_NOT_ON_ROAD, PARKING_FLOOR, PARKING_ACCESS, PLACEMENT, WALL_NOT_SUPPORTED.
  - Checks that need context are switched on by `ValidateOptions { roadSides, loadBearing, floorPlacements }`, so existing callers are unchanged.
- **Objectives** (each 0..1):
  - **budget:** wall length per unit of floor area, with exterior walls weighted ×1.5;
  - **space:** aspect, size fit, circulation and adjacency, discounted for filler rooms and pass-throughs;
  - **light:** summer and winter daylight;
  - **vastu:** `vastu.ts`, zone rules with a reason and a suggestion for each check.
  - Priority ranks map to weights 0.4/0.3/0.2/0.1, renormalised when Vastu is off (FR-GEN-19).
- **Selection** (FR-GEN-20..23):
  - Every feasible genome seen goes into an archive. Candidates are built lazily, in this order:
    1. the **best match** by weighted score;
    2. the leader of each objective (`budget-focused`, …);
    3. `alternative`.
  - Each new pick must be at least `minDistance` (0.12) away from the picks so far, measured by mean normalised room-centroid distance. The threshold relaxes to /2 and then /4 only if fewer than 3 qualify.
  - An invalid design is never added to make up the count.
- **Failure** (FR-GEN-33/34):
  - `checkRequirement` runs first, and an infeasible requirement returns no candidates with its reasons.
  - Otherwise the violation codes seen during the search are tallied and returned, ranked, as plain-language reasons when fewer than 3 candidates are found.
- **Provenance** (FR-GEN-32): the result carries `generatorVersion` (1.0.0), the seed, the effective settings and the weights.
- **Progress and cancellation** (FR-GEN-03/04): `onProgress` and `shouldCancel` hooks are called once per generation. Cancelling returns the candidates found so far, with `cancelled: true`.

## Placeholders (replace with data)
- The typical room areas (`TYPICAL_AREA`), the default adjacency matrix and the Vastu rule table are illustrative. They need review by the team's domain expert.
- The setback defaults are still 5/3/3/3 ft.

## Consequences
- Default settings (48 × 60, 3 islands) give 4–5 valid candidates in about 1 s on the six test fixtures:
  - 2BHK;
  - 3BHK on two floors;
  - load-bearing;
  - a corner plot with rotated north;
  - 4BHK on three floors;
  - an 18 ft wide plot.
  This leaves plenty of headroom under NFR-PERF-07. The worker (next roadmap item) runs it off the request path.
- Only rectangular, corridor-and-band plans are produced. Courtyard and L-shaped plans would need a new decoder, recorded as a new generator version.
- Changing the decoder or the scores changes the output for a given seed. Bump `GENERATOR_VERSION` whenever that happens, so stored designs stay explainable.
- FR-GEN-30 (lock rooms and regenerate) is not implemented yet. It would fix the genes of locked slots.
