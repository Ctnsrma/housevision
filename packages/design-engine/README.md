# @housevision/design-engine
The one definition of "valid" (ADR-002). It is used by the browser editor, design-svc, generation-worker and site-svc. It is deterministic and has no I/O. Decisions: ADR-011 (requirements), ADR-012 (layout, commands, metrics), ADR-013 (generator).

| Module | What | Requirements |
|---|---|---|
| `types.ts` | Layout document v1, in feet, using the plot frame (front = y 0). Schema: `packages/contracts/schemas/layout.v1.json` | — |
| `geometry.ts` | Wall segments, derived door/window targets, wall list for rendering, compass bearing of a wall, door graph | FR-EDT-07, 09 |
| `validate.ts` | Hard and soft checks: envelope, overlap, FAR, minimum area, opening geometry, reachability, entrance door, exterior windows, stacking, pass-throughs, stair alignment, attached baths, road access, parking, placements, load-bearing walls (`ValidateOptions`) | FR-GEN-07..17, FR-EDT-38, 39 |
| `commands.ts` | `apply(layout, command)` returns `{ layout, inverse }`. Pure, with exact inverses and atomic `batch`. Rooms, openings, floors, finishes, items, notes and component types. Schema: `contracts/schemas/command.v1.json` | FR-EDT-13..18, 28, 31, 32, 36 |
| `diff.ts` | `diffLayouts(a, b)` element by element with the layer each change belongs to; `changedLayers`; `commandsBetween(a, b)`, the commands that turn one layout into the other (restore) | FR-EDT-44, 45; ROLES.md Matrix 2 |
| `components.ts` | Component library: furniture, electrical and plumbing items with footprints, and door, window and staircase types. Placeholder sizes, no prices; ids are stored in layouts | FR-EDT-29..33, 36; ADR-025 |
| `history.ts` | Per-actor undo/redo (at least 100 actions). Conflicts are reported, never guessed | FR-EDT-19 |
| `metrics.ts` | Compactness, circulation, adjacency and summer/winter daylight scores, each 0..1 | FR-GEN-18, FR-EDT-41, FR-SITE-23 |
| `requirements.ts` | Requirement feasibility (`checkRequirement`); `toFeet` converts a requirement entered in metres | FR-REQ-21..25 |
| `nsga2.ts` | Seeded NSGA-II: constraint-domination, crowding distance, SBX, polynomial mutation, mulberry32 PRNG | FR-GEN-31 |
| `vastu.ts` | Vastu zone checks, each with a reason and suggestion (placeholder rules) | FR-GEN-18 |
| `generator.ts` | `generate(request)` returns 3–5 valid, diverse, labelled candidates with score breakdowns, or an explanation. `designChecks(request)` gives the rules and options a design from that request is checked with | FR-GEN-03, 04, 07..24, 31..34 |
| `evaluate.ts` | `evaluate(layout, context)`: checks, scores and metrics after an edit. The editor and design-svc run the same call (ADR-021) | FR-EDT-38, 41 |
| `materials.ts` | Finish catalog: names and colours only, a placeholder until estimation-svc owns prices. Ids are stored in layouts, so keep them stable | FR-EDT-34 |

```ts
import { apply, validate, metrics, History, generate } from '@housevision/design-engine';
const h = new History();
const { layout } = h.execute(doc, { type: 'moveRoom', roomId: 'bed1', x: 17, y: 6 }, userId);
validate(layout, rules);   // drafts may be invalid; approval needs valid === true
metrics(layout).daylight;  // indicative scores
h.undo(layout, userId);    // { status: 'done' | 'empty' | 'conflict', ... }

const run = generate({ requirement, rules, site: { northDeg, roadSides: ['front'] },
  preferences: { priorities: ['budget', 'space', 'light', 'vastu'], vastu: true }, seed: 42 });
run.candidates; // [{ focus, bestMatch, layout, scores, ... }], every one valid
```

Coordinates: `x` runs across the plot width, `y` from the front (road side) to the rear. True north is `northDeg` clockwise from +y. Room walls are named `front`, `rear`, `left` and `right`, like the plot edges.
