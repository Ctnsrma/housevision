# ADR-019 — Demo stack and repeatable evaluation
Status: accepted (2026-12-21)

## Context
The Capstone-I demo runs the Docker images, which no test had built or started. The test report needs figures that others can reproduce.

## Decision
- **One compose file for development and demo.** Published ports are variables with the usual defaults; `infra/demo.env` holds a set that avoids common software.
- **Start order.** Services wait for a health check on the databases and broker. They do not wait for each other, because calls between services are made on demand.
- **MinIO is opt-in** (`--profile storage`). Nothing uses it before export-worker (Increment 4), and its image could not be pulled from Docker Hub in December 2026. Choose the object store when that work starts.
- **CI builds and starts the whole stack** in its own job, and checks that the app and the API answer.
- **Evaluation scripts live beside what they measure:** `packages/design-engine/eval` and `tests/integration/eval`. They are run by hand, not in CI, because timings on shared runners mean little.
- **A second validity check** in the generator evaluation shares no code with `validate()`, so an error in the validator cannot hide itself (NFR-CORR-01).

## Consequences
- CI takes a few minutes longer, in parallel with the tests.
- The second check covers the basic geometry and room counts, not every engine rule.
