# ADR-016 — Web app shell: session handling, API access and structure
Status: accepted (2026-12-21)

## Context
The first web item covers the app shell, auth pages, project list, requirement form and options gallery. HLD 5 fixes the stack (React, Vite, TanStack Query, Zustand, Feature-Sliced Design). ADR-008 returns the refresh token in the JSON body and rotates it on every use; reusing an old one revokes the session, and the ADR says the client must serialise refreshes. Choices remained on:
- token storage;
- how the browser reaches the API;
- how the UI relates to server-side permissions.

## Decision
- **Tokens:**
  - The access token (5 min) is kept in memory only and refreshed 30 s before it expires.
  - The refresh token is kept in `localStorage`, so a reload or a new tab stays signed in.
  - Refreshes are single-flight within a tab and serialised across tabs with the Web Locks API. The token is re-read inside the lock, so a tab never sends a token that another tab has already rotated.
  - A 401 triggers one refresh and one retry. A failed refresh signs the user out, and a sign-out in one tab reaches the others through the `storage` event.
  - The session is restored once at start-up, outside React, because StrictMode runs effects twice and a refresh token is single-use.
- **Same-origin API.** The SPA calls relative `/v1` URLs. In development Vite proxies them to the gateway, and the image's nginx does the same in deployment. There is no CORS preflight and no third-party origin in `connect-src`.
- **CSP** (`default-src 'self'`, no inline script or style) is set by nginx (NFR-SEC-07), together with `Referrer-Policy: no-referrer`, because verification and reset links carry tokens in the URL. The other security headers are set there too.
- **Permissions in the UI are hints.** Controls follow ROLES.md (Matrix 1b) and the project state, but the services enforce every rule, and the engine decides validity. The UI never computes whether a design is valid; it shows the server's verdict.
- **Idempotency keys:**
  - one per intended action;
  - kept across retries after a network error or 5xx, because the action may already have happened;
  - replaced after a 4xx, a definite refusal.
- **Generation progress** is polled every 1.5 s while a run is queued, within NFR-PERF-07's 2 s. A push over WebSocket arrives with realtime-gateway (Increment 3).
- **Plans in 2D** come from a pure SVG render of the layout document, with the road side at the bottom and every room labelled. The 3D viewer is the next item.
- **Structure:** Feature-Sliced Design layers (`app`, `pages`, `widgets`, `features`, `entities`, `shared`). Imports go only downward.

## Consequences
- **XSS exposure.** A refresh token in `localStorage` can be read by an XSS payload. The strict CSP, the absence of `dangerouslySetInnerHTML` and React's escaping keep that risk low, and rotation with reuse detection limits a stolen token to one use. Moving the refresh token to an httpOnly, SameSite=Strict cookie set by identity-svc remains the planned hardening. It needs a contract change in identity-svc and the gateway.
- **Polling cost.** Each open gallery during a run costs one cheap request per 1.5 s.
- **Testing.** UI tests run in jsdom against a fake gateway, so they check the contracts the UI relies on. The end-to-end integration test (next items) checks them against the real services.
