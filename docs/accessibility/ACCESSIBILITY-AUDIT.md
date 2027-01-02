# Accessibility audit — WCAG 2.1 AA (NFR-USE-01, 02, 03)

Date: 2026-12-31. Scope: every page of the web app, outside the 3D canvas (NFR-USE-01). For the canvas, the 2D plan and the text summaries are the alternative (NFR-USE-02, ADR-017).
Method: `tests/a11y/audit.mjs` (ADR-037) runs in Google Chrome against the demo stack. It checks 21 page states (20 until the landing page of ADR-040), each at 1280 px and at 320 px:
- **axe-core**, with the WCAG 2.0/2.1 A and AA rules, including colour contrast.
- **A Tab walk on every page**: the first stop is the skip link, focus is visible at every stop, and every page with controls can be reached by keyboard.
- **A reflow check**: nothing scrolls sideways at 320 px.

What a tool cannot judge was checked by reading the code (below).

## Result

The final run found 0 violations in all 40 page states, and 0 keyboard and reflow problems. The audit runs in CI on every push.

| # | Finding | WCAG | Fix |
|---|---|---|---|
| A1 | The header's notification link was named "Notifications, 3 unread" (from `aria-label`), but showed "Notifications 3". Speech-input users say what they see. | 2.5.3 Label in name | The visible text is the name, plus a visually hidden "unread". |
| A2 | "Mark read" buttons were named `Mark "<title>" as read`. | 2.5.3 | Named "Mark read: <title>". |
| A3 | At phone width, the header (brand, nav, user menu) did not wrap and the page scrolled sideways by 174 px. | 1.4.10 Reflow | The header wraps below 640 px. |
| A4 | Below 900 px, one-column grids used `1fr`, which a wide table can stretch past the screen (estimate page). | 1.4.10 | `minmax(0, 1fr)`: tables scroll inside their own box. |
| A5 | At 320 px, the project tabs, the cost-by-stage rows and the paper/scale fields in the export panel were too wide. | 1.4.10 | They wrap or stack below 480 px. Fields are capped at their column's width. |
| A6 | **Found by the audit, not an accessibility rule: an Owner was sent to the sign-in page while signed in.** Each page load refreshes the access token. Refreshes counted toward the 20-a-minute per-IP sign-in limit, and the app treated the resulting 429 as "signed out". Many users behind one address (a college network) would hit the same thing. | 3.3 / 2.2 (unexpected loss of context) | Refreshes have their own limits: 10 a minute per token, 300 per address (ADR-037). On load, the app retries a rate limit, server error or dropped connection, waiting as `Retry-After` says. Only a rejected token signs the user out. |

## Checked by reading the code

| WCAG | How the app meets it |
|---|---|
| 1.1.1 Non-text content | The 3D viewer has a caption. Plans list their rooms as text. Icon-only buttons (rotate, zoom, move up/down) have names. Decorative SVG bars are `aria-hidden`. |
| 1.3.1 Info and relationships | Every field has a `<label>` (`Field`). Hints and errors are tied to the field with `aria-describedby` and `aria-invalid`. Tables use `th` with `scope` and captions. Pages use `header`, `nav` and `main` landmarks. |
| 1.4.1 Use of colour | Constraint problems in the editor are announced in the element's name (", has a problem") and listed as text, not shown by colour alone. |
| 1.4.11 Non-text contrast | Input borders `#8a96a3` on white are 3.0:1. The focus outline uses the brand colour. |
| 2.1.1 Keyboard, NFR-USE-02 | The plan editor works by keyboard (tests in `plan-editor*.test.tsx`): rooms and items are focusable buttons; arrows move them; Enter and Space select; Delete removes; R rotates; letter keys choose tools; Escape cancels. The 3D viewer has buttons for rotate and zoom. |
| 2.2.1 Timing | No time limits for users. Access tokens refresh silently, ahead of expiry. |
| 2.3.1 Flashes | Nothing flashes. |
| 2.4.1 Bypass blocks | "Skip to content" is the first Tab stop on every signed-in page (checked by the audit). Guest pages have no repeated header to skip. |
| 2.4.2 Page titled | `HouseVision`. Open: page-specific titles (below). |
| 3.1.1 Language | `<html lang="en">`. |
| 3.3.1, 3.3.3 Error identification and suggestion | Errors say what happened and how to fix it (NFR-USE-06). The audit covers the failed sign-in and the empty registration form. |
| 4.1.3 Status messages | Loading and progress use `role="status"`. Errors use `role="alert"`. |

## Open

- **Screen-reader pass.** The team should go through the main flow (register → requirements → designs → editor → estimate → share) with NVDA on Windows and TalkBack on Android. A tool cannot judge whether announcements make sense.
- **Page titles (2.4.2).** Every page is titled "HouseVision". Each page should set its own title, for example "Estimate — Accessible house — HouseVision".
- **Text spacing (1.4.12).** Not checked automatically. Spot-check with a text-spacing bookmarklet.
- **Hindi (NFR-USE-05, Could).** Not built. It would need `lang="hi"` on translated text.

## How to rerun

```sh
docker compose -p housevision-demo --env-file infra/demo.env -f infra/docker-compose.yml --profile services up -d --wait
node tests/a11y/audit.mjs     # about 1.5 minutes; uses the installed Google Chrome (A11Y_CHANNEL=msedge for Edge)
```
