# ADR-021 — Web plan editor
Status: accepted (2026-12-21)

## Context
FR-EDT asks for direct editing of the plan with instant checks, undo and autosave. ADR-012 already fixes how a design changes: validated, reversible commands. The editor has to feel immediate without becoming a second place that decides what is valid.

## Decision
- **The browser runs the same engine.** `GET /v1/designs/{id}` returns `context`: the rules, options, weights and parking area the design is judged by. The editor calls `evaluate(layout, context)` after each edit. design-svc runs the same function on save, and only its answer is stored.
- **One editing session per open design** (`features/edit-design/session.ts`). It applies a command at once, queues it and saves in the background. The plan, 3D view, scores and checks all read the session's layout.
- **Edits are saved in batches.** One request is in flight at a time, at most one every 750 ms, because the gateway allows 100 requests a minute per user. Edits made while waiting go out together as one `batch`.
- **The service has the last word.** Network errors, 429 and 5xx keep the edits and retry. Any refusal or a 409 reloads the server's layout, clears the undo history and tells the user. Merging concurrent edits is the CRDT item in Increment 3.
- **A gesture is one command.** Dragging shows a preview, and letting go applies it, so one drag is one undo step.
- **Shared walls move together by default.** Rooms are separate rectangles, so moving one side alone would leave a gap or an overlap. The option can be turned off.
- **Finishes are part of the layout** (`setFinish`): a floor material per room, and one each for outside walls, inside walls and the roof. They are a separate permission layer, so a Designer can change them (ROLES.md Matrix 2).
- **The material catalog is a placeholder** in the engine: names and colours, no prices. estimation-svc will own the priced catalog. The ids are stored in layouts, so they must stay stable.
- **SVG, no canvas library.** Rooms and openings are focusable elements with names, so the keyboard and screen readers work on the plan itself.

## Consequences
- Drafts may break rules while editing (FR-EDT-40). The checks list says so in plain words, and approval still requires a valid version.
- Undo covers 200 steps and is lost on reload. Saved versions are the lasting record.
- If a rule changes in design-svc without a web release, the instant result can differ from the saved one for a moment. The saved one replaces it.
- After a conflict, the edits that were not yet saved are lost, and the user is told.
