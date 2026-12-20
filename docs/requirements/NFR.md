<!-- Exported from Claude Docs "HouseVision — Non-Functional Requirements" (https://claude.ai/artifact/EocBd9YkTnsXBRwBH1NfMt) on 2026-12-20 by tools/docs-xml-to-md.mjs. Edit the source doc and re-export; do not hand-edit. -->

# HouseVision — Non-Functional Requirements

2026-10-14 · Chetan

## 1. Introduction

HouseVision has 92 non-functional requirements across 13 quality categories. They state how well the system must perform, and every architecture decision in the HLD traces back to one of them.

### 1.1 Measurability

Every NFR has a number and a way to check it.

| Vague | Measurable |
| --- | --- |
| The system shall be fast. | API read requests shall respond within 300 ms at the 95th percentile. |
| The system shall be highly available. | Core features shall be available 99.5% of each month. |
| The system shall be secure. | Login shall be limited to 5 attempts per minute per account. |

### 1.2 Percentiles

Latency targets use percentiles, not averages. "p95 ≤ 300 ms" means 95% of requests finish within 300 ms; averages hide the slow requests users actually notice.

### 1.3 Availability

| Target | Downtime allowed per month |
| --- | --- |
| 99% | About 7.3 hours |
| 99.5% | About 3.6 hours |
| 99.9% | About 44 minutes |
| 99.99% | About 4.4 minutes |

Each additional nine requires substantially more redundancy and cost. HouseVision targets 99.5% for core features.

### 1.4 SLI, SLO and SLA

- **SLI (indicator):** what is measured, such as p95 latency.
- **SLO (objective):** the internal target, such as ≤ 300 ms.
- **SLA (agreement):** a contractual promise to customers with penalties. HouseVision defines SLOs only.

### 1.5 Conventions

- **ID format:** `NFR-<CATEGORY>-<NN>`.
- **Priority:** MoSCoW, as in the functional requirements.
- **Design targets:** the architecture must be able to reach these values by adding resources; the demo deployment may run smaller. Claimed targets are verified by load tests.

## 2. Performance (PERF)

Performance targets define response times for APIs, the 3D editor, generation and real-time sync.

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-PERF-01 | API read requests shall respond quickly under normal load. | p95 ≤ 300 ms, p99 ≤ 1 s | Must |
| NFR-PERF-02 | API write requests shall respond quickly under normal load. | p95 ≤ 500 ms | Must |
| NFR-PERF-03 | The application shall load quickly on a mid-range phone over 4G. | Largest content visible ≤ 2.5 s | Should |
| NFR-PERF-04 | The 3D editor shall load a typical two-floor design on a mid-range laptop. | ≤ 5 s | Must |
| NFR-PERF-05 | The 3D view shall render smoothly for typical designs (≤ 4 floors, ≤ 40 rooms). | ≥ 30 fps on a mid-range laptop | Must |
| NFR-PERF-06 | Constraint validation shall respond after each edit. | ≤ 200 ms | Must |
| NFR-PERF-07 | Design generation shall complete for typical requirements. | p95 ≤ 60 s, progress update every ≤ 2 s | Must |
| NFR-PERF-08 | Real-time changes shall reach other members in the same region. | p95 ≤ 500 ms | Must |
| NFR-PERF-09 | The cost estimate shall update after an editor change. | ≤ 2 s | Should |
| NFR-PERF-10 | The building rules assistant shall begin and complete its answer. | First words ≤ 3 s, full answer p95 ≤ 10 s | Should |
| NFR-PERF-11 | Exports shall be generated. | PDF report ≤ 60 s, DXF ≤ 30 s | Should |
| NFR-PERF-12 | Notifications shall be delivered after the triggering event. | In-app ≤ 5 s, email ≤ 2 min | Should |

**Rationale**

- 06: 200 ms is roughly where feedback still feels instant, which is achievable only if validation runs in the browser.
- 07: 60 seconds is far too long for a web request, so generation must run as a background job.
- 08: 500 ms rules out polling and requires persistent real-time connections.

## 3. Scalability & Reliability

The system serves 1,000 concurrent users at launch, scales to 10,000 by adding instances, and keeps core features running when non-core services fail.

### 3.1 Scalability (SCAL)

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-SCAL-01 | The system shall meet all performance targets at launch load. | 1,000 concurrent active users | Must |
| NFR-SCAL-02 | The system shall scale by adding instances, without code changes. | Up to 10,000 concurrent users | Should |
| NFR-SCAL-03 | Generation shall handle simultaneous jobs, queueing excess jobs instead of rejecting them. | 200 concurrent jobs | Must |
| NFR-SCAL-04 | One design shall support simultaneous editors. | 20 editors | Should |
| NFR-SCAL-05 | API services shall be stateless, so any instance can serve any request. | — | Must |
| NFR-SCAL-06 | The system shall keep performance targets as data grows. | 100,000 projects, 1 million design versions | Should |

**Rationale**

- 02, 05: horizontal scaling works only when no instance keeps user state in memory; sessions and presence live in shared stores.
- 03: a queue absorbs bursts, and adding workers drains it faster.

### 3.2 Availability & Reliability (REL)

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-REL-01 | Core features (login, projects, viewer, editor) shall be available. | 99.5% per month | Must |
| NFR-REL-02 | Planned maintenance shall be announced in advance and scheduled outside peak hours. | ≥ 48 h notice, outside 09:00–21:00 IST | Should |
| NFR-REL-03 | Failure of AI, notification, export or billing services shall not make core features unavailable. | — | Must |
| NFR-REL-04 | Background jobs shall survive service restarts by resuming or retrying, never being silently lost. | 0 lost jobs | Must |
| NFR-REL-05 | Events shall be delivered at least once, and every consumer shall handle duplicates safely. | — | Must |
| NFR-REL-06 | Every call to another service or external provider shall have a timeout, retries with backoff, and a circuit breaker. | — | Must |
| NFR-REL-07 | Editor work lost in a browser or server crash shall be limited. | ≤ 10 s of edits | Must |
| NFR-REL-08 | Editors shall keep working through short connection losses without losing edits. | ≤ 5 min offline | Should |

**Rationale**

- 03: failure isolation justifies separate services and event-driven communication.
- 06: a circuit breaker stops calling a failing dependency for a while, so requests fail fast instead of piling up behind timeouts.

## 4. Data Durability & Retention (DATA)

At most 15 minutes of data may be lost in a disaster (RPO), and service must be restored within 4 hours (RTO).

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-DATA-01 | All databases shall have automated daily backups plus continuous transaction logs. | — | Must |
| NFR-DATA-02 | Maximum data loss after a disaster (Recovery Point Objective). | RPO ≤ 15 min | Must |
| NFR-DATA-03 | Maximum time to restore service after a disaster (Recovery Time Objective). | RTO ≤ 4 h | Must |
| NFR-DATA-04 | Backups shall be encrypted, stored in a separate location, and retained. | 30 days | Must |
| NFR-DATA-05 | Restoring from backup shall be tested regularly. | At least monthly | Should |
| NFR-DATA-06 | Data shall be retained and deleted on the schedule below. | See retention table | Must |

### 4.1 Retention Schedule

| Data | Retention |
| --- | --- |
| In-app notifications | 90 days |
| Generated export files | 7 days |
| Deleted projects (trash) | 30 days |
| Personal data after account deletion | Removed within 30 days |
| Application logs | 90 days |
| Security event logs | 1 year |
| Billing records | As long as Indian accounting and tax law requires |

**Rationale**

- 02: continuous transaction logs allow restoring to almost any moment, not only the last nightly backup.
- 05: an untested backup cannot be trusted; restores are rehearsed before they are needed.

## 5. Security (SEC)

Sixteen security requirements protect data in transit and at rest, control access on every request, and defend against the common web attacks listed in 5.1.

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-SEC-01 | All traffic shall be encrypted in transit, and browsers shall be told to use HTTPS only. | TLS 1.2 or higher, HSTS | Must |
| NFR-SEC-02 | All stored data shall be encrypted at rest, including databases, backups and file storage. | — | Must |
| NFR-SEC-03 | Secrets shall never appear in source code, shall be kept in a secret manager, and shall be rotated. | Rotation ≤ 90 days | Must |
| NFR-SEC-04 | Passwords shall be hashed with a salted, adaptive algorithm recommended by OWASP. | — | Must |
| NFR-SEC-05 | Access tokens shall be short-lived; refresh tokens shall be rotated on use and revocable. | Access token ≤ 15 min | Must |
| NFR-SEC-06 | All input shall be validated on the server against schemas, and all database queries shall be parameterized. | — | Must |
| NFR-SEC-07 | Output shall be encoded and a Content Security Policy applied to prevent cross-site scripting. | — | Must |
| NFR-SEC-08 | Requests using cookie-based authentication shall be protected against cross-site request forgery. | — | Must |
| NFR-SEC-09 | Requests shall be rate-limited. | Login: 5/min per account, 20/min per IP; API: 100/min per user by default | Must |
| NFR-SEC-10 | Standard security headers shall be set on every response. | — | Should |
| NFR-SEC-11 | Uploaded files shall be checked by actual content type, limited in size, scanned for malware, and stored outside the application. | ≤ 20 MB | Must |
| NFR-SEC-12 | Dependencies shall be scanned for vulnerabilities in CI; no known critical vulnerability shall be released. | High-severity fixed ≤ 7 days | Must |
| NFR-SEC-13 | The system shall be assessed against OWASP ASVS Level 2 before public launch. | — | Should |
| NFR-SEC-14 | Authorization shall be enforced by the backend on every request according to the permission matrix, with an automated test for every matrix cell. | — | Must |
| NFR-SEC-15 | Webhooks from the payment provider shall be verified by signature. | — | Must |
| NFR-SEC-16 | Security event logs shall be tamper-resistant and retained. | 1 year | Should |

### 5.1 Attacks Addressed

| Attack | What it is | Prevented by |
| --- | --- | --- |
| SQL injection | Malicious input changes a database query | SEC-06 |
| Cross-site scripting (XSS) | A comment containing a script runs in other users' browsers | SEC-07 |
| Cross-site request forgery (CSRF) | Another site silently sends requests with the user's logged-in cookie | SEC-08 |
| Brute force and credential stuffing | Trying many passwords or leaked credential pairs | SEC-09 |
| Malicious uploads | Disguised malware or oversized files | SEC-11 |
| Supply-chain attacks | A vulnerability in a third-party library | SEC-12 |
| Broken access control (IDOR) | Reading another user's data by changing an ID | SEC-14 |
| Forged payment confirmations | Faking a successful payment | SEC-15 |

**Rationale**

- 05: a stolen access token expires within 15 minutes, and refresh-token rotation exposes reuse of a stolen refresh token.
- 13: OWASP ASVS Level 2 is the recommended verification level for applications handling personal data.

## 6. Privacy, Usability & Compatibility

HouseVision complies with India's DPDP Act, meets WCAG 2.1 AA outside the 3D canvas, and supports the latest two versions of major browsers.

### 6.1 Privacy & Compliance (PRIV)

| ID | Requirement | Priority |
| --- | --- | --- |
| NFR-PRIV-01 | The system shall comply with India's Digital Personal Data Protection Act, including consent, purpose limitation, erasure and breach notification. | Must |
| NFR-PRIV-02 | The system shall collect only the personal data its features require. | Must |
| NFR-PRIV-03 | Personal data shall be stored in an Indian cloud region where feasible. | Should |
| NFR-PRIV-04 | Users shall accept the privacy policy and terms at registration. | Must |
| NFR-PRIV-05 | Logs shall never contain passwords or tokens, and shall mask emails and phone numbers. | Must |
| NFR-PRIV-06 | External AI providers shall be configured so they do not train on users' data. | Should |
| NFR-PRIV-07 | A documented breach-response plan shall define how affected users and authorities are notified. | Must |

**Rationale**

- 05: logging whole requests during debugging is a common, quiet leak of personal data.
- 01: confirm the current DPDP implementing rules before launch.

### 6.2 Usability & Accessibility (USE)

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-USE-01 | All interface outside the 3D canvas shall meet accessibility guidelines. | WCAG 2.1 Level AA | Should |
| NFR-USE-02 | Core editor actions shall be possible by keyboard, with the 2D view and text summaries as alternatives to 3D. | — | Could |
| NFR-USE-03 | The application shall support viewing on phones and full editing on larger screens. | View ≥ 360 px wide, edit ≥ 1280 px | Must |
| NFR-USE-04 | A new user shall go from requirements to generated designs without help. | 80% of test users within 10 min | Should |
| NFR-USE-05 | The interface shall be in English, with Hindi as an option. | English required, Hindi optional | Could |
| NFR-USE-06 | Every error message shall say what happened and how to fix it. | — | Must |
| NFR-USE-07 | Money and areas shall use Indian formats. | ₹, lakh/crore, sq ft | Should |

**Rationale**

- 03: families open share links on phones, but precise plan editing needs a larger screen.
- 04: verified by watching 5–10 real users attempt the flow unaided.

### 6.3 Compatibility (COMP)

| ID | Requirement | Priority |
| --- | --- | --- |
| NFR-COMP-01 | The application shall support the latest two versions of Chrome, Edge, Firefox and Safari. | Must |
| NFR-COMP-02 | When the browser cannot display 3D (no WebGL 2), the system shall show the 2D view and explain why. | Must |
| NFR-COMP-03 | DXF exports shall open correctly in AutoCAD 2018 or later and in a free CAD viewer. | Should |
| NFR-COMP-04 | PDF plans shall print at true scale on A4 and A3 paper. | Should |

## 7. Maintainability & Observability

Every service is tested in CI, documented by contract, and observable through structured logs, metrics, traces and alerts.

### 7.1 Maintainability (MAINT)

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-MAINT-01 | Automated tests shall cover the code. | ≥ 80% for design engine and estimation, ≥ 60% overall | Should |
| NFR-MAINT-02 | Every service shall have automated tests running in CI, and the main branch shall always be deployable. | — | Must |
| NFR-MAINT-03 | Code style shall be enforced automatically in CI. | — | Must |
| NFR-MAINT-04 | APIs shall be documented in OpenAPI, and events in a catalog with versioned schemas. | — | Must |
| NFR-MAINT-05 | API and event changes shall be backward-compatible; breaking changes shall use a new version, with the old one kept. | Old version ≥ 3 months | Should |
| NFR-MAINT-06 | A new developer shall be able to run the full system locally with one command. | ≤ 30 min setup | Should |
| NFR-MAINT-07 | Significant architecture decisions shall be recorded as Architecture Decision Records. | — | Should |
| NFR-MAINT-08 | The same build shall run in every environment, configured only by environment settings. | — | Should |

**Rationale**

- 01: stricter coverage where calculations drive real decisions; coverage is paired with correctness tests (section 8).
- 05: services cannot all update at once, so each must accept the previous message format.
- 07: ADRs record each decision, its context and rejected alternatives.

### 7.2 Observability (OBS)

| ID | Requirement | Priority |
| --- | --- | --- |
| NFR-OBS-01 | All services shall write structured logs that include a correlation ID shared across every service handling a request. | Must |
| NFR-OBS-02 | Every service shall report request rate, error rate and latency, plus queue depth and job durations. | Must |
| NFR-OBS-03 | Requests crossing several services shall be traceable end to end. | Should |
| NFR-OBS-04 | Every service shall expose health checks showing whether it is running and ready for traffic. | Must |
| NFR-OBS-05 | Alerts shall fire when objectives are at risk: error rate above 2% for 5 minutes, p95 latency above target for 10 minutes, or a queue growing for 15 minutes. | Must |
| NFR-OBS-06 | Errors shall be captured with stack traces and grouped by cause. | Should |
| NFR-OBS-07 | Every AI call shall be logged with model, tokens, cost and latency, without personal data. | Must |

**Rationale**

- 01–03: logs, metrics and traces are the three pillars of observability; a shared correlation ID ties one request together across services.
- 02: the RED method — Rate, Errors, Duration — describes service health from the user's view.
- 04: liveness and readiness checks let the platform restart broken instances and withhold traffic from starting ones.

## 8. Correctness, AI Quality & Cost

Every presented design must pass an independent validator, AI features must meet measured quality targets on fixed evaluation sets, and running costs stay within a stated budget.

### 8.1 Correctness (CORR)

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-CORR-01 | Every design presented to users shall pass an independent hard-constraint validator in automated tests. | 100% | Must |
| NFR-CORR-02 | Estimation results shall match hand-calculated reference cases. | 20 reference cases, within 0.5% | Must |
| NFR-CORR-03 | Unit conversions shall round-trip without visible error. | Accurate to 0.01 | Must |

**Rationale**

- 01: a validator written from the requirements, not from the generator's code, catches errors the generator cannot see in itself.
- 02: golden test cases fail immediately if anyone changes a formula.

### 8.2 AI Quality (AIQ)

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-AIQ-01 | The requirement parser shall extract fields accurately on a fixed evaluation set of English and Hinglish descriptions. | ≥ 90% field accuracy on 200 descriptions | Should |
| NFR-AIQ-02 | The building rules assistant shall answer correctly with a valid citation, and shall decline out-of-scope questions. | ≥ 85% correct with citation; ≥ 90% correct declines on 100 questions | Should |
| NFR-AIQ-03 | A prompt-injection test suite shall produce no successful permission escalations. | 0 | Must |
| NFR-AIQ-04 | A learned ranking model shall be deployed only if it clearly beats the rule-based ranking on held-out data. | ≥ 5% better NDCG@5 | Should |
| NFR-AIQ-05 | The AI evaluation suite shall run on every prompt or model change, and a drop in quality shall block release. | — | Should |

**Rationale**

- 01–02, 05: evaluations are unit tests for AI; quality is scored over fixed examples and tracked across changes.
- 04: NDCG@5 rewards placing the best designs at the top, which is what users look at; it makes FR-AI-15 measurable.

### 8.3 Cost (COST)

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-COST-01 | Development and staging infrastructure shall stay within a monthly budget. | ≤ ₹5,000 per month during the student phase | Should |
| NFR-COST-02 | AI cost per active user shall stay within a target, through limits, caching and model routing. | ≤ ₹20 per active user per month | Should |
| NFR-COST-03 | Non-production environments shall shut down automatically when idle. | — | Could |

**Rationale**

- 01: budget shapes architecture; for example, managed Kubernetes carries a fixed monthly cost even when idle. The team should set these figures to its real budget.

## 9. Summary

The 92 NFRs below set the quality bar; the second table shows which architecture decisions each one forces.

### 9.1 Requirements by Category

| Category | Code | Count |
| --- | --- | --- |
| Performance | PERF | 12 |
| Scalability | SCAL | 6 |
| Availability & Reliability | REL | 8 |
| Data Durability & Retention | DATA | 6 |
| Security | SEC | 16 |
| Privacy & Compliance | PRIV | 7 |
| Usability & Accessibility | USE | 7 |
| Compatibility | COMP | 4 |
| Maintainability | MAINT | 8 |
| Observability | OBS | 7 |
| Correctness | CORR | 3 |
| AI Quality | AIQ | 5 |
| Cost | COST | 3 |
| **Total** |  | **92** |

### 9.2 NFRs That Drive Architecture

| NFR | Architecture decision it forces |
| --- | --- |
| PERF-06 (validation ≤ 200 ms) | A shared design engine that also runs in the browser |
| PERF-07 (generation ≤ 60 s) | Background jobs with a queue and workers |
| PERF-08 (sync ≤ 500 ms) | Persistent real-time connections such as WebSockets |
| SCAL-02, SCAL-05 (scale by adding instances) | Stateless services; sessions and presence in a shared store |
| SCAL-03 (queue, don't reject) | A message broker with horizontally scalable workers |
| REL-03 (failure isolation) | Separate services communicating through events |
| REL-05 (at-least-once, idempotent) | Event IDs and de-duplication in every consumer |
| REL-06 (timeouts, circuit breakers) | Resilience patterns on every outbound call |
| DATA-02, DATA-03 (RPO 15 min, RTO 4 h) | Managed databases with point-in-time recovery |
| SEC-14 (authorization everywhere) | Permission checks inside each service, not only at the gateway |
| OBS-01, OBS-03 (correlation, tracing) | Correlation IDs propagated through HTTP calls and events |
| COST-01 (budget) | Managed services and containers before Kubernetes |

### 9.3 Key Trade-offs

- **Availability vs cost:** moving from 99.5% to 99.9% requires redundant infrastructure across zones, multiplying cost.
- **Consistency vs availability:** real-time collaboration accepts eventual consistency rather than blocking edits until all members agree.
- **Security vs convenience:** 15-minute access tokens are safer but require silent token refresh so users stay signed in.

### 9.4 Verification Example

NFR-PERF-01 is verified by a 15-minute load test of 1,000 concurrent users; read-request latency must stay at p95 ≤ 300 ms and p99 ≤ 1 s, and any breach fails the release check.
