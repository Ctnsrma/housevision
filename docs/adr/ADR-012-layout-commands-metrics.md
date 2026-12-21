# ADR-012 — Layout document, edit commands, undo and metrics
Status: accepted (2026-12-21)

## Context
One edit path (CLAUDE.md, FR-EDT-18) must serve the editor, the command line, the AI assistant, collaborators and the version history. The first layout types stored openings as `fromRoom`/`toRoom` references. Those go stale as soon as a room moves, and they do not say where a door is.

## Decision
- **Layout document v1** (`schemaVersion: 1`, JSON schema `packages/contracts/schemas/layout.v1.json`).
  - Units are feet, in the plot frame: x across the width, y from the front (road side) to the rear. True north is `northDeg` clockwise from +y, matching site-svc.
  - Rooms are axis-aligned rectangles. Irregular plots are out of scope (FR-REQ-33).
- **Openings live in a wall:** `{ room, side, offset, width }`.
  - What a door or window connects to is **derived from geometry**: the room across that wall piece, or `outside`. Moving a room can never leave a stale connection.
  - Walls are derived as well: shared pieces are interior walls and the rest are exterior. There is no separate wall entity in v1. Thickness and materials come with the editor and estimation items.
- **Commands** are plain JSON (`contracts/schemas/command.v1.json`):
  - rooms: `addRoom`, `removeRoom`, `moveRoom`, `resizeRoom`, `updateRoom`;
  - openings: `addOpening`, `updateOpening`, `removeOpening`;
  - floors and entrance: `addFloor`, `removeFloor`, `setEntrance`;
  - grouping: `batch`.
  - `apply` is pure and returns the new layout plus an **exact inverse**, which holds absolute old values. Applying a command and then its inverse restores the document byte for byte; a seeded property test checks this over random sequences.
  - `batch` is all-or-nothing, for AI-assistant changes and multi-step tools.
  - `apply` rejects only malformed commands (unknown ids, duplicate ids, non-finite or non-positive sizes). **Design rules stay in `validate()`**, so drafts may be invalid (FR-EDT-40).
- **History is per actor** (FR-EDT-19 rationale).
  - Undo applies the inverse of the caller's own latest entry. Because inverses are absolute, other people's later edits are kept.
  - If the target was removed or changed so the inverse cannot apply, undo reports `conflict` and drops the entry rather than guessing.
  - At least 100 entries are kept per actor.
  - The same entries are what design-svc will store as the command log.
- **New checks in `validate()`:**
  - Hard:
    - opening geometry (on one wall piece, inside the wall, no overlaps);
    - an exterior door into the entrance room;
    - an exterior window in every habitable room (FR-GEN-14, FR-SITE-24).
  - Soft: a window opening into another room.
- **Metrics** run from 0 to 1, with 1 best. They are deterministic and cheap enough to run after every edit (FR-EDT-41). The formulas are simple on purpose and documented in `metrics.ts`:
  - compactness = filled area ÷ bounding box per floor;
  - circulation = mean of (1 − corridor share ÷ 25%) and (1 − (mean door depth − 1) ÷ 4);
  - adjacency = satisfied preference weight ÷ applicable weight. The default preference table is a **placeholder** to tune with the team;
  - daylight is computed per habitable room and season: Σ(window area × orientation factor) ÷ (10% of floor area), capped at 1. The orientation factors suit north India (winter favours south, summer favours north). It is **indicative**, not a lighting simulation.

## Consequences
- No layout documents existed yet, so the type change needed no migration. Future changes bump `schemaVersion`.
- Stair alignment across floors (FR-GEN-12), wall stacking for load-bearing construction (FR-GEN-13), attached-bathroom rules (FR-GEN-15) and Vastu scoring belong to the generator item. They will be added as further checks and metrics.
- Snapping, ortho mode and the typed command line (FR-EDT-20..25) are editor (web) concerns. They produce these same commands.
