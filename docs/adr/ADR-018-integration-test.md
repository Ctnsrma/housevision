# ADR-018 — End-to-end integration test: real processes behind the gateway
Status: accepted (2026-12-21)

## Context
The roadmap item is "Integration test: register → project → requirements → generate → view". Each service already has its own tests, but each of them fakes the others:
- membership clients;
- site clients;
- signers;
- direct calls to `buildApp`.

The web tests use a fake gateway. Nothing so far checks that the parts fit when wired as deployed. That wiring covers:
- the `main.ts` entry points and their configuration;
- migrations;
- JWKS fetched over HTTP;
- events through the outbox and RabbitMQ;
- the worker's engine threads;
- the gateway's route table;
- the email that unlocks project creation.

## Decision
- **A separate workspace, `tests/integration`.** It runs with `npm test` and in CI, using the same `TEST_*` infrastructure as the other suites. Without those variables it is skipped.
- **Real processes.** Each service is started with `node --import tsx src/main.ts`, as in the images, each on a free port. Each gets its own database (`hv_it_*`) and its own Mongo database. The test drops and recreates them before every run. Service settings are removed from the inherited environment, so only what the test sets configures a service.
- **Through the gateway only.** The test makes the same calls as the web app, with idempotency keys, and asserts on the public contract, not on database rows.
- **An in-test SMTP sink** replaces Mailpit. The test reads the verification link from the actual email. That checks the email link and the rule that unverified users cannot create projects, without a test-only shortcut in identity-svc.
- **Shared broker, managed queues.** The services' durable queues (`generation-worker.jobs`, `design-svc.events`, `project-svc.user-directory`, and their `.dead` queues) are emptied before a run and deleted after it:
  - leftover jobs from an aborted run cannot reach this one;
  - events published by other suites cannot pile up between runs.

  The test files run one at a time.
- **What it asserts:**
  - **sign-up:** registration, verification and sign-in, including the 403 before verification;
  - **project:** project creation and idempotent replay;
  - **requirements and site:** a complete requirement version, and the engine's 422 for one that is too large; the site profile;
  - **generation:** a seeded run (idempotent replay, one run at a time), with progress, until it completes;
  - **the options:** all valid, exactly one best match, and a layout matching the requirements (plot, 2 floors, 3 bedrooms);
  - **the view:** the web app's own `buildModel` builds the stored layout, with one floor tile per room and every room in the text summary;
  - **selection:** the owner selects an option;
  - **isolation:** another user gets 403/404 on the project, requirements, designs and design, and an anonymous request gets 401.
- **One test file, one test.** The flow is a story in which each step needs the previous one, so it is one test that fails at the step that broke and prints the services' recent logs.

## Consequences
- **Cost.** About 30 s per run, mostly start-up. It is worth it once per `npm test`. More flows (invitations, editing, estimation) should reuse the same `Stack` within one file rather than start their own.
- **Web code in a test.** The test imports one pure module from `apps/web`, the 3D model, so that "view" means what the user sees. If that module ever needs a browser, it gets split, or the view check moves to a browser test.
- **Not covered:**
  - the Docker images and nginx; a compose smoke test is a deployment-phase item;
  - the browser UI; the web suite covers it against a fake gateway.
