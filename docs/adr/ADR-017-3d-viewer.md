# ADR-017 — 3D viewer: model from the layout document, sections by clipping planes
Status: accepted (2026-12-21)

## Context
The roadmap item is "web: 3D viewer (R3F) rendering a layout doc; orbit, sections". The requirements involved:
- FR-GEN-26: preview candidates in 3D.
- FR-EDT-01..04: an interactive 3D model; orbit, zoom and pan; front, rear, left, right and top presets; show or hide floors.
- FR-EDT-08: a section view.
- NFR-USE-01, 02: accessibility outside the canvas, keyboard use and text alternatives.
- NFR-COMP-02: without WebGL 2, show the 2D view and explain why.
- NFR-PERF-04: a two-floor design loads within 5 s.

The layout document holds rooms as rectangles in feet, plus openings. It has no wall heights, thicknesses or roof, so the viewer has to derive them.

## Decision
- **A pure model, then a thin renderer.**
  - `entities/design/model3d.ts` turns a layout into a list of axis-aligned boxes: wall pieces, floor tiles, stair steps, roof slabs and parapets. It also returns bounds and a text summary.
  - It has no three.js dependency and is unit-tested.
  - `widgets/Viewer3D.tsx` only draws those boxes with one shared unit `BoxGeometry` and one material per colour.
  - Walls come from the engine's own `walls(floor)`, so the 3D view and the engine agree on what a wall is.
- **Indicative dimensions** (`DIMENSIONS`):
  - floor height 10 ft and slab 0.4 ft;
  - exterior walls 0.75 ft and interior walls 0.375 ft;
  - door head 7 ft; window sill 3 ft and head 7 ft;
  - parapet 3 ft.

  The UI says they are indicative. They are not engineering values (structural output is advisory).
- **Geometry rules:**
  - doors cut a hole with a lintel above;
  - windows cut a hole with a sill below and a lintel above;
  - a roof covers whatever has nothing above it;
  - stair steps are drawn only where the stair continues to the floor above.
- **Frame.** Plot x becomes three.js x, plot y (front → rear) becomes −z, and y is up. The road side therefore faces a camera on +z.
- **Sections are one clipping plane** (`sectionPlane`), applied to every material with `clipShadows`. Removed parts then cast no shadow.
  - A plan cut keeps what is below. "Cut floor N" places the plane 4 ft above that floor.
  - A section across keeps the rear part, seen from the front.
  - A section along keeps the left part.
  - A slider moves the cut.
  - Cut faces are not capped: the hollow walls read clearly at this scale, and capping needs stencil passes.
- **Controls:**
  - OrbitControls for mouse and touch. The camera cannot go below the ground.
  - Buttons for the six presets, rotate and zoom, so the view works from the keyboard.
  - Checkboxes to show or hide each floor. A hidden floor's walls, slab, steps and roof go with it.
  - A "Rooms in this model" list as the text alternative.
  - `flat` rendering (no filmic tone mapping), so room colours match the 2D plan.
- **Loading and compatibility:**
  - The viewer is `lazy()`-loaded from the design page's 3D tab, so three.js (about 260 kB gzipped) is only downloaded when someone asks for 3D. The main bundle stays about 106 kB gzipped.
  - three.js r163+ requires WebGL 2. Without it the viewer shows the 2D plan and an explanation (NFR-COMP-02).

## Consequences
- **Rendering scale.** One mesh per box is simple and fast enough for a G+3 house: a few hundred meshes. Instancing per colour is the next step if editing (Increment 2) makes the scene larger or busier.
- **Editing.** The model is rebuilt from the layout on every change. That suits the command-based editor (ADR-012): each command produces a new layout and the view follows.
- **Not covered yet:**
  - perspective/orthographic switching (FR-EDT-06), walk-through (FR-EDT-05) and furniture are not built;
  - sections are axis-aligned, not along an arbitrary user-drawn line (FR-EDT-08 asks for any line; an axis cut is the first step).
- **Testing.** jsdom has no WebGL. Tests cover the model, the presets and the fallback. The rendering itself was checked in headless Chrome (SwiftShader) during development; that check is not part of CI.
