# Accessibility audit (ADR-037)

`audit.mjs` checks the web app in Google Chrome against the Compose demo stack. It covers 21 page states, the landing page, every route, a failed sign-in and the empty registration form, each at 1280 px and at 320 px. On every page state it checks:

- axe-core's WCAG 2.0/2.1 A and AA rules, with the 3D canvas excluded (NFR-USE-01);
- a Tab walk: signed-in pages start with the skip link, every stop shows focus, and controls can be reached;
- at 320 px, that nothing scrolls sideways (WCAG 1.4.10). The report names the elements that stick out.

```sh
docker compose -p housevision-demo --env-file infra/demo.env -f infra/docker-compose.yml --profile services up -d --wait
node tests/a11y/audit.mjs
```

Environment variables:

| Variable | Use |
|---|---|
| `BASE` | Web app address, default `http://localhost:18080` |
| `MAIL` | Mailpit API, default `http://localhost:18025` |
| `A11Y_CHANNEL` | Browser: `chrome` (default) or `msedge`. No browser is downloaded. |
| `HEADED=1` | Show the browser while the audit runs |
| `A11Y_DEBUG=1` | Print every page's Tab stops |

Exit codes: 0 when there are no findings, 1 when there are findings (grouped and listed, worst first), and 2 when the audit itself failed.

`test/checks.test.ts` runs in `npm test`. It covers the keyboard and report logic, and checks that every route in the app is in `pages()`. When you add a route, add it to `pages()`.

The results and the manual checklist are in `docs/accessibility/ACCESSIBILITY-AUDIT.md`.

`screens.mjs <out dir> [--phone]` takes screenshots of the main pages (landing, sign-in, projects, design, estimate and more) against the demo stack, for review, the report and the viva (ADR-040). It is not a test.
