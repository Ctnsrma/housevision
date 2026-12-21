# Capstone-I test report
Increment 1, tested on 21 December 2026.

## Result
**Increment 1 works end to end, and every generated design we checked obeyed the hard rules.**
- All 292 automated tests pass.
- 210 generation runs gave 1,017 designs. None broke a hard rule.
- The demo was completed in Chrome against the Docker images, from sign-up to the 3D section view.
- Speed is far inside the targets, but only under light load on one laptop.

Three things limit what this shows: the building rules are **placeholder values**, there has been **no load test**, and **no outside users** have tried it.

## Automated tests

| Part | Tests | What they cover |
|---|---|---|
| design-engine | 74 | Rules, commands with undo, metrics, generator |
| project-svc | 18 | Projects, members, invitations, share links |
| site-svc | 34 | Requirement versions, site, rule sets, foundation advice |
| shared | 34 | Outbox, event consumers, sign-in tokens, errors |
| web | 33 | Session, forms, pages, 3D model, viewer fallback |
| contracts | 24 | Event schemas and API documents |
| identity-svc | 24 | Registration, sign-in, token rotation, reset |
| design-svc | 19 | Generation requests, designs, versions, selection |
| api-gateway | 15 | Routing, sign-in checks, rate limits |
| generation-worker | 12 | Jobs, progress, cancelling, crash recovery |
| Service generator tool | 4 | New service scaffold |
| End to end | 1 | Sign-up to selected design, across all six processes |
| **Total** | **292** | |

The tests use real PostgreSQL, MongoDB, Redis and RabbitMQ. Statement coverage of the design engine is **97.9%** (branches 92.7%), against a target of 80% (NFR-MAINT-01). Overall coverage was not measured.

## Generator evaluation
Seven typical requirements were run with 30 seeds each at the production settings. Every design was checked twice: by the engine's validator, and by a separate check that shares no code with it (setbacks, overlaps, minimum room sizes, floor area ratio, number of rooms and floors).

| Case | Runs | Designs | Broke a rule | Smallest difference between options | Median s | p95 s | Slowest s |
|---|---|---|---|---|---|---|---|
| 2BHK, 1 floor, 30×40 | 30 | 150 | 0 | 0.121 | 0.61 | 0.82 | 0.88 |
| 3BHK, 2 floors, 30×50 | 30 | 150 | 0 | 0.135 | 0.81 | 1.25 | 1.26 |
| 3BHK, parking and puja, 30×50 | 30 | 150 | 0 | 0.131 | 1.12 | 1.64 | 1.78 |
| 3BHK, load-bearing, 30×50 | 30 | 150 | 0 | 0.120 | 1.48 | 1.91 | 2.32 |
| 3BHK, corner plot, north at 30° | 30 | 150 | 0 | 0.125 | 0.96 | 1.31 | 1.32 |
| 4BHK, 3 floors, 40×60 | 30 | 150 | 0 | 0.122 | 1.62 | 1.97 | 2.01 |
| 2BHK, narrow plot, 18×60 | 30 | 117 | 0 | 0.121 | 1.03 | 1.42 | 1.56 |
| **All** | **210** | **1,017** | **0** | **0.120** | **1.07** | **1.79** | **2.32** |

- **Number of options:** every run gave at least three, as required. The narrow plot averaged 3.9 and the others always gave five.
- **Difference** is the mean distance between the same rooms in two options, as a fraction of the plot. The generator aims for at least 0.12 and never had to relax it.
- **Repeatability:** one seed per case was run twice, and all 7 pairs were identical.
- **Checking the checker:** tightening one rule in the second check made it report problems, so its zero is meaningful.

## Against the targets

| Requirement | Target | Measured | Status |
|---|---|---|---|
| Designs pass an independent validator (NFR-CORR-01) | 100% | 1,017 of 1,017 | Met for these cases |
| Generation time (NFR-PERF-07) | p95 ≤ 60 s | p95 1.79 s in the engine. Request to stored result: slowest 2.9 s of 8 | Met at light load |
| API reads (NFR-PERF-01) | p95 ≤ 300 ms, p99 ≤ 1 s | p95 18 ms, p99 31 ms (180 calls) | Met at light load |
| API writes (NFR-PERF-02) | p95 ≤ 500 ms | p95 43 ms (80 calls) | Met at light load |
| Opening the 3D view (NFR-PERF-04) | ≤ 5 s | Canvas on the page in 0.4 s, on the local network | Indicative |
| 3D smoothness (NFR-PERF-05) | ≥ 30 fps | Not measured: the test browser had no graphics card | Open |
| Launch load (NFR-SCAL-01) | 1,000 active users | Not tested | Open |
| No WebGL 2 (NFR-COMP-02) | Show the plan and say why | Automated test | Met |
| Rate limits (NFR-SEC-09) | 5 sign-ins a minute per account | Automated test | Met |
| Lint and dependency scan in CI (NFR-MAINT-03, NFR-SEC-12) | Automatic | Not set up when tested; added afterwards (ADR-020) | Met after this report |

"Light load" means four users working at the same time, with the browser, services and databases on one laptop: Intel i7-12650H, 16 GB memory, Windows 11, Docker 29.7.

## Defects found by this testing
Building and running the demo for the first time exposed problems that the automated tests had missed. All of these are fixed:

| Defect | Effect | Kept from returning by |
|---|---|---|
| The web image left out its own source folder | The web image could not be built | New CI job that builds and starts the stack |
| Services started before the databases and broker were ready | Services exited at start-up | Same CI job |
| An unused storage image can no longer be downloaded | The whole stack refused to start | It is now optional |
| Fixed ports clashed with other software | The stack could not start on this laptop | Ports can be set; `infra/demo.env` |
| Invitation links pointed at the development address | The links would not open in the Docker setup | Configuration fixed; no test |
| The 2D plan stayed visible under the 3D view | Confusing page | Test on the style rule |
| Long room names ran over the walls | Unreadable label | Test |

## Known gaps
- **Building rules:** setbacks, area limits and minimum sizes are placeholders. "Valid" means valid against those.
- **Plan shapes:** the generator makes rectangular plans along a corridor. It does not make courtyard or L-shaped houses.
- **Permissions:** role checks are tested in each service, but not yet for every cell of the permission matrix (NFR-SEC-14).
- **Encryption:** the demo runs without HTTPS. That belongs to deployment.
- **Browsers:** only Chrome was tried. Edge, Firefox, Safari and phones were not.
- **3D cuts:** a cut that lands inside a wall shows a grainy surface.
- **People:** no usability or accessibility study has been run.

## Repeating the measurements

    npm test                                                      # needs the TEST_* variables in README.md
    npm run coverage -w @housevision/design-engine
    npm run eval -w @housevision/design-engine -- 30              # about 1 minute
    npm run eval:api -w @housevision/integration-tests            # needs the demo stack; about 10 seconds

The designs are the same on every run for generator version 1.0.0. Timings depend on the computer. The demo itself is described in [CAPSTONE-1-DEMO.md](CAPSTONE-1-DEMO.md).
