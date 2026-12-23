# admin-bff
Backend for the admin console (HLD 2 edge). Contract: `packages/contracts/openapi/admin-bff.yaml`. Decision: ADR-023. Port 4007.

| Endpoint | What | Requirements |
|---|---|---|
| `GET /v1/admin/audit?area&targetId&cursor&limit` | Admin actions, newest first, with who did it, why, and the value before and after | FR-ADM-03 |
| `GET /v1/admin/overview` | The console's home: the rules and prices in use per region, and recent actions | FR-ADM-04, 05 |

Rules worth knowing:
- **It changes nothing in other services.** Rules are changed at site-svc, prices at estimation-svc, and accounts at identity-svc, all through the gateway. Each of those services checks the role itself and writes an `admin.action` event in the same transaction as the change, so a change cannot happen without its log entry.
- **The log is permanent.** Entries come only from `admin.action` events, which are deduplicated by event id. A database trigger refuses `UPDATE`, `DELETE` and `TRUNCATE` on `audit_log`, whoever asks.
- **Each admin sees their own duty** (ROLES Matrix 4):
  - Super Admin: everything;
  - Content Admin: rules and prices;
  - Support: accounts;
  - Finance: nothing yet (403), until billing exists.
- **Names** for the "who" come from `user.registered` and `user.updated`, kept in a small directory (a read model). It never reads identity-svc's database.
- **The overview** calls site-svc and estimation-svc with the admin's own token (ADR-003). A section whose service is down comes back `{ unavailable: true }`, and the rest still loads.

Events in: `admin.action`, `user.registered`, `user.updated` (queue `admin-bff.audit`). Events out: none.

```
npm test -w @housevision/admin-bff      # TEST_DATABASE_URL for the database tests (see tools/test-all.sh)
docker compose -f infra/docker-compose.yml --profile services up --build admin-bff
```

| Env | Default | |
|---|---|---|
| `DATABASE_URL` | — | required (`housevision_admin`) |
| `AMQP_URL` | — | without it the log receives nothing; the events wait in the producers' outboxes |
| `JWKS_URL` | `http://localhost:4001/.well-known/jwks.json` | |
| `SITE_URL`, `ESTIMATION_URL` | `:4003`, `:4006` | read by the overview |
