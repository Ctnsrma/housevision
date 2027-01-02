# ADR-040 — Dusk theme across the app, and a landing page with a live 3D house
Status: accepted (2027-01-02).

## Context
The team wanted the interface to look like a high-end construction-company site they pointed to (a YouTube short, "3D Construction Company Website Made with Claude AI"). That site has:
- a full-bleed photo of a building at dusk, under a twilight blue sky;
- a large, light headline with part of it emphasised;
- one big standalone number;
- orange pill buttons ending in a dark round arrow;
- a small wordmark and a pill-shaped navigation bar.

The team chose to apply the look to the whole app, not only a landing page. For the hero image they chose HouseVision's own 3D render over a photo. The app until now had a light, plain theme, and `/` sent everyone to sign in.

## Decision
- **One dusk theme for every page**, in `apps/web/src/app/styles.css`:
  - a fixed twilight gradient behind everything;
  - glass panels (translucent, blurred, with a thin light border);
  - Inter Variable, self-hosted through `@fontsource-variable/inter`, because the CSP allows fonts only from the app's own origin;
  - light-weight display headings;
  - pill buttons: the primary is orange `#ff7a45` with dark text (7.4:1); secondary and ghost buttons are outlined;
  - a pill navigation with the current page in white.
  
  Every existing class is kept, so no component changed its markup.
- **Plans stay on paper.** Floor plans, plan thumbnails, the section picker and the two-factor QR code sit on a light sheet. Inside it, the light theme's colour tokens apply again through scoped CSS variables. Their drawing colours (room fills, rule highlights, comparison marks) were designed and checked for a light background. The QR code also has to stay black on white for phones to scan it. It reads as a lit drawing on a dark desk.
- **A landing page at `/`** for visitors who are not signed in. Signed-in users still go to their projects.
  - The hero is a real HouseVision design: `apps/web/scripts/hero-layout.ts` asks the engine for a 3BHK with parking and a puja room on a 30×50 plot, validates it, and saves it (4 KB). A test checks that it still passes every hard rule.
  - It renders with the app's own `buildModel`, at dusk, with warm lights inside each floor shining through the window openings. It turns slowly, offset to the right of the headline.
  - Three.js loads only on this page, and only when WebGL 2 is available. Otherwise the sky gradient stands alone.
  - The canvas is decorative: `aria-hidden`, no pointer input, and no rotation when the visitor prefers reduced motion.
  - The numbers on the page are the measured ones from ADR-038. The footer repeats the placeholder and advisory notices.
- **Contrast does not depend on the render.** A dark shade sits behind the hero text. The nav pill and the stat card have their own dark glass.
- **The 3D viewer** in the app gets a dusk background and lawn. Its lighting is unchanged, so room colours still match the 2D plan.
- `tests/a11y/audit.mjs` now also checks the landing page (21 page states × 2 widths). `tests/a11y/screens.mjs` takes screenshots of the main pages for review, the report and the viva.

## Consequences
- **Dark interfaces are harder to read for long sessions** than light ones, which is why plans keep their paper. A light/dark switch (`prefers-color-scheme`) is a natural follow-up.
- **Glass effects (`backdrop-filter`) cost GPU time** on weak machines. Browsers without it show the translucent colour alone, which still meets contrast.
- The landing page adds Three.js to the first visit for visitors with WebGL. It is a separate chunk, loaded after the text is on screen.
