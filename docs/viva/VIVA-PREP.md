# Viva preparation
For the team of six, before the Capstone-II viva. Every answer below points at its source in the repository, so anyone can go deeper on any topic. Numbers come from `docs/reports/EVALUATION.md`, the ADRs and `docs/reports/FINAL-REPORT.md`. Quote them exactly, and do not round in the system's favour.

## 1 The two-minute pitch
> Planning a house in India starts with a list of rooms, a plot and a budget, and only weeks later does the family learn whether it all fits the plot, the rules and the money. HouseVision closes that gap. You describe what you need, in a form or in plain words, and within seconds you get several floor plans that are valid: every setback, floor-area and room-size rule is checked by a deterministic engine, not guessed by a model. You and your architect edit them together, live, in 2D and 3D, see a cost range with its price date, and export drawings and models.
>
> Our key decision is *constraint-first*: the engine decides validity, and AI only parses, explains, answers with citations and suggests edits. Every suggestion goes through the same validated command path as a human edit. In evaluation, 1,017 of 1,017 generated designs were valid, options arrived in 2.4 seconds at p95, and live editing converged in every trial. We also found what does not work yet, and we will show you that too.

## 2 The demo (about 10 minutes)
Run it on the demo stack, locally or on the VM. Rehearse it twice on the machine you will present from.

| # | Show | Say | Fallback |
|---|---|---|---|
| 1 | Register, verify through Mailpit, sign in | Tokens rotate, and two-factor is required for admins | Use a pre-made account |
| 2 | New project, requirements: 3BHK on 30×50, parking and puja, 2 floors | Rules come from a versioned regional rule set. The values are placeholders | Show the plain-language brief: "3 bedroom house with parking for a 30 by 50 plot" |
| 3 | Generate: 3–5 options with scores | Seeded NSGA-II: the same seed gives the same designs, and every option passed `validate()` | A project already generated |
| 4 | Try an impossible brief: built-up area 9,000 sq ft on 30×50, G+1 (CAPSTONE-1-DEMO.md step 4) | Refused with two reasons: floor area ratio 6 against a maximum of 1.75, and 4,500 sq ft per floor against 1,008 buildable. It never shows an invalid plan | Screenshot `docs/reports/img/requirements-refused.png` |
| 5 | Open an option in the editor: move a room until it breaks a setback | The engine names the broken rule, and approval is refused while a hard rule fails | — |
| 6 | Undo, then save a version; show the 3D view and a section | One command path: undo, versions, collaboration and AI all use it | `docs/reports/img/design-3d.png`, `section.png` |
| 7 | Second browser as the architect: edit live, add a comment | Server-ordered commands: concurrent edits to different rooms rebase, and the same room gives a conflict with a reload | — |
| 8 | Estimate: a low, likely and high range with the price date; compare two versions | Money in integer paise, prices by region and date | — |
| 9 | Ask the assistant a code question | The answer cites its source. Outside the knowledge base, it declines | Offline provider, no key needed |
| 10 | Export a PDF drawing and glTF; open a share link in a private window | Links are signed and share tokens are hashed | — |

**Before the viva:**
- The stack is up and its health checks are green (`dc ps`).
- The demo accounts exist, and one project is already generated.
- Both browsers are signed in.
- Mailpit is open.
- The slides and screenshots are offline.
- A screen recording of the full demo is ready, in case the network or the laptop fails.

## 3 Who answers what
The team fills this in. Each area has a first and a second speaker.

| Area | First | Second |
|---|---|---|
| Problem, requirements, use cases | | |
| Design engine and generator (NSGA-II) | | |
| Architecture, events, data ownership | | |
| Editor, 3D, collaboration | | |
| AI: parser, retrieval, assistant, guardrails | | |
| Testing, evaluation, security, deployment | | |

## 4 Likely questions, short answers
### Concept and AI
- **Where is the AI, if a deterministic engine makes the designs?**
  - AI is used where mistakes are cheap and checkable: turning a brief into the form (the user confirms it), explaining rankings, answering with citations, and suggesting edits as commands.
  - The generator is a search algorithm (NSGA-II), a classical AI technique, not machine learning.
  - We chose not to let a model decide validity, because a plan that silently breaks a setback is worse than no plan (CLAUDE.md core principles, ADR-032).
- **Why not a generative model (GAN or diffusion) for floor plans?** It cannot guarantee the rules. Its output would need the same validator anyway, and most samples would fail it. A search over a genome that always decodes to a complete layout, filtered by the validator, gives validity by construction and reproducibility from a seed (ADR-013).
- **What stops prompt injection?**
  - Retrieved and uploaded text is data, never instructions.
  - The assistant can only propose commands, which pass the same validation and the user's permission.
  - AI permission = user permission ∩ token scope ∩ the tools offered (ADR-032).
  - Every output is checked, for example that citations exist and that commands are valid.
- **Which model do you use?** An offline rule-based provider by default, used in tests and in CI, and Claude when an API key is configured. Both go through the same checks. The RAG figure (92%) is for the offline provider.

### The generator
- **NSGA-II in one breath:** a genetic algorithm for several objectives. It sorts the population into non-dominated fronts and uses crowding distance to keep the front spread out. Elitism carries the best forward (Deb et al., 2002).
- **The genome:** 6 global genes plus 5 per room (floor, band, order, size, window), all real numbers in [0,1]. The search uses SBX crossover and polynomial mutation, in 3 islands with seeds derived from the request seed (ADR-013).
- **Objectives:** space, cost (from the estimate's cost model), light and, optionally, Vastu, weighted by the user's priorities.
- **How do you pick 3–5 options?** From the archive of feasible layouts, by rank. Each option must be at least 0.12 away from those already chosen, and the distance relaxes in steps if fewer than 3 qualify.
- **Reproducibility:** same seed and generator version give identical output. This was checked 7 of 7 times in the evaluation (FR-GEN-31).

### Architecture
- **Why microservices for a student project? Isn't that overkill?** An honest answer:
  - The requirements (445 FRs) span 14 modules with different scaling needs. Generation is CPU-heavy, editing is chatty, and notifications are bursty.
  - Separate services let generation scale on its own, and let AI, billing or notifications fail without stopping editing.
  - The cost is operational complexity, which we paid for with a template, shared runtime helpers and Compose (ADR-001, ADR-007).
  - A modular monolith would also have worked for the demo scale.
- **How do you keep data consistent without cross-service transactions?**
  - Every service writes its change and its event to an outbox in one transaction, and a relay publishes it.
  - Consumers are idempotent, tracking processed event IDs.
  - Read models are copies updated only by newer events (ADR-006). A crash can delay an effect but cannot lose or duplicate it.
- **What happens if RabbitMQ is down?** Writes still succeed. Events wait in each service's outbox and go out when the broker returns.
- **Why PostgreSQL and MongoDB both?** Relational data (accounts, projects, ledgers) goes in PostgreSQL. Layout documents, which are large nested JSON, and notification feeds go in MongoDB. pgvector serves retrieval (ADR-004).

### Collaboration
- **Why not CRDTs, as planned at first?** With a CRDT each browser merges by itself, so an edit the engine refuses would already be showing on other screens. Server-ordered commands keep one validated edit path: rebase when edits touch different elements, 409 when they touch the same one (ADR-028).
- **How do you know it converges?** A test drives 4 real editor sessions (the web app's own code) against the real services. In 10 of 10 rounds all sessions ended identical to the server, and 0 of 364 acknowledged notes were lost. A negative control, one session ignoring live changes, fails the same check, which shows the check can fail (ADR-038).
- **Latency?** p95 of 42 ms for a change to reach the other editors, with 20 editors on one design (ADR-035).

### Security
- **The top risk, and how it is covered:** IDOR, meaning reaching another user's project by ID.
  - Authorization is project-scoped and deny-by-default.
  - A live probe tries a stranger against every contract operation (78 refused, 9 excluded with reasons).
  - A role probe checks 177 role × action cells against ROLES.md. Both run in CI (ADR-036).
- **Passwords and tokens:**
  - passwords are hashed with scrypt (N = 2^17);
  - access tokens are short-lived EdDSA JWTs;
  - refresh tokens rotate, are single-use and are stored hashed;
  - two-factor sign-in is required for admins (ADR-008, ADR-024).
- **In production:**
  - TLS 1.2/1.3 and HSTS through Caddy;
  - generated secrets, with development values refused;
  - every store has a password, and only 80 and 443 are public;
  - backups are encrypted (ADR-039).

### Testing and evaluation
- **How much is tested?** 709 automated tests on real databases and brokers, plus an end-to-end test over real processes. On every push, CI also runs live security probes, an accessibility audit, a RAG evaluation, and latency and convergence checks.
- **What did not meet its target, and why?**
  - **Diversity:** our options are as varied as random valid layouts (0.439 against 0.435, p = 0.44), not more. They are clearly better in quality (+7%, better in 202 of 210 runs). The target compares against random *valid* layouts, which are naturally spread out. The fix is a max-min selection, in a new generator version.
  - **Load, on one laptop:** read p95 was 383–435 ms against 300 ms, and the generation burst p95 was 129 s against 60 s. The cause is CPU, not errors. Generation needs about 6.4 CPU-seconds per run, so a 200-run burst in 60 s needs about 21 cores (ADR-035).
  - **SUS and NDCG@5:** these need participants. The protocol and scoring are ready.
- **Is the RAG figure trustworthy?** It is 92% correct with citation and 96% correct declines over 100 questions. It is probably optimistic, because the team wrote both the corpus and the questions. The corpus values are placeholders, and a run with the Claude provider is still to do.

### Scope, ethics, practicality
- **Can someone build from these plans?** No. The rule values are placeholders, and structural, soil and foundation output is labelled advisory. Approved plans still need a licensed architect or engineer and the local authority's sanction.
- **Cost to run?** One VM with 4 vCPU and 8 GB runs the demo. The stack uses about 2 GB idle. Model calls are optional, because the offline provider needs no key.
- **What would you do with three more months?** Load real bye-laws for one region with an architect's review. Run the usability study. Use max-min diversity. Train a learned ranker, adopted only if it beats the rule ranking by 5% NDCG@5. Move to Kubernetes with autoscaling of the generation worker.

## 5 Numbers to know
| | |
|---|---|
| Requirements | 445 FRs, 94 NFRs, 50 use cases, 14 modules |
| Code | 14 back-end services and workers plus the web app; about 24k lines of code and 13k lines of tests; 39 ADRs |
| Tests | 709 automated; design-engine statement coverage 97.9% (Capstone-I) |
| Validity | 1,017 of 1,017 designs in 210 runs; 0 problems in the independent check |
| Latency | options p95 2.39 s (quiet system); engine p95 3.52 s with 4 shards contending |
| Convergence | 10 of 10 rounds, 1,023 edits, 309 rebased, 101 conflicts, 0 of 364 notes lost |
| RAG | 92.0% correct with citation, 96% correct declines (100 questions) |
| Diversity | 0.439 ours, 0.435 random, 0.391 without the diversity step |
| Load (laptop) | 1,000 users: writes met, reads p95 383–435 ms; 200-run burst p95 129 s; 20 editors p95 42 ms |
| Security | 78 operations probed for IDOR, 177 role cells, 0 findings |
| Accessibility | 20 page states × 2 widths, 0 WCAG 2.1 AA violations after fixes |

## 6 Hard questions, honest answers
- **"Did you write all this yourselves?"** The team should answer truthfully, and be ready to explain any file an examiner opens. Walk through the ADRs: they record each decision and its reasons.
- **"Your diversity result failed. Isn't the generator pointless?"** No. It is the reason every option is valid and 7% better than random valid layouts. Its diversity step measurably spreads the options (+11% distance, p < 0.0001). It does not beat random spread, and we say so.
- **"Your load test missed targets."** On one laptop running the whole stack and the load generator together. The bottleneck was measured and explained, and it is fixed by more cores or replicas, not by code changes.
- **"Why should we trust your evaluation?"** The scripts and raw results are in the repository. Anyone can rerun them with the commands at the end of EVALUATION.md, and the regression checks run in CI. We report the failures next to the successes.

## 7 Checklist
- [ ] Each person has read FINAL-REPORT.md, EVALUATION.md and their own area's ADRs.
- [ ] The demo was rehearsed twice on the presenting machine; a recording is ready.
- [ ] Front matter of the final report completed (names, registration numbers, certificate).
- [ ] The usability study scheduled or done (n ≥ 15), so the SUS result can be added.
- [ ] If the VM is deployed: `smoke.sh` green on the day, and a fresh backup taken.
