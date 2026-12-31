# ADR-037 — Accessibility audit: axe-core and keyboard checks in a real browser, in CI; token refresh limited apart from sign-in
Status: accepted (2026-12-31).

## Context
These NFRs apply:
- NFR-USE-01: WCAG 2.1 AA everywhere outside the 3D canvas.
- NFR-USE-02: core editor actions possible by keyboard.
- NFR-USE-03: viewing possible on a 360 px phone.

The web tests run in jsdom. jsdom has no layout, so it cannot check colour contrast, reflow or where focus really goes.

## Decision
- **`tests/a11y/audit.mjs` runs in Google Chrome** through `playwright-core`, against the demo stack. It visits every route in 20 page states, including a failed sign-in and the empty registration form, at 1280 px and 320 px. 320 px is WCAG 1.4.10's width and covers NFR-USE-03's 360. On each page state it runs:
  - axe-core's WCAG 2.0/2.1 A and AA rules, with the canvas excluded;
  - a Tab walk: the first stop is the skip link on signed-in pages, focus is visible at each stop, and a page with controls can be reached;
  - a sideways-scroll check at 320 px, which names the elements that stick out.
- **No browser download.** The installed Chrome (or Edge) is used. CI's ubuntu runners have Chrome. The audit's browser bypasses the app's CSP only to load axe.
- **It runs in the CI demo-stack job** after the security probes (about 1.5 minutes). Any violation fails the build. Its pure checks are unit-tested in `npm test`.
- **Token refresh gets its own rate limits.** The audit found that an Owner was signed out mid-session. Each page load refreshes the access token, refreshes counted toward the per-IP sign-in limit (20 a minute, NFR-SEC-09), and the app took the 429 as "signed out". The fix has two parts:
  - **Gateway.** `POST /v1/auth/refresh` is limited to 10 a minute per refresh token and 300 a minute per address. A refresh token is 256 random bits, single use, and reuse ends the session (ADR-006), so the per-IP sign-in limit protected nothing there. Login, registration and password reset keep that limit.
  - **Web app.** On load, a 429, a 5xx or a dropped connection is retried up to three times, waiting as `Retry-After` says (at most 30 s). The "Signing in" spinner stays up meanwhile. Only a rejected token (401/400) ends the session.

## Consequences
- A change that breaks contrast, labelling, focus or the phone layout fails CI on the page where it happens.
- axe finds about a third of WCAG problems. The rest are recorded in `docs/accessibility/ACCESSIBILITY-AUDIT.md`, either as checked by reading the code or as still open: a screen-reader pass, page titles, and text spacing.
- Users behind a shared address, such as a college network, can reload freely. Guessing sign-ins from one address is still limited to 20 a minute.
