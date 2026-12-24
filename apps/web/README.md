# web
The HouseVision single-page app: React 19 + Vite + TypeScript, TanStack Query for server state, Zustand for client state, and Feature-Sliced Design (HLD 5). Decisions: ADR-016 (shell), ADR-017 (3D viewer), ADR-021 (plan editor), ADR-022 (cost), ADR-023 (admin console), ADR-024 (two-factor), ADR-025 (editor, second part), ADR-027 (comments and reviews), ADR-028 (live collaboration).

| Area | Routes | Requirements |
|---|---|---|
| Auth | `/login` (asks for an app or recovery code after the password when two-factor is on), `/register`, `/verify-email?token=`, `/forgot-password`, `/reset-password?token=` | FR-IDN-01..19, 21 |
| Account | `/account` (the header's name links here): turn two-factor on with a QR code drawn in the browser, new recovery codes, turn off | FR-IDN-21, FR-ADM-02 |
| Projects | `/projects` (list, search, new project) | FR-PRJ-01..10 |
| Requirements and site | `/projects/:id` (Requirements tab) | FR-REQ-01..20, 28; FR-SITE-01, 02 |
| Options gallery | `/projects/:id?tab=designs` (generate, progress, cancel, compare, select) | FR-GEN-01..05, 20..29, 33, 34 |
| Design | `/designs/:id`: plan per floor, scores, the engine's checks | FR-GEN-24, 26 |
| Plan editor | `/designs/:id`, **Edit design**: move and resize rooms, slide doors and windows, door, window and staircase types, snapping, ortho mode, dimensions, six layers to show or lock, box select, measure tool, notes, furniture, electrical and plumbing from a library, a typed command line (HELP lists it), undo and redo, materials, live checks, save a version | FR-EDT-09..36, 38..43, 46 |
| Versions | `/designs/:id`, side column: saved versions; compare any two (in words and on the plan) and restore one as an undoable edit | FR-EDT-44, 45 |
| Live | `/designs/:id`: who is viewing (names, roles, colours) and whether changes arrive live; others' selections outlined on the plan with their name; their saved changes appear without a reload; your undo reverses only your changes; edits made while disconnected are kept and saved on top of others' when you are back | FR-COL-14..19 |
| Comments | `/designs/:id`, side column: comments about the floor or one element (the plan selection is offered), numbered pins on the plan that follow their element or are dashed when it was removed, replies, mentions picked from the members, resolve and reopen, filters by status, author and floor | FR-COL-21..25, 27 |
| Review | `/designs/:id`, side column: the Owner submits the plan as it is now (saved as a version) or a saved version and chooses reviewers; each reviewer approves or asks for changes with a comment; the outcome, an Approved badge on the version, and a notice when an edit withdrew the review | FR-COL-28..32 |
| Cost | `/designs/:id`: live cost of the plan on screen, budget check, cost by stage, save an estimate; `/estimates/:id`: every line with its arithmetic, own prices, estimate again; `/estimates/compare?from=&to=`: what changed between two estimates, put down to the design, prices or the contingency setting; suggested materials while editing | FR-EST-05, 09, 10, 12..19, 21..27 |
| Admin console | `/admin` (the header shows it to admins only): overview; rules and prices per region with the changes shown before publishing, restore, CSV price import; account search, deactivate, roles, reset two-factor; audit log with before and after. Sections follow ROLES Matrix 4. An admin whose session has not passed two-factor is sent to `/account` | FR-ADM-02..07, 09, 10, 12, 19, 20 |
| 3D viewer | `/designs/:id`, 3D tab: orbit, six view presets, perspective or orthographic, walk-through at eye level, plan and vertical sections and a cut along any line picked on the plan, a straight-on section view, floors, roof and furniture on or off, room list; 2D fallback without WebGL 2 | FR-EDT-01..06, 08; NFR-COMP-02 |

Layers in `src/`:
- `app`: providers, routes, guards, styles.
- `pages`: one per route.
- `widgets`: header, requirement and site forms, options gallery, `PlanEditor` with `PlanProperties`, `CommandLine` and `ComponentLibrary`, `VersionHistory`, `CommentsPanel`, `ReviewPanel`, `CostPanel`, `MaterialSuggestions`, `Viewer3D` (lazy-loaded).
- `features/auth`: sign-in and account flows.
- `features/live`: the tab's one WebSocket to realtime-gateway (`LiveClient`: hello, token renewal, reconnect and join again) and `useLive`.
- `features/edit-design`: the editing session (apply, queue, save, undo, others' changes applied live, catching up after a rebase), gestures to commands (snapping, shared walls), role rights, plain-language checks. No React in here.
- `entities`: user, project, requirement (form model), design (API hooks, `FloorPlan`, `model3d`: layout to 3D boxes), estimate (API hooks), collab (comment and review hooks, `anchorPoint`), admin (API hooks, `adminAccess`).
- `shared`: API client, session, UI primitives, formatting.

Rules worth knowing:
- **Same-origin API.** The app calls `/v1/...` on its own origin. Vite proxies that path to the gateway in development (`GATEWAY_URL`, default http://localhost:4000), and nginx does so in the image. The WebSocket `/realtime` goes the same way to realtime-gateway (`REALTIME_URL`, default ws://localhost:4009). No CORS is involved.
- **Session (ADR-016):**
  - The access token is kept in memory only. The refresh token is kept in `localStorage`, so a reload stays signed in.
  - Refresh tokens are single-use, so a refresh happens once at a time within a tab (single-flight) and across tabs (Web Locks).
  - A 401 is refreshed once and the request retried once. Signing out in one tab signs out the others.
- **The services decide.** The UI hides controls by role (ROLES.md), but every check is enforced server-side, and the engine decides whether requirements and designs are valid. Money is entered in rupees and sent as integer paise.
- **Idempotency.** Every create sends an `Idempotency-Key`. A retry after a network or server error keeps the key, and a definite refusal (4xx) frees it.
- **Accessibility (WCAG 2.1 AA):**
  - labelled fields with linked hints and errors, a skip link and visible focus;
  - tabs with ARIA roles, keyboard ranking of priorities;
  - progress announced in a live region;
  - floor plans with a text label for every room, not colour alone;
  - the 3D view has keyboard buttons for every camera move and a room list as its text alternative.
- **Editing (ADR-021):**
  - Every change is an engine command, applied at once in the browser and saved in the background, at most one request every 750 ms.
  - The browser evaluates with the same engine and the `context` the service sends. The service's answer replaces it.
  - A refusal or a conflict goes back to the server's layout and says so. A network failure keeps the edits and retries.
  - Keyboard: Tab to a room, door or window, Enter to select, arrows to move by one grid step, Delete, Escape, Ctrl+Z, Ctrl+Y.
- **CSP** in `nginx.conf` allows `'self'` only, with no inline script or style.

Not yet:
- requirement draft autosave (FR-REQ-27);
- minimum room sizes, floor placements and setback override in the form (they are kept when present);
- members and invitations;
- in the editor: several people at once (CRDT, Increment 3); automatic furnishing (FR-EDT-37); clearance checks for furniture.

```
npm run dev -w @housevision/web        # http://localhost:5173, API proxied to GATEWAY_URL
npm test -w @housevision/web           # jsdom: session/client, form model, 3D model, editor, pages against a fake gateway
npm run build -w @housevision/web      # type-check + production bundle
docker compose -f infra/docker-compose.yml --profile services up --build   # everything, web on http://localhost:8080
```
