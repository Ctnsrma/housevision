# Security probes (ADR-036)

Live checks against the Compose demo stack, through the web app's nginx as a browser would call it. They keep to the production rate limits, so no load overlay is needed.

| Script | What it checks | Time |
|---|---|---|
| `idor.mjs` | An Owner builds one of everything. A signed-in stranger then calls every contract operation that has an id in its path, with the Owner's ids. Every call must get 403/404 without the Owner's data, and afterwards nothing may have changed. | ~2 min |
| `roles.mjs` | Every cell of `docs/requirements/ROLES.md` Matrix 1 and Matrix 2, for owner, architect, designer, technician and viewer. Allowed calls must succeed and refused ones must answer 403/404. | ~3 min |
| `test/coverage.test.ts` | Offline, in `npm test`: every contract operation with an id in its path is either probed or listed in `EXCLUDED` with a reason. | <1 s |

```sh
docker compose -p housevision-demo --env-file infra/demo.env -f infra/docker-compose.yml --profile services up -d --wait
node tests/security/idor.mjs
node tests/security/roles.mjs
```

Exit codes: 0 means no findings, 1 means findings (listed at the end of the output), 2 means the probe itself failed.

Environment variables:
- `BASE`: the web app, default `http://localhost:18080`.
- `MAIL`: the Mailpit API, default `http://localhost:18025`. It is used to read verification and invitation emails.

**Adding an API operation:** add a line to `probes()` in `idor.mjs`, or an entry in `EXCLUDED` saying why a stranger's call needs no check. If the operation is a role-gated action, also add a row to `matrix()` in `roles.mjs`.

**Never point these at production:** they create accounts, projects and sandbox payments.
