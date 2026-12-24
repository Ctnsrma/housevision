# ADR-025 — Editor, second part: items, notes, versions, tools and 3D
Status: accepted (2026-12-23)

## Context
The roadmap line covers the rest of FR-EDT:
- version history with restore and compare (44, 45);
- a measure tool (26), notes (28), a typed command line (20), box select (11) and ortho mode (25);
- furniture, electrical and plumbing with a component library (29..33, 36);
- in 3D: walk-through (05), orthographic view (06), and a section along any line (08).

ROLES.md Matrix 2 gives furniture to the Owner and Designer, electrical and plumbing to the Owner and Technician, and notes to everyone but Viewers. ADR-012 and ADR-021 fix that every change is an engine command on the one edit path.

## Decision
- **The layout gains optional parts, still `schemaVersion: 1`.** Each floor may hold `items` (`{id, kind, x, y, rotation}`, centred, a quarter turn at a time) and `notes` (`{id, x, y, text}`). Openings may have a door or window `style`, and a stair room a staircase `style`. A document that does not use them is unchanged, and the engine leaves an empty list out. Older readers ignore the new fields, so no migration is needed.
- **Items belong to a floor, not to a room.** Moving or removing a room leaves its furniture where it stands. Tying furniture to rooms would make every room edit also edit someone else's layer.
- **Items and notes never affect validity.** validate() does not read them; whether a design passes stays a question of rooms and openings (constraint-first). Clearance and fixture checks can come later as soft checks.
- **The component library is a placeholder in the engine** (`components.ts`): ids, names, layer, footprint, height and colour; no prices. Layouts store ids, so every instance follows its type (FR-EDT-33). A type is retired by flag, never deleted.
- **Permissions are checked on what changed, not on the command's name.** `diffLayouts(before, after)` lists every element that changed and its layer. design-svc applies the command, then refuses (403) if any changed layer is not the caller's. This covers:
  - commands that name only an id (`updateItem`, `removeItem`);
  - side effects, such as removing a floor that holds another role's items;
  - restores that touch many layers at once.

  A quick check on the command's type still runs before applying, and the editor runs the same diff to explain a refusal before sending.
- **Restore is a batch of ordinary commands.** `commandsBetween(current, version)` builds them, and the editor sends them as one labelled `batch`. Restoring is therefore validated, saved, logged and undone like any edit, and needs no new endpoint or permission. Rooms are put in place before the entrance moves, and the old rooms go after it, so the inverse also applies cleanly. Saved versions never change.
- **Compare uses the same diff.** It runs in the browser on two fetched versions, or a version and the plan now. It gives a list in words and two plans marked by line style (solid added, dashed removed, dotted changed), not by colour alone.
- **The command line produces commands.** MOVE, MOVETO, DIM, ADD, PLACE, ROTATE, NOTE, RENAME, DEL, DIST, UNDO, REDO and HELP turn into the same engine commands as the mouse. Elements are named as they appear on the plan, so ids stay internal. Rooms with several doors number them ("Door 2 of Kitchen").
- **Measuring, box select and ortho stay in the browser.** They change nothing until they produce a command. A box selection moves as one batch, so it is one undo step.
- **3D:**
  - Orthographic projection swaps the camera and keeps the view.
  - "Look straight at the cut" plus orthographic projection gives a true section view.
  - A cut along any line is a clipping plane through a line that is set by angle and position, or picked with two clicks on a small plan.
  - Walk-through moves at eye level (5.5 ft) from the entrance, with keys or buttons. It hides the floors above the one being walked. Walls do not block movement; that is simpler and still shows the space.

## Consequences
- Existing documents stay valid. A layout written by this version may carry `items` and `notes`, which older code ignores.
- An Architect cannot remove a floor that holds the Designer's furniture until that furniture is moved or removed; the refusal names the layer.
- Furniture sizes are indicative placeholders, like the material catalog. A priced component catalog belongs with estimation-svc.
- Restoring a version that differs in more than 500 steps is refused with a message. Typical houses need far fewer.
- Real-time co-editing (CRDT, Increment 3) will carry the same commands, so none of this needs to change for it.
