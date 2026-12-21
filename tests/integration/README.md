# integration-tests
The Increment 1 flow end to end, against the real services: register → verify email → sign in → project → requirements and site → generate → view the options → select one. Decisions: ADR-018.

What a run does:
- **Fresh state.** It drops and recreates its own databases (`hv_it_identity`, `hv_it_project`, `hv_it_site`, `hv_it_design`) in the test PostgreSQL server and the `hv_it_design` Mongo database. It also empties the services' durable queues on the test broker.
- **Real processes.** It starts identity-svc, project-svc, site-svc, design-svc, generation-worker and the api-gateway, each from its own `src/main.ts` on a free port. Migrations, outbox relays, consumers and service-to-service calls run as in deployment.
- **Real email.** An in-test SMTP sink receives the services' mail, so the test follows the verification link a user would click.
- **Gateway only.** Every request goes through the api-gateway, as the web app's do.
- **The view.** It builds the web app's 3D model (`apps/web/src/entities/design/model3d.ts`) from the stored layout.
- **Isolation.** It checks that a second user can see none of the project, and that an anonymous request is refused.
- **Clean-up.** When it finishes, it stops the services and deletes the queues.

It needs the same variables as the other suites and is skipped without them:

```
TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/hv_test \
TEST_AMQP_URL=amqp://guest:guest@localhost:55672 \
TEST_MONGO_URL=mongodb://localhost:57017 \
TEST_REDIS_URL=redis://localhost:56379 \
npm test -w @housevision/integration-tests
```

- The PostgreSQL user must be allowed to create databases.
- `TEST_REDIS_URL` is optional. Without it, the gateway keeps its rate limits in memory.
- A run takes about 30 s: about 20 s to start the services, then the flow.
- On failure, the last log lines of every service are printed.
