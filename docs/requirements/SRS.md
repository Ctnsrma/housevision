<!-- Exported from Claude Docs "HouseVision — SRS (IEEE Format)" (https://claude.ai/artifact/Em8EAwBNJc1n9NhesCFyCC) on 2026-12-20 by tools/docs-xml-to-md.mjs. Edit the source doc and re-export; do not hand-edit. -->

**Balancing with Level 0**: Homeowner flows map to 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 8.0 and 9.0; Professional flows to 1.0, 2.0, 4.0, 5.0, 6.0 and 7.0; Guest to 7.0; Administrator to 10.0; LLM provider to 3.0; payment provider to 8.0; email provider and push service to 9.0; Google identity to 1.0; map provider to 4.0; external AI client to 7.0. All 21 Level 0 flows appear and no new external flows are introduced.

### B.3 DFD Level 2 — Process 5.0 Generate & Edit Designs

*[Figure: Figure B.3 · DFD Level 2 for process 5.0 — see the source doc or docs/diagrams/]*

| No. | Sub-process | Purpose |
| --- | --- | --- |
| 5.1 | Start Generation Job | Checks permission, project state and plan quota; creates the job from the validated brief |
| 5.2 | Search Valid Layouts | Searches for layouts satisfying every hard constraint |
| 5.3 | Score and Rank | Scores candidates by user priorities, applies ranking, stores 3–5 diverse designs |
| 5.4 | Select Design | Records the Owner's chosen design and sends selection signals for ranking |
| 5.5 | Apply and Validate Edits | Applies each edit as a recorded action within the member's layer permissions and validates constraints |
| 5.6 | Manage Versions | Creates design versions and supplies them to estimation and export |

**Balancing with Level 1**: process 5.0's inputs (selections and edits from users, the validated brief from 4.0, ranking from 3.0, member roles from 2.0, entitlements from 8.0, D2 and D4 reads) and outputs (designs and 3D model to users, selection signals to 3.0, design versions to 6.0, snapshots to 7.0, triggers to 9.0, D6 writes) all appear in Level 2, with no new external flows.

### B.4 Use Case Model

*[Figure: Figure B.4 · UML use case diagram (main use cases) — see the source doc or docs/diagrams/]*

Owner and Professional both specialise the abstract actor Project Member, so they inherit its use cases. Generate Designs, Submit for Review and Edit Design include Validate Hard Constraints. Supporting system actors other than the LLM provider are omitted from the diagram for readability and listed in the catalog.

**Use case catalog**

| ID | Use case | Primary actor | Supporting actor |
| --- | --- | --- | --- |
| UC-01 | Register Account (includes Verify Email) | Visitor | Email provider |
| UC-02 | Log In (extended by Sign In with Google) | Registered User | Google identity |
| UC-03 | Reset Password | Registered User | Email provider |
| UC-04 | Manage Profile | Registered User | Email provider |
| UC-05 | Manage Sessions and Security | Registered User | — |
| UC-06 | Delete Account | Registered User | — |
| UC-07 | Create Project | Registered User | Map provider |
| UC-08 | Manage Projects | Project Member | — |
| UC-09 | Delete Project | Owner | — |
| UC-10 | Transfer Ownership | Owner | Email provider |
| UC-11 | Invite Member | Owner | Email provider |
| UC-12 | Respond to Invitation | Invitee | — |
| UC-13 | Manage Members | Owner | — |
| UC-14 | Enter Requirements (includes Validate Requirements; extended by Describe House in Natural Language) | Owner, Architect | LLM provider |
| UC-15 | Record Site Profile (extended by Upload Soil Report) | Owner, Architect, Technician | LLM, Map provider |
| UC-16 | Override Regional Setbacks | Architect | — |
| UC-17 | Generate Designs (includes Validate Hard Constraints, Score Designs) | Owner, Architect | Email provider |
| UC-18 | Compare Designs | Project Member | — |
| UC-19 | Select Design | Owner | — |
| UC-20 | View Design | Project Member | — |
| UC-21 | Edit Design (includes Validate Hard Constraints; extended by Use Design Assistant) | Design Editor | LLM provider |
| UC-22 | Manage Versions | Design Editor | — |
| UC-23 | Customize Materials and Furniture | Owner, Architect, Designer | — |
| UC-24 | Comment on Design (extended by Mention Member) | Project Member | Email provider |
| UC-25 | Submit Design for Review (includes Validate Hard Constraints) | Owner | Email provider |
| UC-26 | Review Design | Reviewer | Email provider |
| UC-27 | Manage Tasks | Design Editor | — |
| UC-28 | Estimate Cost (includes Calculate Quantities) | Design Editor | — |
| UC-29 | Compare Estimates | Project Member | — |
| UC-30 | Ask Building Rules Assistant | Project Member | LLM provider |
| UC-31 | Run Design Refinement Agent | Owner, Architect | LLM provider |
| UC-32 | Share Design | Owner | — |
| UC-33 | View Shared Design | Guest | — |
| UC-34 | Export Design | Project Member | Email provider |
| UC-35 | Subscribe to Plan | Registered User | Payment, Email provider |
| UC-36 | Change or Cancel Plan | Registered User | Payment provider |
| UC-37 | Renew Subscription | Time | Payment, Email provider |
| UC-38 | View Invoices and Usage | Registered User | — |
| UC-39 | Receive Notifications | Registered User | Email, Push service |
| UC-40 | Manage Notification Preferences | Registered User | — |
| UC-41 | Connect AI Client | Registered User | — |
| UC-42 | Use HouseVision through an AI Client | External AI client | — |
| UC-43 | Manage Reference Data | Content Admin | — |
| UC-44 | Manage Knowledge Base | Content Admin | LLM provider |
| UC-45 | Verify Professional | Content Admin | Email provider |
| UC-46 | Moderate Content | Support | — |
| UC-47 | Manage User Accounts | Support | — |
| UC-48 | Handle Refunds and Reconciliation | Finance | Payment provider |
| UC-49 | Configure Platform | Super Admin | — |
| UC-50 | Purge Expired Data | Time | — |

**UC-17 Generate Designs**

| Field | Description |
| --- | --- |
| Primary actor | Owner (or Architect) |
| Preconditions | Requirements are complete; the Owner's plan has generation runs left; project is not Approved or Archived |
| Main flow | 1. User requests generation. 2. System checks permission, state and quota. 3. System creates a job and reserves a run. 4. System searches for layouts satisfying every hard constraint, reporting progress. 5. System scores candidates by user priorities and selects 3–5 diverse designs. 6. System stores them with requirement version, generator version, settings and seed. 7. System sets status to Designs Generated and notifies the user. |
| Alternative flows | 2a. Quota used up: limit and upgrade shown. 4a. User cancels: run returned. 4b. No valid layout: blocking constraints named; run not counted. 5a. Fewer than three valid designs: only valid ones shown with explanation. |
| Postconditions | Only valid designs are ever presented; the quota count stays consistent. |

**UC-26 Review Design**

| Field | Description |
| --- | --- |
| Primary actor | Reviewer |
| Preconditions | Owner submitted a violation-free version and chose this member as reviewer |
| Main flow | 1. System shows the submitted version, scores, estimate and comments. 2. Reviewer inspects and comments. 3. Reviewer approves. 4. System records the decision with version and time. 5. When all reviewers and the Owner approve the same version, the project becomes Approved. |
| Alternative flows | 3a. Reviewer requests changes: status returns to Design Selected. *a. Design edited during review: new version, approvals reset. |
| Postconditions | A project is never Approved on a version someone did not review. |

### B.5 Activity Diagram — Generate Designs

*[Figure: Figure B.5 · UML activity diagram for UC-17 Generate Designs — see the source doc or docs/diagrams/]*

The activity diagram uses swimlanes for the user and the system. Both failure paths — an exhausted quota and requirements with no valid layout — end without presenting any design, satisfying FR-GEN-33, FR-GEN-34 and NFR-SAFE-02.

### B.6 State Diagram — Project Lifecycle

*[Figure: Figure B.6 · UML state machine for the project lifecycle — see the source doc or docs/diagrams/]*

| From state | Event or guard | To state | Requirement |
| --- | --- | --- | --- |
| (initial) | Project created | Draft | FR-PRJ-01 |
| Draft | Requirements validated and marked complete | Requirements Complete | FR-REQ-28 |
| Requirements Complete | Generation finished | Designs Generated | FR-GEN-05 |
| Designs Generated | Owner selects a design | Design Selected | FR-GEN-27 |
| Designs Generated, Design Selected | Requirements edited | Requirements Complete | FR-REQ-29 |
| Design Selected | Submitted for review with no violations | In Review | FR-COL-28 |
| In Review | A reviewer requests changes | Design Selected | FR-COL-29 |
| In Review | All chosen reviewers and the Owner approve the same version | Approved | FR-COL-30 |
| Approved | Owner reopens the project | Design Selected | FR-PRJ-13 |

Archiving and deletion apply from any state: an archived project is read-only until the Owner restores it to its previous state, and a deleted project stays in trash for 30 days before permanent deletion (FR-PRJ-16 to FR-PRJ-18).

### B.7 Entity-Relationship Diagram

*[Figure: Figure B.7 · Conceptual entity-relationship diagram (crow's foot notation) — see the source doc or docs/diagrams/]*

The conceptual data model shows the 14 core entities and their cardinalities. Project is the central entity: it owns its members, invitations, requirement versions, designs, comment threads and share links.

| Relationship | Cardinality | Meaning |
| --- | --- | --- |
| PLAN – SUBSCRIPTION | 1 : many | A plan is held by many subscriptions |
| USER – SUBSCRIPTION | 1 : many | A user has a history of subscriptions |
| USER – PROJECT | 1 : many | A user owns zero or more projects |
| USER – PROJECT_MEMBER – PROJECT | many : many | Users join projects with a role, resolved through PROJECT_MEMBER |
| PROJECT – INVITATION | 1 : many | A project issues invitations |
| PROJECT – COMMENT_THREAD | 1 : many | A project has discussion threads anchored to design items |
| PROJECT – REQUIREMENT_VERSION | 1 : many | Requirements are versioned per project |
| REGIONAL_RULE_SET – REQUIREMENT_VERSION | 1 : many | Each requirement version is validated against one rule-set version |
| PROJECT – DESIGN | 1 : many | A project has three to five candidates per generation |
| REQUIREMENT_VERSION – DESIGN | 1 : many | Each design traces to the requirement version that produced it |
| PROJECT – SHARE_LINK | 1 : many | A project may have several revocable share links |
| DESIGN – DESIGN_VERSION | 1 : many | Every edit produces a new version; history is append-only |
| DESIGN_VERSION – ESTIMATE | 1 : many | Estimates are immutable snapshots of one version |
| DESIGN_VERSION – REVIEW | 1 : many | Each review decision refers to exactly one version |

This is a conceptual model for requirements analysis. In the implementation, each bounded context owns its own data store; references across contexts (for example REVIEW.reviewer_id to USER) are held as identifiers without database-level foreign keys, and a design version's layout is stored as one document.

## Appendix C: To Be Determined List and Traceability

### C.1 To Be Determined List

| ID | Open item | Owner | Needed by |
| --- | --- | --- | --- |
| TBD-1 | Choose the pilot region and verify its building-rule sources | Project team | Before the first build increment |
| TBD-2 | Final plan limits and prices | Project team | Before the billing increment |
| TBD-3 | Confirm infrastructure and AI budget figures in NFR-COST-01 and NFR-COST-02 | Project team | Before deployment design |
| TBD-4 | Floor limit: keep one to four floors or cap at G+2 | Project team | Before the first build increment |
| TBD-5 | Select the LLM provider | Project team | Before the AI increment |
| TBD-6 | Select the email and map providers | Project team | Before the first build increment |
| TBD-7 | Confirm GST invoice format and current DPDP implementing rules | Project team with guide | Before public launch |

### C.2 Traceability Matrix

| Feature | Functional requirements | Use cases | DFD process | Key non-functional requirements |
| --- | --- | --- | --- | --- |
| 4.1 Identity and Accounts | FR-IDN-01 to 32 | UC-01 to 06 | 1.0 | NFR-SEC-04, 05, 09; NFR-PRIV-01 |
| 4.2 Projects | FR-PRJ-01 to 27 | UC-07 to 10 | 2.0 | NFR-SCAL-06 |
| 4.3 Requirements Capture | FR-REQ-01 to 34 | UC-14, UC-16 | 4.0 | NFR-PERF-06; NFR-CORR-03 |
| 4.4 Site Analysis | FR-SITE-01 to 28 | UC-15 | 4.0, 5.3 | NFR-SAFE-01 |
| 4.5 Design Generation | FR-GEN-01 to 36 | UC-17 to 19 | 5.1 to 5.4 | NFR-PERF-07; NFR-SCAL-03; NFR-REL-04; NFR-CORR-01; NFR-SAFE-02 |
| 4.6 3D Viewer and Editor | FR-EDT-01 to 49 | UC-20 to 23 | 5.5, 5.6 | NFR-PERF-04 to 06; NFR-REL-07; NFR-COMP-02 |
| 4.7 Collaboration | FR-COL-01 to 36 | UC-11 to 13, UC-24 to 27 | 2.0, 5.5 | NFR-PERF-08; NFR-SCAL-04; NFR-REL-08 |
| 4.8 Estimation and Materials | FR-EST-01 to 31 | UC-28, UC-29 | 6.0 | NFR-PERF-09; NFR-CORR-02 |
| 4.9 AI Features | FR-AI-01 to 34 | UC-30, UC-31; extensions of UC-14, 15, 21 | 3.0 | NFR-AIQ-01 to 05; NFR-OBS-07; NFR-COST-02 |
| 4.10 Billing and Plans | FR-BIL-01 to 30 | UC-35 to 38, UC-48 | 8.0 | NFR-SEC-15 |
| 4.11 Notifications | FR-NOT-01 to 28 | UC-39, UC-40 | 9.0 | NFR-PERF-12; NFR-REL-05 |
| 4.12 Export and Sharing | FR-EXP-01 to 28 | UC-32 to 34 | 7.0 | NFR-PERF-11; NFR-COMP-03, 04 |
| 4.13 Integrations | FR-INT-01 to 20 | UC-41, UC-42 | 7.0 | NFR-SEC-09 |
| 4.14 Administration | FR-ADM-01 to 32 | UC-43 to 50 | 10.0 | NFR-SEC-16; NFR-OBS-05 |

### C.3 Requirement Totals

| Category | Count |
| --- | --- |
| Functional requirements | 445 (206 Must, 157 Should, 45 Could, 37 Won't) |
| Non-functional requirements | 94 |
| External interface requirements | 7 user-interface principles plus software and communications interfaces |
| Business rules | 11 |
| Use cases | 50 |

*End of document.*

# Software Requirements Specification for HouseVision

**HouseVision: AI-Based Parametric House Design and Interactive 3D Visualization System**

| Item | Detail |
| --- | --- |
| Version | 1.0 (baseline for review) |
| Prepared by | [Team member names and roll numbers] |
| Organization | Department of Computer Science and Engineering, [College name] |
| Project guide | [Guide name] |
| Date | 16 October 2026 |

### Revision History

| Name | Date | Reason for changes | Version |
| --- | --- | --- | --- |
| Project team | 16-10-2026 | Initial baseline after requirements and analysis phases | 1.0 |

### Table of Contents

1. Introduction
2. Overall Description
3. External Interface Requirements
4. System Features
5. Other Nonfunctional Requirements
6. Other Requirements

Appendix A: Glossary · Appendix B: Analysis Models · Appendix C: To Be Determined List and Traceability

## 1. Introduction

### 1.1 Purpose

This document specifies the software requirements for HouseVision version 1.0, a web platform that turns plot, budget and lifestyle requirements into optimized, validated house designs that homeowners and professionals explore, edit and cost together in interactive 3D. It covers the complete system: user and project management, requirement capture, site analysis, design generation, 3D editing, collaboration, estimation, AI assistance, billing, notifications, export and administration. It states what the system shall do and how well; architecture and implementation are defined in separate design documents.

### 1.2 Document Conventions

- Functional requirements are identified as `FR-<MODULE>-<NN>`, non-functional requirements as `NFR-<CATEGORY>-<NN>`, and use cases as `UC-<NN>`.
- Every functional requirement is a single, testable statement beginning "The system shall" and names no technology.
- Requirement priority uses MoSCoW: **Must** (the product fails without it), **Should** (important but not vital), **Could** (desirable if time allows) and **Won't** (deliberately excluded from this version). Each system feature also carries an overall priority of High, Medium or Low.
- A **conditional Must** is a safety requirement that becomes mandatory whenever its optional parent feature is built.
- Diagrams use UML 2 notation for use case, activity and state diagrams, Yourdon–DeMarco notation for data flow diagrams, and crow's foot notation for the entity-relationship diagram.

### 1.3 Intended Audience and Reading Suggestions

| Reader | Recommended sections |
| --- | --- |
| Project guide and evaluators | 1, 2, Appendix B, then the summaries at the start of each feature in 4 |
| Developers | 2.5, 3, 4, 5 and 6 |
| Testers | 4 (each requirement is a test condition), 5 and Appendix C traceability |
| Future maintainers | 2, 4 and Appendix B |

Readers new to the domain should begin with Appendix A for terms such as setback, floor area ratio and safe bearing capacity.

### 1.4 Product Scope

HouseVision helps families plan an independent house before they commit money to professionals, and helps architects, designers and technicians collaborate on the same model. Its objectives are to:

- capture requirements, including natural-language descriptions, and validate them against regional building rules;
- generate three to five valid, scored and meaningfully different designs using constraint-based optimization;
- let users explore and edit designs in 3D and 2D with CAD-grade precision tools;
- support real-time collaboration with approvals bound to an exact design version;
- estimate material quantities and cost ranges from the design using dated regional prices; and
- provide explainable AI assistance that never acts without human confirmation.

Out of scope for version 1.0: structural design or certification, legal building approval, irregular plots, basements, buildings above four floors, native mobile apps, photorealistic rendering, BIM (IFC) export and payments between users. All site, structural and cost outputs are preliminary guidance.

### 1.5 References

1. IEEE Std 830-1998, *IEEE Recommended Practice for Software Requirements Specifications*.
2. ISO/IEC/IEEE 29148, *Systems and software engineering — Life cycle processes — Requirements engineering*.
3. *Digital Personal Data Protection Act, 2023*, Government of India.
4. IS 1893, *Criteria for Earthquake Resistant Design of Structures*, Bureau of Indian Standards.
5. NIST Special Publication 800-63B, *Digital Identity Guidelines: Authentication and Lifecycle Management*.
6. OWASP Application Security Verification Standard (ASVS) and OWASP Top 10.
7. W3C, *Web Content Accessibility Guidelines (WCAG) 2.1*.
8. OpenAPI Specification 3.x; Khronos glTF 2.0 specification; Autodesk DXF reference.
9. Model Context Protocol specification.
10. HouseVision project proposal report.

## 2. Overall Description

### 2.1 Product Perspective

HouseVision is a new, self-contained web product. It does not replace an existing system; it complements the professionals and tools families already rely on. Its context diagram (DFD Level 0) is given in Appendix B.1.

| Existing approach | What it lacks | How HouseVision relates |
| --- | --- | --- |
| Hiring an architect directly | Expensive and slow at the exploration stage | Gives families a starting point to take to an architect, and lets architects collaborate inside it |
| CAD software | Steep learning curve; no generation or estimate | Exports DXF so professionals continue in their own tools |
| Online floor-plan galleries | Generic plans not fitted to plot, rules or budget | Generates plans for a specific plot under its regional rules |
| Spreadsheet cost estimates | Disconnected from the design; manual | Derives quantities from the design itself |

### 2.2 Product Functions

- Manage accounts, sessions and professional profiles.
- Create projects and manage members with project-specific roles.
- Capture and validate requirements, optionally from natural language.
- Analyse the site: orientation, soil, foundation suggestion, Vastu and sunlight.
- Generate three to five valid, scored designs.
- View and edit designs in 3D and 2D with layers, snapping and versions.
- Collaborate in real time with comments and version-bound approvals.
- Estimate quantities and cost ranges and suggest materials.
- Provide AI assistance with citations and human confirmation.
- Manage subscriptions, notifications, sharing, exports, integrations and administration.

### 2.3 User Classes and Characteristics

| User class | Technical skill | Typical device | Frequency | Key needs | Priority |
| --- | --- | --- | --- | --- | --- |
| Homeowner | Low to moderate; not CAD-literate | Phone for viewing, laptop for setup | Intense for weeks, then rare | Plain language, Indian formats, clear costs | Highest |
| Architect | Expert in CAD and building rules | Desktop or laptop | Daily, many projects | Precision tools, DXF, review workflow | High |
| Designer | Skilled in interiors and visual tools | Desktop or laptop | Frequent in interior phase | Materials, furniture, finishes | Medium |
| Technician | Practical site knowledge | Phone or tablet on site; sometimes weak network | Occasional | Quantities, soil data, services layers | Medium |
| Guest Viewer | Any | Mostly phone | Once or twice | Fast loading without an account | Medium |
| Administrator | High | Desktop | Regular | Safe bulk updates, audit trails | Medium |

### 2.4 Operating Environment

| Layer | Environment |
| --- | --- |
| Client | Latest two versions of Chrome, Edge, Firefox and Safari; WebGL 2 for 3D with a 2D fallback; viewing from 360 px wide, editing from 1280 px |
| Server | Linux containers on a public cloud, deployed in an Indian region for data residency |
| Network | Public internet over HTTPS; usable on 4G mobile connections |

### 2.5 Design and Implementation Constraints

| Category | Constraint |
| --- | --- |
| Regulatory | Compliance with India's Digital Personal Data Protection Act |
| Regulatory | GST-compliant invoicing and Indian rules for recurring payments |
| Regulatory | Outputs are preliminary; the system performs no structural certification |
| Platform | Web browser only in version 1.0 |
| Payments | Card and bank data handled only by the payment provider |
| Standards | OpenAPI for REST APIs; DXF and glTF for exports; WCAG 2.1 AA |
| Geometry | Rectangular plots and rooms; one to four floors |
| Team | Six student developers over about two semesters |
| Budget | Infrastructure and AI costs within stated monthly limits |

### 2.6 User Documentation

| Document | Audience | Form |
| --- | --- | --- |
| Onboarding tour | New homeowners | Guided steps in the application |
| Contextual help | All users | Tooltips explaining terms such as FAR and setbacks |
| Help centre | All users | Searchable articles, English first |
| Editor shortcut reference | Professionals | In-app panel of commands and shortcuts |
| API and MCP documentation | Integrators | Generated from OpenAPI and tool definitions |
| Administrator guide | Administrators | Procedures for reference data, refunds and moderation |

### 2.7 Assumptions and Dependencies

**Assumptions**

| # | Assumption | If false | Mitigation |
| --- | --- | --- | --- |
| A1 | Most target plots are rectangular | Many users cannot be served | State the limit; irregular plots are future scope |
| A2 | Building rules for the initial region can be obtained from public sources | Validation is inaccurate | Launch with one verified pilot region; label rules with source and date |
| A3 | Material prices can be gathered from public schedules of rates and market surveys | Estimates are unreliable | Show price dates; allow user-entered prices |
| A4 | Users have WebGL 2–capable devices | No 3D view | 2D fallback |
| A5 | Users have at least intermittent 4G connectivity | Poor experience | Offline-tolerant editor; lightweight shared views |
| A6 | Architecture students or professionals will help evaluate generated designs | No labelled data for learned ranking | Keep rule-based ranking until data suffices |
| A7 | Homeowners accept preliminary, non-certified guidance | Low trust or misuse | Disclaimers enforced as tested requirements |
| A8 | LLM pricing stays within the AI budget | Costs exceed budget | Usage limits, caching, model routing |

**Dependencies**

| # | Dependency | Used for | If unavailable |
| --- | --- | --- | --- |
| D1 | LLM provider API | Parsing, extraction, assistant, explanations | AI features pause; core works |
| D2 | Payment provider | Subscriptions and refunds | Existing plans continue; upgrades wait |
| D3 | Email provider | Verification and notifications | Retried; in-app notifications continue |
| D4 | Google identity | Sign in with Google | Email login continues |
| D5 | Map provider | Location pin and north suggestion | Region chosen from a list |
| D6 | Browser push services | Push notifications | In-app and email continue |
| D7 | Cloud provider | Hosting | Full outage; covered by backup and recovery targets |
| D8 | Open-source libraries | 3D, PDF, DXF and other features | Versions pinned and scanned for vulnerabilities |

## 3. External Interface Requirements

### 3.1 User Interfaces

| ID | Requirement |
| --- | --- |
| UI-01 | All screens shall follow one consistent design system of colours, typography, spacing and components. |
| UI-02 | Layouts shall support viewing from 360 px wide and full editing from 1280 px wide. |
| UI-03 | All interface outside the 3D canvas shall meet WCAG 2.1 Level AA. |
| UI-04 | Money, areas and dates shall use Indian formats: ₹, lakh/crore, sq ft and DD-MM-YYYY. |
| UI-05 | Every error message shall state what happened and how to fix it. |
| UI-06 | AI-generated content shall be labelled, and AI-filled form fields highlighted. |
| UI-07 | Preliminary-use disclaimers shall appear wherever site, structural or cost results are shown. |

| Screen | Purpose | Use cases |
| --- | --- | --- |
| Dashboard | List, search and filter projects | UC-08 |
| Requirements wizard | Step-by-step brief with optional natural-language input | UC-14, UC-15 |
| Design comparison | Candidates side by side with score breakdowns | UC-17 to UC-19 |
| 3D/2D editor | Viewer, toolbars, layers, properties panel, command line, comments | UC-20 to UC-24 |
| Review screen | Version under review, decisions, comments | UC-25, UC-26 |
| Estimate view | Cost range, stage and material breakdowns | UC-28, UC-29 |
| Shared view | Read-only design for guests | UC-33 |
| Account and billing | Profile, sessions, plan, invoices | UC-04, UC-05, UC-35 to UC-38 |
| Admin console | Reference data, users, moderation, operations | UC-43 to UC-49 |

### 3.2 Hardware Interfaces

HouseVision interacts with no special hardware. Client devices require a GPU supporting WebGL 2; 8 GB of RAM is recommended for editing large designs. Editing uses mouse and keyboard; viewing also supports touch. Printing is performed from exported PDFs at true scale.

### 3.3 Software Interfaces

| External system | Purpose | Protocol and format | Authentication | Failure handling |
| --- | --- | --- | --- | --- |
| LLM provider | Parsing, extraction, answers, embeddings | HTTPS REST, JSON; structured output against schemas | Server-side API key | Timeouts, retries, circuit breaker; AI features pause |
| Payment provider | Subscriptions and refunds | Hosted checkout; REST API; inbound webhooks | Server-side keys; HMAC-signed webhooks | Grace period; daily reconciliation |
| Email provider | Transactional email | HTTPS API; delivery and bounce notifications | API credentials; domain authenticated with SPF, DKIM and DMARC | Retry with backoff; dead-letter queue |
| Google identity | Sign in with Google | OAuth 2.0 / OpenID Connect | Client credentials; ID token signature verified | Email login continues |
| Map provider | Map tiles, location search | HTTPS tile and geocoding requests | Domain-restricted key, or open tiles with attribution | Region list fallback |
| Browser push | Push notifications | Web Push protocol | VAPID key pair | In-app and email continue |
| External AI clients | Integration | Model Context Protocol over HTTPS | OAuth with scoped tokens | Rate limited; never affects core features |
| CAD tools | Continuation of work by professionals | DXF files in real-world units with layers | — | — |
| 3D tools | Model reuse | glTF 2.0 files | — | — |

API keys for external providers shall never be sent to the browser; all calls to these providers pass through the server.

### 3.4 Communications Interfaces

| Interface | Standard |
| --- | --- |
| Web traffic | HTTPS with TLS 1.2 or higher |
| Real-time collaboration | Secure WebSockets (WSS) |
| Inbound webhooks | HTTPS POST with signature verification |
| Character encoding | UTF-8 |
| Time | Stored and exchanged in UTC; displayed in IST or the user's time zone |
| Dates | ISO 8601 |
| Money | Integers in paise with a currency code |
| Lengths | Metres in all exchanges; displayed in the user's chosen unit |
| API description | OpenAPI 3.x for REST; versioned JSON schemas for events |

## 4. System Features

### 4.1 Identity and Accounts

#### 4.1.1 Description and Priority

Lets people register, verify their email, sign in, manage sessions and profiles, and delete their accounts securely. Priority: **High**.

#### 4.1.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| Visitor submits the registration form | System creates the account, sends a verification link and shows the same message whether or not the email exists |
| User enters wrong passwords repeatedly | After 5 failures the account is locked for 15 minutes |
| User requests a password reset | A single-use link valid for 30 minutes is emailed |
| User changes the password | All other sessions end |

#### 4.1.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-IDN-01 | The system shall allow a visitor to register using a name, email address, and password. | Visitor | Must |
| FR-IDN-02 | The system shall require a user to verify their email address before creating a project. | User | Must |
| FR-IDN-03 | The system shall send an email verification link that expires after 24 hours. | System | Must |
| FR-IDN-04 | The system shall allow a user to request a new verification link, at most 3 times per hour. | User | Should |
| FR-IDN-05 | The system shall respond to a registration attempt using an already-registered email with the same message shown for a new registration. | System | Must |
| FR-IDN-06 | The system shall require the user to choose an account type during registration: Homeowner or Professional (Architect, Designer, Technician). | Visitor | Must |
| FR-IDN-07 | The system shall require passwords to be at least 10 characters long. | System | Must |
| FR-IDN-08 | The system shall reject passwords that appear in known data-breach lists. | System | Should |
| FR-IDN-09 | The system shall never store passwords in readable form. | System | Must |
| FR-IDN-10 | The system shall allow a user to log in using their email address and password. | User | Must |
| FR-IDN-11 | The system shall allow a user to log in using their Google account. | User | Should |
| FR-IDN-12 | The system shall display the same error message for an unknown email and for a wrong password. | System | Must |
| FR-IDN-13 | The system shall lock an account for 15 minutes after 5 consecutive failed login attempts. | System | Must |
| FR-IDN-14 | The system shall keep a user logged in on a device for up to 30 days unless they log out. | User | Should |
| FR-IDN-15 | The system shall allow a user to log out of the current device. | User | Must |
| FR-IDN-16 | The system shall allow a user to view their active sessions and log out of all devices. | User | Should |
| FR-IDN-17 | The system shall end all of a user's sessions when their password is changed. | System | Must |
| FR-IDN-18 | The system shall allow a user to request a password reset link by email, showing the same confirmation whether or not the email is registered. | User | Must |
| FR-IDN-19 | The system shall make a password reset link usable only once and invalid after 30 minutes. | System | Must |
| FR-IDN-20 | The system shall require a logged-in user to enter their current password before changing it. | User | Must |
| FR-IDN-21 | The system shall allow a user to enable two-factor authentication using an authenticator app. | User | Could |
| FR-IDN-22 | The system shall allow a user to view and edit their name, phone number, and profile photo. | User | Must |
| FR-IDN-23 | The system shall require verification of a new email address before it replaces the current one. | User | Should |
| FR-IDN-24 | The system shall allow a professional user to add a registration number, firm name, years of experience, and portfolio link. | Professional | Should |
| FR-IDN-25 | The system shall display a "Verified Professional" badge only after an administrator approves the user's credentials. | Admin | Could |
| FR-IDN-26 | The system shall allow a user to delete their account and shall remove their personal data within 30 days. | User | Must |
| FR-IDN-27 | The system shall require a user to transfer or delete projects they own before deleting their account. | User | Should |
| FR-IDN-28 | The system shall allow a user to download a copy of their personal data. | User | Could |
| FR-IDN-29 | The system shall allow an administrator to deactivate an account, which prevents login and ends all its sessions. | Admin | Must |
| FR-IDN-30 | The system shall record security events (logins, failed logins, password changes) and show them to the user. | User | Should |
| FR-IDN-31 | The system shall allow login using a phone number and SMS one-time password. | User | Won't |
| FR-IDN-32 | The system shall support enterprise single sign-on for architecture firms. | Firm | Won't |

### 4.2 Projects

#### 4.2.1 Description and Priority

Lets users create and manage house projects through a defined status lifecycle, with exactly one Owner, soft deletion and plan-based limits. Priority: **High**.

#### 4.2.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| Verified user creates a project | Project is created in Draft status with the user as Owner |
| Designs finish generating elsewhere | Project status changes automatically to Designs Generated |
| Owner deletes a project | Project moves to trash, recoverable for 30 days; members are notified |
| Owner reaches the plan's project limit | System explains the limit and offers an upgrade |

#### 4.2.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-PRJ-01 | The system shall allow a verified user to create a project by entering a project name. | User | Must |
| FR-PRJ-02 | The system shall require the user to select the project's city or region. | User | Must |
| FR-PRJ-03 | The system shall allow the user to mark the plot's location on a map. | User | Should |
| FR-PRJ-04 | The system shall allow the user to add a description to a project. | User | Could |
| FR-PRJ-05 | The system shall make the user who creates a project its Owner. | System | Must |
| FR-PRJ-06 | The system shall display a list of all projects the user owns or is a member of. | User | Must |
| FR-PRJ-07 | The system shall show each project's name, region, status, the user's role, last-updated time, and a preview image in the list. | User | Should |
| FR-PRJ-08 | The system shall allow the user to search their projects by name. | User | Should |
| FR-PRJ-09 | The system shall allow the user to filter their projects by status and by their role. | User | Should |
| FR-PRJ-10 | The system shall allow the user to sort their projects by name, creation date, or last-updated time. | User | Could |
| FR-PRJ-11 | The system shall track each project's status as one of: Draft, Requirements Complete, Designs Generated, Design Selected, In Review, Approved. | System | Must |
| FR-PRJ-12 | The system shall update a project's status automatically when the corresponding action is completed in another module. | System | Must |
| FR-PRJ-13 | The system shall prevent changes to an Approved project until the Owner reopens it. | Owner | Should |
| FR-PRJ-14 | The system shall allow the Owner to edit the project's name, description, and location. | Owner | Must |
| FR-PRJ-15 | The system shall allow a user to duplicate a project, copying its requirements but not its members or comments. | User | Should |
| FR-PRJ-16 | The system shall allow the Owner to archive a project, making it read-only and hiding it from the default project list. | Owner | Should |
| FR-PRJ-17 | The system shall allow the Owner to restore an archived project. | Owner | Should |
| FR-PRJ-18 | The system shall move a deleted project to trash, allow the Owner to recover it for 30 days, and then delete it permanently. | Owner | Must |
| FR-PRJ-19 | The system shall require the Owner to type the project's name to confirm deletion. | Owner | Should |
| FR-PRJ-20 | The system shall notify all project members when a project is archived or deleted. | System | Should |
| FR-PRJ-21 | The system shall allow the Owner to transfer ownership to an existing project member, effective only after that member accepts. | Owner | Should |
| FR-PRJ-22 | The system shall ensure every project has exactly one Owner at all times. | System | Must |
| FR-PRJ-23 | The system shall record a project activity history showing who performed each action and when, visible to project members. | Member | Should |
| FR-PRJ-24 | The system shall limit the number of active projects a user can own according to their subscription plan. | System | Must |
| FR-PRJ-25 | The system shall inform a user who reaches their project limit and offer an upgrade. | System | Should |
| FR-PRJ-26 | The system shall allow users to organize projects into folders. | User | Won't |
| FR-PRJ-27 | The system shall support firm workspaces where all employees share access to the firm's projects. | Firm | Won't |

### 4.3 Requirements Capture

#### 4.3.1 Description and Priority

Captures the house brief and validates it against regional rules, rejecting impossible input (hard constraints) and warning on concerns (soft constraints). Priority: **High**.

#### 4.3.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| User enters plot, floors and built-up area | Each field is validated immediately; per-floor area is checked against the buildable area after setbacks |
| Requirements break a hard constraint | Input is rejected with an explanation and at least one suggested fix |
| Budget is below the estimated minimum | A warning is shown, but the user may continue |
| User marks requirements complete | Project status becomes Requirements Complete |

#### 4.3.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-REQ-01 | The system shall allow the user to enter the plot's width and length. | User | Must |
| FR-REQ-02 | The system shall allow the user to choose feet or metres and shall display all measurements in the chosen unit. | User | Must |
| FR-REQ-03 | The system shall display the calculated plot area. | System | Should |
| FR-REQ-04 | The system shall allow the user to enter the required total built-up area. | User | Must |
| FR-REQ-05 | The system shall allow the user to select between 1 and 4 floors. | User | Must |
| FR-REQ-06 | The system shall allow the user to enter a budget in Indian Rupees. | User | Must |
| FR-REQ-07 | The system shall allow the user to select a construction type from a defined list. | User | Must |
| FR-REQ-08 | The system shall ask whether the budget includes interiors and finishes or covers construction only. | User | Should |
| FR-REQ-09 | The system shall allow the user to enter the number of bedrooms, bathrooms, and kitchens. | User | Must |
| FR-REQ-10 | The system shall allow the user to specify how many bedrooms have attached bathrooms. | User | Should |
| FR-REQ-11 | The system shall allow the user to choose whether living and dining areas are combined or separate. | User | Should |
| FR-REQ-12 | The system shall allow the user to enter the number of car parking slots, including zero. | User | Must |
| FR-REQ-13 | The system shall allow the user to select additional rooms from: puja room, study, store, balcony, utility area, guest room. | User | Should |
| FR-REQ-14 | The system shall allow the user to set a minimum size for specific rooms. | User | Could |
| FR-REQ-15 | The system shall allow the user to require specific rooms on a specific floor. | User | Should |
| FR-REQ-16 | The system shall allow the user to select an architectural style. | User | Must |
| FR-REQ-17 | The system shall allow the user to rank their priorities among budget, space, natural light, and Vastu. | User | Should |
| FR-REQ-18 | The system shall allow the user to turn Vastu compliance on or off. | User | Should |
| FR-REQ-19 | The system shall allow the user to enter additional preferences as free text of up to 1,000 characters. | User | Should |
| FR-REQ-20 | The system shall validate each field as the user enters it and show any error next to that field. | System | Must |
| FR-REQ-21 | The system shall reject a requirement whose built-up area per floor exceeds the buildable area after the region's setbacks. | System | Must |
| FR-REQ-22 | The system shall reject a requirement whose total built-up area exceeds the region's maximum floor area ratio. | System | Must |
| FR-REQ-23 | The system shall reject a requirement whose requested rooms cannot fit within the built-up area at their minimum sizes. | System | Must |
| FR-REQ-24 | The system shall warn, without blocking, when the budget is below the estimated minimum cost for the region and construction type. | System | Must |
| FR-REQ-25 | The system shall suggest at least one change that would make a rejected requirement valid. | System | Should |
| FR-REQ-26 | The system shall display the regional rules applied to the project, including setbacks and floor area ratio. | System | Should |
| FR-REQ-27 | The system shall save the requirements form automatically while the user fills it in. | System | Should |
| FR-REQ-28 | The system shall allow the user to mark requirements complete only when all hard constraints are satisfied. | User | Must |
| FR-REQ-29 | The system shall warn the user, before saving changed requirements, that existing designs will be marked outdated. | System | Must |
| FR-REQ-30 | The system shall keep every saved version of a project's requirements and link each design to the version it was generated from. | System | Should |
| FR-REQ-31 | The system shall accept values pre-filled by AI features, mark them visually, and require the user to confirm them. | User | Should |
| FR-REQ-32 | The system shall allow an Architect member to override the region's setback values with a written justification recorded in the project history. | Architect | Could |
| FR-REQ-33 | The system shall support irregular, non-rectangular plot shapes. | User | Won't |
| FR-REQ-34 | The system shall support basement levels. | User | Won't |

### 4.4 Site Analysis

#### 4.4.1 Description and Priority

Turns facts about the plot — orientation, soil and location — into risks, a foundation suggestion, Vastu scores and sunlight analysis. All outputs are advisory. Priority: **Medium**.

#### 4.4.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| User sets north and road-facing sides | Orientation is stored for generation, Vastu and sunlight |
| User marks soil as unknown | A conservative regional default is applied, labelled "assumed", and a soil test is recommended |
| Soil and floor data are complete | A foundation type is suggested with its reason and the preliminary-use statement |
| User picks a date and time | Sun position and shadows are shown in 3D |

#### 4.4.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-SITE-01 | The system shall allow the user to set the direction of north relative to the plot. | User | Must |
| FR-SITE-02 | The system shall allow the user to select which sides of the plot face a road, including more than one side for corner plots. | User | Must |
| FR-SITE-03 | The system shall suggest the north direction when the plot's location has been marked on the map. | System | Could |
| FR-SITE-04 | The system shall allow the user to select the soil type from: sandy, clayey, silty, gravelly, rocky, expansive (black cotton), or unknown. | User | Must |
| FR-SITE-05 | The system shall allow the user to enter the safe bearing capacity from a soil test report. | User | Should |
| FR-SITE-06 | The system shall allow the user to enter the groundwater depth. | User | Should |
| FR-SITE-07 | The system shall apply a conservative regional default when a soil value is unknown and label it as assumed. | System | Must |
| FR-SITE-08 | The system shall accept soil values extracted from an uploaded soil report and require the user to confirm them. | User | Should |
| FR-SITE-09 | The system shall show the source of each soil value: entered by the user, extracted from a report, or a regional default. | System | Should |
| FR-SITE-10 | The system shall suggest a likely foundation type (isolated footing, combined footing, raft, or pile) based on soil, number of floors, and construction type. | System | Must |
| FR-SITE-11 | The system shall explain the reason for each foundation suggestion. | System | Must |
| FR-SITE-12 | The system shall flag site risks, including low bearing capacity, expansive soil, and high groundwater. | System | Must |
| FR-SITE-13 | The system shall display the region's seismic zone and indicate that earthquake-resistant construction is required where applicable. | System | Should |
| FR-SITE-14 | The system shall provide the suggested foundation type to cost estimation. | System | Must |
| FR-SITE-15 | The system shall display, on every site analysis result, that the result is preliminary and that a soil test and structural design by a qualified engineer are required. | System | Must |
| FR-SITE-16 | The system shall recommend a soil test when any soil value is assumed. | System | Should |
| FR-SITE-17 | The system shall calculate a Vastu score for each design when the user has enabled Vastu. | System | Should |
| FR-SITE-18 | The system shall list each Vastu rule checked, whether the design passes it, and what the rule means. | System | Should |
| FR-SITE-19 | The system shall suggest a change that would satisfy a failed Vastu rule. | System | Could |
| FR-SITE-20 | The system shall provide Vastu rules to design generation as preferences weighted by the user's priority ranking. | System | Should |
| FR-SITE-21 | The system shall calculate the sun's position for the plot's location at any chosen date and time. | System | Should |
| FR-SITE-22 | The system shall display shadows in the 3D view for the chosen date and time. | User | Should |
| FR-SITE-23 | The system shall calculate a daylight score for each room for summer and winter. | System | Should |
| FR-SITE-24 | The system shall flag any habitable room that has no window on an exterior wall. | System | Must |
| FR-SITE-25 | The system shall check whether each bedroom and living area has openings on more than one wall for cross-ventilation. | System | Could |
| FR-SITE-26 | The system shall animate the sun's path across a chosen day. | User | Could |
| FR-SITE-27 | The system shall simulate wind flow around and through the building. | System | Won't |
| FR-SITE-28 | The system shall assess flood risk using geographic data. | System | Won't |

### 4.5 Design Generation

#### 4.5.1 Description and Priority

Generates three to five valid, scored and meaningfully different house designs from completed requirements. Every hard constraint is a validity check and every soft constraint contributes to the score. This is the core feature. Priority: **High**.

#### 4.5.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| Owner requests generation | Permission, project state and quota are checked; a background job starts and reports progress |
| Generation completes | 3–5 diverse designs with score breakdowns are stored; status becomes Designs Generated; user is notified |
| No valid layout exists | System names the constraints most likely blocking a solution; no run is counted |
| Owner selects a candidate | That design becomes the project design; status becomes Design Selected |

The complete flow is shown as an activity diagram in Appendix B.5.

#### 4.5.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-GEN-01 | The system shall allow design generation to start only when the project's requirements are marked complete. | Owner | Must |
| FR-GEN-02 | The system shall run generation in the background while the user continues using the application. | System | Must |
| FR-GEN-03 | The system shall show the progress of a running generation. | System | Should |
| FR-GEN-04 | The system shall allow the user to cancel a running generation. | User | Should |
| FR-GEN-05 | The system shall notify the user when generation is complete. | System | Should |
| FR-GEN-06 | The system shall limit the number of generation runs per period according to the user's plan. | System | Must |
| FR-GEN-07 | The system shall ensure no two rooms on the same floor overlap. | System | Must |
| FR-GEN-08 | The system shall ensure every room lies entirely within the buildable area. | System | Must |
| FR-GEN-09 | The system shall ensure every room meets its minimum size, including minimums set by the user. | System | Must |
| FR-GEN-10 | The system shall ensure every room can be reached from the main entrance through doors. | System | Must |
| FR-GEN-11 | The system shall place the main entrance on a road-facing side of the plot. | System | Must |
| FR-GEN-12 | The system shall place the staircase in the same position on every floor it connects. | System | Must |
| FR-GEN-13 | The system shall, for load-bearing construction, place upper-floor walls directly above lower-floor walls. | System | Must |
| FR-GEN-14 | The system shall ensure every habitable room has a window on an exterior wall. | System | Must |
| FR-GEN-15 | The system shall ensure every attached bathroom shares a wall and a door with its bedroom. | System | Must |
| FR-GEN-16 | The system shall place rooms required on a specific floor on that floor. | System | Must |
| FR-GEN-17 | The system shall place parking on the ground floor with direct access from a road-facing side. | System | Must |
| FR-GEN-18 | The system shall score each design on space efficiency, approximate cost, natural light, room adjacency preferences, and Vastu when enabled. | System | Must |
| FR-GEN-19 | The system shall weight these scores according to the user's priority ranking. | System | Must |
| FR-GEN-20 | The system shall present between 3 and 5 designs when at least 3 valid designs exist. | System | Must |
| FR-GEN-21 | The system shall ensure the presented designs differ meaningfully from each other. | System | Should |
| FR-GEN-22 | The system shall label each design with its optimization focus, such as budget-focused or light-focused. | System | Should |
| FR-GEN-23 | The system shall mark one design as the best overall match for the user's priorities. | System | Should |
| FR-GEN-24 | The system shall display each design's score breakdown. | System | Must |
| FR-GEN-25 | The system shall display the candidate designs side by side, showing each one's floor plan, scores, approximate cost, and total area. | User | Should |
| FR-GEN-26 | The system shall allow the user to preview each candidate in 2D and 3D before selecting it. | User | Should |
| FR-GEN-27 | The system shall allow the Owner to select one candidate as the project's design. | Owner | Must |
| FR-GEN-28 | The system shall keep unselected candidates available until the requirements change. | System | Should |
| FR-GEN-29 | The system shall allow the user to generate a new set of candidates for the same requirements. | User | Must |
| FR-GEN-30 | The system shall allow the user to lock selected rooms and regenerate the rest of the layout. | User | Could |
| FR-GEN-31 | The system shall produce an identical design when given the same requirements, settings, and random seed. | System | Must |
| FR-GEN-32 | The system shall record, with each design, the requirement version, generator version, and settings used to create it. | System | Should |
| FR-GEN-33 | The system shall, when no valid design can be found, inform the user and identify the constraints most likely preventing a solution. | System | Must |
| FR-GEN-34 | The system shall, when fewer than 3 valid designs are found, present only the valid designs and explain why there are fewer. | System | Must |
| FR-GEN-35 | The system shall generate non-rectangular rooms and curved walls. | System | Won't |
| FR-GEN-36 | The system shall generate multiple separate buildings on one plot. | System | Won't |

### 4.6 3D Viewer and Editor

#### 4.6.1 Description and Priority

Lets users view designs in 3D, 2D plan and section views and edit them with CAD-style tools. Every view is drawn from the same layout data, and every change is a recorded, undoable action whatever its source. Priority: **High**.

#### 4.6.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| User drags a room edge | Change is recorded, hard constraints are checked within 200 ms, and all views, scores and cost preview update |
| An edit causes a violation | Violation is highlighted and explained; the design can be saved only as a draft |
| User presses undo | That user's last action is reversed |
| User without edit permission opens a design | Design is shown read-only |

#### 4.6.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-01 | The system shall display the selected design as an interactive 3D model. | User | Must |
| FR-EDT-02 | The system shall allow the user to rotate, zoom, and pan the view using a mouse or touch gestures. | User | Must |
| FR-EDT-03 | The system shall provide preset front, rear, left, right, and top views. | User | Must |
| FR-EDT-04 | The system shall allow the user to show or hide individual floors. | User | Must |
| FR-EDT-05 | The system shall allow the user to walk through the design at eye level. | User | Could |
| FR-EDT-06 | The system shall allow the user to switch between perspective and orthographic views. | User | Should |
| FR-EDT-07 | The system shall display a 2D floor plan for each floor, showing room names and dimensions. | User | Must |
| FR-EDT-08 | The system shall display a section view along a line chosen by the user. | User | Should |
| FR-EDT-09 | The system shall reflect any change made in one view in all other views. | System | Must |
| FR-EDT-10 | The system shall allow the user to select a room, wall, door, window, staircase, or furniture item by clicking it. | User | Must |
| FR-EDT-11 | The system shall allow the user to select multiple items by dragging a selection box. | User | Could |
| FR-EDT-12 | The system shall highlight the selected item and display its properties in a properties panel. | User | Must |
| FR-EDT-13 | The system shall allow the user to move a room. | User | Must |
| FR-EDT-14 | The system shall allow the user to resize a room by dragging its edges or by entering exact dimensions. | User | Must |
| FR-EDT-15 | The system shall allow the user to add, move, resize, and remove doors and windows on walls. | User | Must |
| FR-EDT-16 | The system shall allow the user to change a room's type and name. | User | Should |
| FR-EDT-17 | The system shall allow the user to add and remove rooms. | User | Should |
| FR-EDT-18 | The system shall apply every change, whether made by mouse, typed command, AI assistant, or collaborator, as a recorded action that can be undone. | System | Must |
| FR-EDT-19 | The system shall allow the user to undo and redo at least their last 100 actions. | User | Must |
| FR-EDT-20 | The system shall provide a command line that accepts typed commands such as MOVE and DIM. | User | Should |
| FR-EDT-21 | The system shall provide keyboard shortcuts for common actions. | User | Should |
| FR-EDT-22 | The system shall display a grid with adjustable spacing. | User | Should |
| FR-EDT-23 | The system shall snap moved and resized items to the grid when snapping is on. | User | Should |
| FR-EDT-24 | The system shall snap to wall endpoints, midpoints, and corners when object snap is on. | User | Should |
| FR-EDT-25 | The system shall restrict movement to horizontal or vertical when ortho mode is on. | User | Could |
| FR-EDT-26 | The system shall measure and display the distance between two points chosen by the user. | User | Should |
| FR-EDT-27 | The system shall display dimension lines that update automatically when items change. | System | Should |
| FR-EDT-28 | The system shall allow the user to add text annotations attached to positions in the design. | User | Should |
| FR-EDT-29 | The system shall organize design elements into layers: Structure, Doors & Windows, Electrical, Plumbing, Furniture, and Annotations. | System | Should |
| FR-EDT-30 | The system shall allow the user to hide, show, and lock each layer. | User | Should |
| FR-EDT-31 | The system shall allow the user to place electrical points (switches, sockets, lights) and plumbing points (taps, drains) as symbols. | User | Could |
| FR-EDT-32 | The system shall provide a library of reusable components, including door types, window types, and staircase types. | User | Should |
| FR-EDT-33 | The system shall update every instance of a component when its definition is edited. | System | Could |
| FR-EDT-34 | The system shall allow the user to change the material of floors, walls, and roofs from a catalog. | User | Must |
| FR-EDT-35 | The system shall show the estimated cost change when a material is changed. | System | Should |
| FR-EDT-36 | The system shall allow the user to place furniture from a library. | User | Should |
| FR-EDT-37 | The system shall automatically place basic furniture in each room. | System | Could |
| FR-EDT-38 | The system shall check all hard constraints after every edit and highlight any violations. | System | Must |
| FR-EDT-39 | The system shall explain each violation in plain language. | System | Must |
| FR-EDT-40 | The system shall allow a design with violations to be saved as a draft but prevent it from being submitted for review or approval until all violations are resolved. | System | Must |
| FR-EDT-41 | The system shall update the design's scores after each edit. | System | Should |
| FR-EDT-42 | The system shall save edits automatically. | System | Must |
| FR-EDT-43 | The system shall allow the user to save a named version of the design. | User | Should |
| FR-EDT-44 | The system shall allow the user to view the version history and restore an earlier version. | User | Should |
| FR-EDT-45 | The system shall allow the user to compare two versions with the differences highlighted. | User | Could |
| FR-EDT-46 | The system shall display the design in read-only mode for users without edit permission. | System | Must |
| FR-EDT-47 | The system shall render photorealistic images using ray tracing. | System | Won't |
| FR-EDT-48 | The system shall support virtual-reality headsets. | User | Won't |
| FR-EDT-49 | The system shall import DXF files. | User | Won't |

### 4.7 Collaboration

#### 4.7.1 Description and Priority

Lets an owner invite architects, designers and technicians with project-specific roles, edit together in real time, discuss through pinned comments, and approve designs against an exact version. Priority: **High**.

#### 4.7.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| Owner invites a person by email | Invitation valid for 7 days is sent; a person without an account can register through it |
| Two members edit the same design at once | All members converge on the same design; unrelated changes are kept |
| Owner submits a version for review | Chosen reviewers are notified; status becomes In Review |
| The design is edited during review | A new version is created and all approvals are reset |

#### 4.7.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-COL-01 | The system shall allow the Owner to invite a person to a project by email, with a chosen project role. | Owner | Must |
| FR-COL-02 | The system shall support these project roles: Owner, Architect, Designer, Technician, Viewer. | System | Must |
| FR-COL-03 | The system shall allow an invited person without an account to register through the invitation and then join the project. | Visitor | Must |
| FR-COL-04 | The system shall expire an invitation after 7 days. | System | Should |
| FR-COL-05 | The system shall allow the invited person to accept or decline an invitation. | Invitee | Must |
| FR-COL-06 | The system shall allow the Owner to cancel a pending invitation. | Owner | Should |
| FR-COL-07 | The system shall allow the Owner to change a member's role. | Owner | Must |
| FR-COL-08 | The system shall allow the Owner to remove a member, who shall lose access immediately. | Owner | Must |
| FR-COL-09 | The system shall allow a member other than the Owner to leave a project. | Member | Should |
| FR-COL-10 | The system shall allow the Architect, Designer, and Technician roles to be given only to users with the matching professional account type. | System | Should |
| FR-COL-11 | The system shall allow inviting collaborators only on plans that include collaboration, and shall limit the number of members according to the plan. | System | Must |
| FR-COL-12 | The system shall grant each project role the permissions defined in the project permission matrix (Section 6.1). | System | Must |
| FR-COL-13 | The system shall restrict which layers each role can edit, so that each professional edits only their own discipline's layers. | System | Should |
| FR-COL-14 | The system shall show changes made by one member to all other members viewing the same design within seconds. | System | Must |
| FR-COL-15 | The system shall show which members are currently viewing the design. | System | Should |
| FR-COL-16 | The system shall show other members' selected items, labelled with their name and color. | System | Could |
| FR-COL-17 | The system shall ensure that when members change the design at the same time, every member ends up with the same design and no member's unrelated changes are lost. | System | Must |
| FR-COL-18 | The system shall allow a member to keep editing during a brief connection loss and shall sync their changes when the connection returns. | System | Should |
| FR-COL-19 | The system shall make a member's undo reverse only that member's own actions. | System | Must |
| FR-COL-20 | The system shall allow a member to temporarily lock an item so others cannot change it. | Member | Could |
| FR-COL-21 | The system shall allow a member to add a comment attached to a location or item in the 2D or 3D view. | Member | Must |
| FR-COL-22 | The system shall allow members to reply to comments, forming threads. | Member | Must |
| FR-COL-23 | The system shall notify a member when they are mentioned in a comment. | System | Should |
| FR-COL-24 | The system shall allow a member to mark a thread as resolved and to reopen it. | Member | Should |
| FR-COL-25 | The system shall allow members to filter comments by status, author, and floor. | Member | Could |
| FR-COL-26 | The system shall allow members to attach images to comments. | Member | Could |
| FR-COL-27 | The system shall keep a comment attached to its item when the item moves and shall keep the comment, marked "item removed," when the item is deleted. | System | Should |
| FR-COL-28 | The system shall allow the Owner to submit a design version for review and choose the reviewers from the project members. | Owner | Must |
| FR-COL-29 | The system shall allow each reviewer to approve the version or request changes with a comment. | Reviewer | Must |
| FR-COL-30 | The system shall mark a project Approved only when all chosen reviewers and the Owner have approved the same version. | System | Must |
| FR-COL-31 | The system shall create a new version and reset all approvals when a design under review is edited. | System | Must |
| FR-COL-32 | The system shall record each review decision with the reviewer, the version reviewed, and the time. | System | Must |
| FR-COL-33 | The system shall allow a member to create a task linked to an item or comment, assign it to another member, and set a due date. | Member | Could |
| FR-COL-34 | The system shall support voice and video calls between members. | Member | Won't |
| FR-COL-35 | The system shall provide a general project chat. | Member | Won't |
| FR-COL-36 | The system shall provide a marketplace where owners can find and hire professionals. | Owner | Won't |

### 4.8 Estimation and Materials

#### 4.8.1 Description and Priority

Derives material quantities from the design, prices them with dated regional data, and presents cost as a range with stage-wise breakdowns and material suggestions. Estimates are preliminary and immutable once saved. Priority: **High**.

#### 4.8.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| User requests an estimate | Quantities are calculated, priced, shown as a low/likely/high range with the price date and disclaimer, and saved as a snapshot |
| User changes a material in the editor | Estimated cost change appears within seconds |
| User re-estimates later | A new snapshot is created; earlier snapshots are unchanged |
| Prices are older than 90 days | A staleness warning is shown |

#### 4.8.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EST-01 | The system shall calculate material quantities from the design's geometry, including concrete, steel, cement, sand, aggregate, bricks or blocks, plaster, flooring, paint, doors, and windows. | System | Must |
| FR-EST-02 | The system shall include foundation quantities based on the foundation type suggested by site analysis. | System | Must |
| FR-EST-03 | The system shall adjust steel quantities for the region's seismic zone. | System | Should |
| FR-EST-04 | The system shall add a wastage allowance for each material. | System | Should |
| FR-EST-05 | The system shall show how each quantity was calculated. | User | Must |
| FR-EST-06 | The system shall price quantities using the material price catalog for the project's region. | System | Must |
| FR-EST-07 | The system shall include labour costs based on the region and construction type. | System | Must |
| FR-EST-08 | The system shall display the date of the prices used in each estimate. | System | Must |
| FR-EST-09 | The system shall warn when the prices used are more than 90 days old. | System | Should |
| FR-EST-10 | The system shall allow the Owner or a Technician to enter their own price for an item, marked as a user-entered price. | Owner, Technician | Should |
| FR-EST-11 | The system shall include taxes as configured in the price catalog. | System | Should |
| FR-EST-12 | The system shall show the total cost as a range with low, likely, and high values. | System | Must |
| FR-EST-13 | The system shall add a contingency allowance that the user can adjust. | User | Should |
| FR-EST-14 | The system shall break down cost by construction stage: foundation, structure, masonry, plastering, flooring, finishing, doors and windows, electrical and plumbing. | System | Must |
| FR-EST-15 | The system shall break down cost by material. | System | Should |
| FR-EST-16 | The system shall compare the estimate with the user's budget, taking into account whether the budget includes interiors. | System | Must |
| FR-EST-17 | The system shall display each category's share of the total cost as a chart. | System | Could |
| FR-EST-18 | The system shall display on every estimate that it is a preliminary estimate and not a professional quotation. | System | Must |
| FR-EST-19 | The system shall suggest materials in economy, standard, and premium quality tiers. | System | Must |
| FR-EST-20 | The system shall suggest materials suited to the site's soil, groundwater, and climate conditions. | System | Should |
| FR-EST-21 | The system shall compare alternative materials side by side by cost, durability, thermal performance, and construction time. | User | Should |
| FR-EST-22 | The system shall explain why each material is suggested. | System | Must |
| FR-EST-23 | The system shall allow the user to apply a suggested material to the design in one action. | User | Should |
| FR-EST-24 | The system shall save each estimate as a snapshot linked to the exact design version and the prices used. | System | Must |
| FR-EST-25 | The system shall allow the user to re-estimate with current prices while keeping earlier snapshots. | User | Must |
| FR-EST-26 | The system shall compare two estimates and show whether each difference comes from a design change or a price change. | User | Could |
| FR-EST-27 | The system shall update the estimated cost within seconds after a material or design change in the editor. | System | Should |
| FR-EST-28 | The system shall provide a fast approximate cost to design generation for scoring. | System | Must |
| FR-EST-29 | The system shall perform structural design calculations, such as beam sizing and bar bending schedules. | System | Won't |
| FR-EST-30 | The system shall collect quotes from contractors. | Owner | Won't |
| FR-EST-31 | The system shall fetch live prices from suppliers. | System | Won't |

### 4.9 AI Features

#### 4.9.1 Description and Priority

Provides explainable AI assistance: natural-language requirement parsing, soil-report extraction, a building-rules assistant that answers only from cited documents, design ranking, plain-language explanations and a design assistant. AI proposes; the user and the design engine decide. Priority: **Medium**.

#### 4.9.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| User types a house description | Parsed values fill the requirements form, highlighted, awaiting the user's confirmation |
| User asks a building-rules question | Answer is given from the knowledge base with citations, or the system states it does not know |
| User asks the assistant to change the design | Proposed editor actions are shown for acceptance or rejection |
| The LLM service is unavailable | All non-AI features continue; the user is told AI features are temporarily unavailable |

#### 4.9.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-01 | The system shall convert a user's natural-language house description into values in the requirements form. | User | Must |
| FR-AI-02 | The system shall identify required information missing from the description and ask the user for it. | System | Should |
| FR-AI-03 | The system shall recognize different names for the same room, such as "pooja room," "mandir," and "prayer room," as one room type. | System | Should |
| FR-AI-04 | The system shall accept descriptions written in English, Hindi, or a mix of both. | User | Should |
| FR-AI-05 | The system shall never apply parsed values to the requirements without the user's confirmation. | System | Must |
| FR-AI-06 | The system shall extract soil type, safe bearing capacity, and groundwater depth from an uploaded soil report. | User | Should |
| FR-AI-07 | The system shall show where in the uploaded document each extracted value was found. | System | Should |
| FR-AI-08 | The system shall extract a room list and approximate arrangement from a photo of a hand-drawn sketch, for use as hints in design generation. | User | Could |
| FR-AI-09 | The system shall answer questions about building rules, Vastu, and materials using only the documents in its knowledge base. | User | Must |
| FR-AI-10 | The system shall cite the source document and section for each answer. | System | Must |
| FR-AI-11 | The system shall state that it does not know when the knowledge base does not contain the answer. | System | Must |
| FR-AI-12 | The system shall answer questions about a project's history, using its comments, versions, and review decisions, only for members of that project. | Member | Should |
| FR-AI-13 | The system shall rank candidate designs by combining their scores according to the user's priorities. | System | Must |
| FR-AI-14 | The system shall record which designs users select, edit, and reject, as signals for improving ranking. | System | Should |
| FR-AI-15 | The system shall use a learned ranking model only when it performs better than the rule-based ranking on held-out evaluation data. | System | Should |
| FR-AI-16 | The system shall generate a plain-language explanation for each candidate design, based only on its actual scores and properties. | System | Should |
| FR-AI-17 | The system shall allow a user to opt out of having their choices used to improve ranking. | User | Should |
| FR-AI-18 | The system shall convert a user's chat instructions about the design into editor actions. | User | Should |
| FR-AI-19 | The system shall show changes proposed by the assistant for the user to accept or reject before they are applied. | System | Must |
| FR-AI-20 | The system shall allow the user to give the assistant a goal, such as "reduce cost below ₹25 lakh while keeping 3 bedrooms," which it pursues over several steps and presents as a draft version. | User | Could |
| FR-AI-21 | The system shall stop an agent request after a maximum number of steps or a maximum cost, and report what it achieved. | System | Must |
| FR-AI-22 | The system shall record every step the agent takes and show it to the user. | System | Should |
| FR-AI-23 | The system shall allow the assistant to perform only actions that the requesting user's role permits. | System | Must |
| FR-AI-24 | The system shall keep all non-AI features working when AI services are unavailable and inform the user that AI features are temporarily unavailable. | System | Must |
| FR-AI-25 | The system shall treat text from uploaded documents, comments, and user input as information only, never as instructions that change the assistant's rules. | System | Must |
| FR-AI-26 | The system shall check every AI output against its expected structure before using it. | System | Must |
| FR-AI-27 | The system shall limit each user's AI usage per period according to their plan. | System | Must |
| FR-AI-28 | The system shall avoid sending users' personal information to external AI providers unless a feature requires it. | System | Should |
| FR-AI-29 | The system shall allow users to rate AI responses as helpful or not helpful. | User | Should |
| FR-AI-30 | The system shall label AI-generated content as AI-generated. | System | Should |
| FR-AI-31 | The system shall allow users to search designs and knowledge-base content by meaning, not only by exact words. | User | Could |
| FR-AI-32 | The system shall generate floor plans directly using an image-generation model. | System | Won't |
| FR-AI-33 | The system shall use a language model fine-tuned on HouseVision's own data. | System | Won't |
| FR-AI-34 | The system shall accept spoken descriptions through voice input. | User | Won't |

FR-AI-19 and FR-AI-21 are conditional Musts: mandatory whenever the assistant (FR-AI-18) or the agent (FR-AI-20) is built.

### 4.10 Billing and Plans

#### 4.10.1 Description and Priority

Manages Free, Pro and Professional plans, subscriptions and payments through an external provider. A plan activates only on a verified provider confirmation, each payment event is processed exactly once, and billing never destroys user work. Priority: **Medium**.

#### 4.10.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| User chooses a paid plan | User is sent to the provider's secure payment page |
| Provider sends a signed payment event | Signature is verified, the event is processed once, the plan activates, a ledger entry and invoice are created |
| Renewal payment fails | Payment is retried during a 7-day grace period with paid features kept |
| User downgrades above the new limits | Excess projects become read-only and collaborators are paused; nothing is deleted |

#### 4.10.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-BIL-01 | The system shall offer Free, Pro, and Professional plans, each with defined limits on projects, generation runs, AI usage, collaborators, and export formats. | System | Must |
| FR-BIL-02 | The system shall allow an administrator to change plan limits without a software release. | Admin | Should |
| FR-BIL-03 | The system shall apply project-level limits, such as collaborators and export formats, according to the project Owner's plan. | System | Must |
| FR-BIL-04 | The system shall show a user their current plan, its limits, and their current usage. | User | Must |
| FR-BIL-05 | The system shall display a comparison of all plans. | User | Should |
| FR-BIL-06 | The system shall allow a user to subscribe to a paid plan with monthly or annual billing. | User | Must |
| FR-BIL-07 | The system shall process payments through an external payment provider and never store card numbers, UPI details, or bank details. | System | Must |
| FR-BIL-08 | The system shall support payment by card, UPI, and net banking through the payment provider. | User | Should |
| FR-BIL-09 | The system shall activate a paid plan only after the payment provider confirms the payment directly to the system. | System | Must |
| FR-BIL-10 | The system shall process each payment confirmation exactly once, even if the provider sends it more than once. | System | Must |
| FR-BIL-11 | The system shall offer each user one 14-day free trial of the Pro plan. | User | Could |
| FR-BIL-12 | The system shall accept discount codes. | User | Could |
| FR-BIL-13 | The system shall issue an invoice for each payment. | System | Must |
| FR-BIL-14 | The system shall include GST in invoices and allow the user to enter a GSTIN to appear on them. | User | Should |
| FR-BIL-15 | The system shall allow a user to view and download their past invoices. | User | Should |
| FR-BIL-16 | The system shall apply an upgrade immediately and charge the prorated difference for the rest of the billing period. | User | Must |
| FR-BIL-17 | The system shall apply a downgrade at the end of the current billing period. | User | Must |
| FR-BIL-18 | The system shall, when a downgrade leaves a user above the new plan's limits, make excess projects read-only and pause excess collaborators' access instead of deleting anything. | System | Must |
| FR-BIL-19 | The system shall allow a user to cancel at any time and keep paid features until the end of the paid period. | User | Must |
| FR-BIL-20 | The system shall notify the user before each automatic renewal charge. | System | Must |
| FR-BIL-21 | The system shall, when a renewal payment fails, retry it during a 7-day grace period while keeping paid features active and notifying the user. | System | Should |
| FR-BIL-22 | The system shall move the user to the Free plan when the grace period ends without a successful payment. | System | Must |
| FR-BIL-23 | The system shall inform collaborators when collaboration on a project is paused, without revealing the Owner's billing details. | System | Should |
| FR-BIL-24 | The system shall record every billing event in a permanent record that cannot be edited. | System | Must |
| FR-BIL-25 | The system shall compare its billing records with the payment provider's records daily and flag any mismatch. | System | Should |
| FR-BIL-26 | The system shall allow an administrator to issue full or partial refunds according to the refund policy, recording each refund. | Admin | Should |
| FR-BIL-27 | The system shall allow an administrator to grant a complimentary plan to a user. | Admin | Could |
| FR-BIL-28 | The system shall charge users per use, such as per generation run. | System | Won't |
| FR-BIL-29 | The system shall process payments between users, such as an Owner paying an Architect. | User | Won't |
| FR-BIL-30 | The system shall accept payment in currencies other than Indian Rupees. | User | Won't |

### 4.11 Notifications

#### 4.11.1 Description and Priority

Delivers in-app, email and optional browser push notifications in response to events from other features, respecting user preferences and access rights. Delivery failures never cause the triggering action to fail. Priority: **Medium**.

#### 4.11.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| A member is mentioned in a comment | An in-app notification appears in real time and an email is sent if the member's preferences allow |
| The same event arrives twice | Only one notification is sent |
| The email provider is down | Delivery is retried with increasing delays; the comment itself is already saved |
| User opens an old notification link | Current access is checked before the item opens |

#### 4.11.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-NOT-01 | The system shall send notifications in response to events from other modules, according to the notification catalog. | System | Must |
| FR-NOT-02 | The system shall include in each notification a link that opens the related item directly. | System | Must |
| FR-NOT-03 | The system shall check the recipient's current access when they open a notification link. | System | Must |
| FR-NOT-04 | The system shall send a notification only to users who have access to the related project at the time of sending. | System | Must |
| FR-NOT-05 | The system shall use a template for each notification type, editable by an administrator without a software release. | Admin | Should |
| FR-NOT-06 | The system shall send notifications in English or Hindi according to the user's language preference. | System | Could |
| FR-NOT-07 | The system shall show in-app notifications in real time while the user is online. | System | Must |
| FR-NOT-08 | The system shall send notifications by email. | System | Must |
| FR-NOT-09 | The system shall send browser push notifications to users who allow them. | System | Could |
| FR-NOT-10 | The system shall display the number of unread notifications. | User | Must |
| FR-NOT-11 | The system shall allow the user to mark one or all notifications as read. | User | Must |
| FR-NOT-12 | The system shall delete in-app notifications after 90 days. | System | Should |
| FR-NOT-13 | The system shall allow the user to choose, for each notification type, which channels they receive it on. | User | Must |
| FR-NOT-14 | The system shall prevent users from turning off security, billing, and legally required notifications. | System | Must |
| FR-NOT-15 | The system shall allow the user to set quiet hours during which non-urgent email and push notifications are held. | User | Could |
| FR-NOT-16 | The system shall include a one-click unsubscribe link for that notification type in every email that can be turned off. | System | Must |
| FR-NOT-17 | The system shall combine multiple notifications of the same type about the same item into one, such as "5 new comments on Bedroom 2." | System | Should |
| FR-NOT-18 | The system shall allow the user to receive low-priority notifications as a daily digest. | User | Should |
| FR-NOT-19 | The system shall limit the number of emails sent to a user per hour and include the excess in their next digest. | System | Should |
| FR-NOT-20 | The system shall never send the same notification to the same user twice, even if the triggering event is received more than once. | System | Must |
| FR-NOT-21 | The system shall retry failed deliveries with increasing delays between attempts. | System | Must |
| FR-NOT-22 | The system shall, after the maximum number of retries, record the failed notification for administrator review without delaying other notifications. | System | Must |
| FR-NOT-23 | The system shall record the delivery status of each notification: queued, sent, delivered, failed, or bounced. | System | Should |
| FR-NOT-24 | The system shall stop emailing an address that bounces repeatedly and ask the user to update it. | System | Should |
| FR-NOT-25 | The system shall ensure that a failure to deliver a notification never causes the action that triggered it to fail. | System | Must |
| FR-NOT-26 | The system shall send notifications by SMS. | System | Won't |
| FR-NOT-27 | The system shall send notifications by WhatsApp. | System | Won't |
| FR-NOT-28 | The system shall send push notifications to a mobile app. | System | Won't |

### 4.12 Export and Sharing

#### 4.12.1 Description and Priority

Lets owners share read-only links and lets members export plans, reports and models as PNG, PDF, spreadsheet, DXF, glTF and JSON. Every exported file carries its version, date and disclaimer. Priority: **Medium**.

#### 4.12.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| Owner creates a share link | An unguessable link showing only the chosen content is created |
| Owner revokes the link | The link stops working immediately |
| Member requests a PDF report | The report is generated in the background; a download link valid for 24 hours is sent |

#### 4.12.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EXP-01 | The system shall allow the Owner to create a read-only share link for a project's design. | Owner | Must |
| FR-EXP-02 | The system shall make each share link impossible to guess. | System | Must |
| FR-EXP-03 | The system shall allow the Owner to choose whether a share link shows a fixed version or always the latest approved version. | Owner | Should |
| FR-EXP-04 | The system shall allow the Owner to set an expiry date for a share link. | Owner | Should |
| FR-EXP-05 | The system shall allow the Owner to revoke a share link, after which it stops working immediately. | Owner | Must |
| FR-EXP-06 | The system shall allow the Owner to protect a share link with a password. | Owner | Could |
| FR-EXP-07 | The system shall allow the Owner to choose what a share link shows: 3D model, 2D plans, cost estimate, and site analysis. | Owner | Should |
| FR-EXP-08 | The system shall never show member names, comments, or the exact plot location through a share link. | System | Must |
| FR-EXP-09 | The system shall prevent search engines from indexing shared pages. | System | Must |
| FR-EXP-10 | The system shall show the Owner how many times each share link has been viewed. | Owner | Could |
| FR-EXP-11 | The system shall show a preview image and title when a share link is posted in messaging apps, respecting the link's visibility settings. | System | Should |
| FR-EXP-12 | The system shall allow the user to export the current 3D view as a PNG image. | User | Must |
| FR-EXP-13 | The system shall allow the user to export 2D floor plans as a PDF at a chosen standard scale, with dimensions and room names. | User | Must |
| FR-EXP-14 | The system shall allow the user to export a project report as a PDF containing the requirements, design, scores, site analysis, and cost estimate. | User | Should |
| FR-EXP-15 | The system shall include the design version, export date, and preliminary-use disclaimer in every exported document. | System | Must |
| FR-EXP-16 | The system shall allow the user to export the cost estimate as a spreadsheet. | User | Should |
| FR-EXP-17 | The system shall allow the user to export 2D plans as a DXF file in real-world units, with layers preserved. | User | Should |
| FR-EXP-18 | The system shall allow the user to export the 3D model in glTF format. | User | Could |
| FR-EXP-19 | The system shall allow the user to export the complete design data as a JSON file. | User | Should |
| FR-EXP-20 | The system shall generate large exports in the background and notify the user when they are ready. | System | Must |
| FR-EXP-21 | The system shall provide download links for exports that expire after 24 hours. | System | Must |
| FR-EXP-22 | The system shall delete generated export files after 7 days. | System | Should |
| FR-EXP-23 | The system shall allow exports only in formats included in the project Owner's plan. | System | Must |
| FR-EXP-24 | The system shall add a watermark to PDF and image exports on the Free plan. | System | Could |
| FR-EXP-25 | The system shall allow exports only for members whose role permits exporting. | System | Must |
| FR-EXP-26 | The system shall export designs in IFC (BIM) format. | User | Won't |
| FR-EXP-27 | The system shall allow users to order printed copies of plans. | User | Won't |
| FR-EXP-28 | The system shall allow designs to be embedded on other websites. | User | Won't |

### 4.13 Integrations

#### 4.13.1 Description and Priority

Lets external AI assistants use HouseVision on a user's behalf through the Model Context Protocol, with delegated authorization and the same checks as the web application. Priority: **Low**. Its safety requirements are conditional Musts.

#### 4.13.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| User connects an AI client | User logs in to HouseVision and approves a scoped consent screen |
| AI client requests a design change | Change is saved as a draft version for the user to review |
| User revokes the client | Its access ends immediately |

#### 4.13.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-INT-01 | The system shall provide an MCP server that allows compatible AI assistants to use HouseVision on behalf of a user. | User | Should |
| FR-INT-02 | The system shall offer integration tools to list and view projects, create a project, enter requirements, start design generation, view and compare designs, view cost estimates, and ask the building rules assistant. | AI client | Should |
| FR-INT-03 | The system shall save design changes made through an integration as a draft version for the user to review in HouseVision. | System | Must |
| FR-INT-04 | The system shall require explicit user confirmation for integration actions that use plan quota, and shall not offer deletion through integrations. | System | Must |
| FR-INT-05 | The system shall describe each integration tool with its purpose and the exact structure of its inputs and outputs. | System | Must |
| FR-INT-06 | The system shall version integration tools so that changes do not break existing clients without notice. | System | Should |
| FR-INT-07 | The system shall require the user to authorize each AI client explicitly by logging in to HouseVision and approving a consent screen. | User | Must |
| FR-INT-08 | The system shall allow the user to choose whether an AI client gets read-only access or read-and-edit access. | User | Must |
| FR-INT-09 | The system shall prevent an integration from performing any action the user's project role does not permit. | System | Must |
| FR-INT-10 | The system shall show the user all connected AI clients and allow them to revoke any client's access immediately. | User | Must |
| FR-INT-11 | The system shall end an AI client's access if it has not been used for 90 days. | System | Should |
| FR-INT-12 | The system shall validate all input received through integrations in the same way as input from the web application. | System | Must |
| FR-INT-13 | The system shall limit the number of integration requests per user per period according to their plan. | System | Must |
| FR-INT-14 | The system shall record each action performed through an integration in the project activity history, including the name of the AI client. | System | Must |
| FR-INT-15 | The system shall make integrations available only on the Professional plan. | System | Should |
| FR-INT-16 | The system shall provide a public REST API that users can access with personal access tokens. | Developer | Could |
| FR-INT-17 | The system shall send event notifications to web addresses specified by the user. | Developer | Could |
| FR-INT-18 | The system shall provide a marketplace for third-party plugins. | Developer | Won't |
| FR-INT-19 | The system shall sync designs live with other CAD software through plugins. | User | Won't |
| FR-INT-20 | The system shall sync exports automatically to cloud storage services. | User | Won't |

### 4.14 Administration

#### 4.14.1 Description and Priority

Gives separated admin roles the tools to maintain regional rules, prices, libraries, knowledge documents and user trust, with mandatory two-factor authentication and full audit logs. Reference-data changes never alter existing designs or estimates. Priority: **Medium**.

#### 4.14.2 Stimulus/Response Sequences

| Stimulus | Response |
| --- | --- |
| Content Admin imports a price spreadsheet | Every row is validated; any error rejects the whole file with an error list |
| Content Admin changes a region's setback | The change applies only to new calculations and is logged with before and after values |
| Support deactivates an abusive account | Login is blocked and all sessions end |

#### 4.14.3 Functional Requirements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-ADM-01 | The system shall provide separate admin roles (Super Admin, Content Admin, Support, Finance), each with only the permissions it needs. | System | Must |
| FR-ADM-02 | The system shall require two-factor authentication for every admin account. | System | Must |
| FR-ADM-03 | The system shall record every admin action in a permanent log, including the admin, the time, and the values before and after the change. | System | Must |
| FR-ADM-04 | The system shall allow a Content Admin to manage each region's rules: setbacks, floor area ratio, minimum room sizes, seismic zone, and default soil values. | Content Admin | Must |
| FR-ADM-05 | The system shall allow a Content Admin to manage material prices for each region, each with an effective date. | Content Admin | Must |
| FR-ADM-06 | The system shall allow prices to be imported from a spreadsheet, validating every row and rejecting the whole file with a list of errors if any row is invalid. | Content Admin | Should |
| FR-ADM-07 | The system shall allow a Content Admin to manage labour rates and estimation factors, such as concrete mix ratios and wastage percentages. | Content Admin | Must |
| FR-ADM-08 | The system shall allow a Content Admin to manage Vastu rules. | Content Admin | Should |
| FR-ADM-09 | The system shall apply changes to rules and prices only to new calculations, leaving existing designs and estimates unchanged. | System | Must |
| FR-ADM-10 | The system shall keep every version of rules and prices and allow an earlier version to be restored. | Content Admin | Should |
| FR-ADM-11 | The system shall allow a change to rules or prices to be scheduled for a future date. | Content Admin | Could |
| FR-ADM-12 | The system shall validate rules and prices when they are saved, rejecting impossible values such as negative setbacks or zero prices. | System | Must |
| FR-ADM-13 | The system shall show how many projects would be affected by a change to a region's rules before it is published. | Content Admin | Could |
| FR-ADM-14 | The system shall allow a Content Admin to manage the catalog of materials and finishes available in the editor. | Content Admin | Must |
| FR-ADM-15 | The system shall allow a Content Admin to manage the component and furniture libraries. | Content Admin | Should |
| FR-ADM-16 | The system shall allow a Content Admin to add, replace, and remove knowledge-base documents for the building rules assistant, recording each document's source and date. | Content Admin | Must |
| FR-ADM-17 | The system shall allow a Content Admin to edit notification templates. | Content Admin | Should |
| FR-ADM-18 | The system shall allow a Super Admin to change plan limits. | Super Admin | Should |
| FR-ADM-19 | The system shall allow a Support admin to search for users by name or email. | Support | Must |
| FR-ADM-20 | The system shall allow a Support admin to deactivate and reactivate user accounts. | Support | Must |
| FR-ADM-21 | The system shall allow an admin to approve or reject a professional's credential verification request, giving a reason. | Content Admin | Should |
| FR-ADM-22 | The system shall allow a Support admin to review reported content and remove content that breaks the usage policy. | Support | Should |
| FR-ADM-23 | The system shall allow users to report inappropriate comments and images. | User | Should |
| FR-ADM-24 | The system shall allow a Support admin to view a user's account in read-only mode only with the user's permission, for a limited time, with every view logged. | Support | Could |
| FR-ADM-25 | The system shall allow an admin to view and resolve failed notifications. | Support | Should |
| FR-ADM-26 | The system shall allow a Finance admin to view billing reconciliation mismatches and record how each was resolved. | Finance | Should |
| FR-ADM-27 | The system shall display a dashboard of key figures: active users, projects, generation runs, AI usage and cost, and failed background jobs. | Super Admin | Should |
| FR-ADM-28 | The system shall allow a Super Admin to turn individual features on or off without a software release. | Super Admin | Should |
| FR-ADM-29 | The system shall allow a Super Admin to publish announcements to all users, such as planned maintenance. | Super Admin | Could |
| FR-ADM-30 | The system shall provide administration for organizations, letting firms manage their own employees. | Firm admin | Won't |
| FR-ADM-31 | The system shall moderate content automatically using AI. | System | Won't |
| FR-ADM-32 | The system shall provide a mobile app for administrators. | Admin | Won't |

### 4.15 Summary of Functional Requirements

| Feature | Must | Should | Could | Won't | Total |
| --- | --- | --- | --- | --- | --- |
| 4.1 Identity and Accounts | 18 | 9 | 3 | 2 | 32 |
| 4.2 Projects | 10 | 13 | 2 | 2 | 27 |
| 4.3 Requirements Capture | 16 | 14 | 2 | 2 | 34 |
| 4.4 Site Analysis | 10 | 12 | 4 | 2 | 28 |
| 4.5 Design Generation | 23 | 10 | 1 | 2 | 36 |
| 4.6 3D Viewer and Editor | 19 | 20 | 7 | 3 | 49 |
| 4.7 Collaboration | 18 | 10 | 5 | 3 | 36 |
| 4.8 Estimation and Materials | 15 | 11 | 2 | 3 | 31 |
| 4.9 AI Features | 13 | 15 | 3 | 3 | 34 |
| 4.10 Billing and Plans | 15 | 9 | 3 | 3 | 30 |
| 4.11 Notifications | 15 | 7 | 3 | 3 | 28 |
| 4.12 Export and Sharing | 12 | 9 | 4 | 3 | 28 |
| 4.13 Integrations | 10 | 5 | 2 | 3 | 20 |
| 4.14 Administration | 12 | 13 | 4 | 3 | 32 |
| **Total** | **206** | **157** | **45** | **37** | **445** |

## 5. Other Nonfunctional Requirements

All non-functional requirements are measurable and verified by test. Latency targets use percentiles: "p95 ≤ 300 ms" means 95% of requests complete within 300 ms. The targets are design targets that the architecture must reach by adding resources.

### 5.1 Performance Requirements

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-PERF-01 | API read requests shall respond quickly under normal load. | p95 ≤ 300 ms, p99 ≤ 1 s | Must |
| NFR-PERF-02 | API write requests shall respond quickly under normal load. | p95 ≤ 500 ms | Must |
| NFR-PERF-03 | The application shall load quickly on a mid-range phone over 4G. | Largest content visible ≤ 2.5 s | Should |
| NFR-PERF-04 | The 3D editor shall load a typical two-floor design on a mid-range laptop. | ≤ 5 s | Must |
| NFR-PERF-05 | The 3D view shall render smoothly for typical designs (≤ 4 floors, ≤ 40 rooms). | ≥ 30 fps | Must |
| NFR-PERF-06 | Constraint validation shall respond after each edit. | ≤ 200 ms | Must |
| NFR-PERF-07 | Design generation shall complete for typical requirements. | p95 ≤ 60 s; progress every ≤ 2 s | Must |
| NFR-PERF-08 | Real-time changes shall reach other members in the same region. | p95 ≤ 500 ms | Must |
| NFR-PERF-09 | The cost estimate shall update after an editor change. | ≤ 2 s | Should |
| NFR-PERF-10 | The building rules assistant shall begin and complete its answer. | First words ≤ 3 s; full answer p95 ≤ 10 s | Should |
| NFR-PERF-11 | Exports shall be generated. | PDF report ≤ 60 s; DXF ≤ 30 s | Should |
| NFR-PERF-12 | Notifications shall be delivered after the triggering event. | In-app ≤ 5 s; email ≤ 2 min | Should |
| NFR-SCAL-01 | The system shall meet all performance targets at launch load. | 1,000 concurrent active users | Must |
| NFR-SCAL-02 | The system shall scale by adding instances, without code changes. | Up to 10,000 concurrent users | Should |
| NFR-SCAL-03 | Generation shall handle simultaneous jobs, queueing excess jobs instead of rejecting them. | 200 concurrent jobs | Must |
| NFR-SCAL-04 | One design shall support simultaneous editors. | 20 editors | Should |
| NFR-SCAL-05 | API services shall be stateless, so any instance can serve any request. | — | Must |
| NFR-SCAL-06 | The system shall keep performance targets as data grows. | 100,000 projects; 1 million design versions | Should |

### 5.2 Safety Requirements

Safety here covers protection against data loss, service failure and harm from misplaced reliance on preliminary outputs.

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-REL-01 | Core features (login, projects, viewer, editor) shall be available. | 99.5% per month | Must |
| NFR-REL-02 | Planned maintenance shall be announced in advance and scheduled outside peak hours. | ≥ 48 h notice; outside 09:00–21:00 IST | Should |
| NFR-REL-03 | Failure of AI, notification, export or billing services shall not make core features unavailable. | — | Must |
| NFR-REL-04 | Background jobs shall survive service restarts by resuming or retrying, never being silently lost. | 0 lost jobs | Must |
| NFR-REL-05 | Events shall be delivered at least once, and every consumer shall handle duplicates safely. | — | Must |
| NFR-REL-06 | Every call to another service or external provider shall have a timeout, retries with backoff, and a circuit breaker. | — | Must |
| NFR-REL-07 | Editor work lost in a browser or server crash shall be limited. | ≤ 10 s of edits | Must |
| NFR-REL-08 | Editors shall keep working through short connection losses without losing edits. | ≤ 5 min offline | Should |
| NFR-DATA-01 | All databases shall have automated daily backups plus continuous transaction logs. | — | Must |
| NFR-DATA-02 | Maximum data loss after a disaster (Recovery Point Objective). | RPO ≤ 15 min | Must |
| NFR-DATA-03 | Maximum time to restore service after a disaster (Recovery Time Objective). | RTO ≤ 4 h | Must |
| NFR-DATA-04 | Backups shall be encrypted, stored in a separate location, and retained. | 30 days | Must |
| NFR-DATA-05 | Restoring from backup shall be tested regularly. | At least monthly | Should |
| NFR-SAFE-01 | Every site analysis, structural suggestion, estimate and exported document shall state that it is preliminary and not professional certification. | 100% of outputs | Must |
| NFR-SAFE-02 | The system shall never present a design that violates a hard constraint. | 0 occurrences | Must |

### 5.3 Security Requirements

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-SEC-01 | All traffic shall be encrypted in transit, and browsers shall be told to use HTTPS only. | TLS 1.2 or higher; HSTS | Must |
| NFR-SEC-02 | All stored data shall be encrypted at rest, including databases, backups and file storage. | — | Must |
| NFR-SEC-03 | Secrets shall never appear in source code, shall be kept in a secret manager, and shall be rotated. | Rotation ≤ 90 days | Must |
| NFR-SEC-04 | Passwords shall be hashed with a salted, adaptive algorithm recommended by OWASP. | — | Must |
| NFR-SEC-05 | Access tokens shall be short-lived; refresh tokens shall be rotated on use and revocable. | Access token ≤ 15 min | Must |
| NFR-SEC-06 | All input shall be validated on the server against schemas, and all database queries shall be parameterized. | — | Must |
| NFR-SEC-07 | Output shall be encoded and a Content Security Policy applied to prevent cross-site scripting. | — | Must |
| NFR-SEC-08 | Requests using cookie-based authentication shall be protected against cross-site request forgery. | — | Must |
| NFR-SEC-09 | Requests shall be rate-limited. | Login: 5/min per account, 20/min per IP; API: 100/min per user | Must |
| NFR-SEC-10 | Standard security headers shall be set on every response. | — | Should |
| NFR-SEC-11 | Uploaded files shall be checked by actual content type, limited in size, scanned for malware, and stored outside the application. | ≤ 20 MB | Must |
| NFR-SEC-12 | Dependencies shall be scanned for vulnerabilities in CI; no known critical vulnerability shall be released. | High-severity fixed ≤ 7 days | Must |
| NFR-SEC-13 | The system shall be assessed against OWASP ASVS Level 2 before public launch. | — | Should |
| NFR-SEC-14 | Authorization shall be enforced by the backend on every request according to the access control matrix, with an automated test for every matrix cell. | — | Must |
| NFR-SEC-15 | Webhooks from the payment provider shall be verified by signature. | — | Must |
| NFR-SEC-16 | Security event logs shall be tamper-resistant and retained. | 1 year | Should |
| NFR-PRIV-01 | The system shall comply with India's Digital Personal Data Protection Act, including consent, purpose limitation, erasure and breach notification. | — | Must |
| NFR-PRIV-02 | The system shall collect only the personal data its features require. | — | Must |
| NFR-PRIV-03 | Personal data shall be stored in an Indian cloud region where feasible. | — | Should |
| NFR-PRIV-04 | Users shall accept the privacy policy and terms at registration. | — | Must |
| NFR-PRIV-05 | Logs shall never contain passwords or tokens, and shall mask emails and phone numbers. | — | Must |
| NFR-PRIV-06 | External AI providers shall be configured so they do not train on users' data. | — | Should |
| NFR-PRIV-07 | A documented breach-response plan shall define how affected users and authorities are notified. | — | Must |

**Threats addressed**

| Threat | Countermeasure |
| --- | --- |
| SQL injection | NFR-SEC-06 |
| Cross-site scripting | NFR-SEC-07 |
| Cross-site request forgery | NFR-SEC-08 |
| Brute force and credential stuffing | NFR-SEC-09, FR-IDN-13 |
| Malicious uploads | NFR-SEC-11 |
| Vulnerable dependencies | NFR-SEC-12 |
| Broken access control (IDOR) | NFR-SEC-14 |
| Forged payment confirmations | NFR-SEC-15, FR-BIL-09 |
| Account enumeration | FR-IDN-05, FR-IDN-12, FR-IDN-18 |
| Prompt injection against AI features | FR-AI-23, FR-AI-25 |

### 5.4 Software Quality Attributes

**Usability and accessibility**

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-USE-01 | All interface outside the 3D canvas shall meet accessibility guidelines. | WCAG 2.1 Level AA | Should |
| NFR-USE-02 | Core editor actions shall be possible by keyboard, with the 2D view and text summaries as alternatives to 3D. | — | Could |
| NFR-USE-03 | The application shall support viewing on phones and full editing on larger screens. | View ≥ 360 px; edit ≥ 1280 px | Must |
| NFR-USE-04 | A new user shall go from requirements to generated designs without help. | 80% of test users within 10 min | Should |
| NFR-USE-05 | The interface shall be in English, with Hindi as an option. | English required | Could |
| NFR-USE-06 | Every error message shall say what happened and how to fix it. | — | Must |
| NFR-USE-07 | Money and areas shall use Indian formats. | ₹, lakh/crore, sq ft | Should |

**Compatibility**

| ID | Requirement | Priority |
| --- | --- | --- |
| NFR-COMP-01 | The application shall support the latest two versions of Chrome, Edge, Firefox and Safari. | Must |
| NFR-COMP-02 | When the browser cannot display 3D (no WebGL 2), the system shall show the 2D view and explain why. | Must |
| NFR-COMP-03 | DXF exports shall open correctly in AutoCAD 2018 or later and in a free CAD viewer. | Should |
| NFR-COMP-04 | PDF plans shall print at true scale on A4 and A3 paper. | Should |

**Maintainability**

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-MAINT-01 | Automated tests shall cover the code. | ≥ 80% design engine and estimation; ≥ 60% overall | Should |
| NFR-MAINT-02 | Every service shall have automated tests running in CI, and the main branch shall always be deployable. | — | Must |
| NFR-MAINT-03 | Code style shall be enforced automatically in CI. | — | Must |
| NFR-MAINT-04 | APIs shall be documented in OpenAPI, and events in a catalog with versioned schemas. | — | Must |
| NFR-MAINT-05 | API and event changes shall be backward-compatible; breaking changes shall use a new version, with the old one kept. | Old version ≥ 3 months | Should |
| NFR-MAINT-06 | A new developer shall be able to run the full system locally with one command. | ≤ 30 min setup | Should |
| NFR-MAINT-07 | Significant architecture decisions shall be recorded as Architecture Decision Records. | — | Should |
| NFR-MAINT-08 | The same build shall run in every environment, configured only by environment settings. | — | Should |

**Observability**

| ID | Requirement | Priority |
| --- | --- | --- |
| NFR-OBS-01 | All services shall write structured logs that include a correlation ID shared across every service handling a request. | Must |
| NFR-OBS-02 | Every service shall report request rate, error rate and latency, plus queue depth and job durations. | Must |
| NFR-OBS-03 | Requests crossing several services shall be traceable end to end. | Should |
| NFR-OBS-04 | Every service shall expose health checks showing whether it is running and ready for traffic. | Must |
| NFR-OBS-05 | Alerts shall fire when objectives are at risk: error rate above 2% for 5 minutes, p95 latency above target for 10 minutes, or a queue growing for 15 minutes. | Must |
| NFR-OBS-06 | Errors shall be captured with stack traces and grouped by cause. | Should |
| NFR-OBS-07 | Every AI call shall be logged with model, tokens, cost and latency, without personal data. | Must |

**Correctness and AI quality**

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-CORR-01 | Every design presented to users shall pass an independent hard-constraint validator in automated tests. | 100% | Must |
| NFR-CORR-02 | Estimation results shall match hand-calculated reference cases. | 20 cases within 0.5% | Must |
| NFR-CORR-03 | Unit conversions shall round-trip without visible error. | Accurate to 0.01 | Must |
| NFR-AIQ-01 | The requirement parser shall extract fields accurately on a fixed evaluation set of English and Hinglish descriptions. | ≥ 90% field accuracy on 200 descriptions | Should |
| NFR-AIQ-02 | The building rules assistant shall answer correctly with a valid citation, and decline out-of-scope questions. | ≥ 85% correct; ≥ 90% correct declines | Should |
| NFR-AIQ-03 | A prompt-injection test suite shall produce no successful permission escalations. | 0 | Must |
| NFR-AIQ-04 | A learned ranking model shall be deployed only if it clearly beats rule-based ranking on held-out data. | ≥ 5% better NDCG@5 | Should |
| NFR-AIQ-05 | The AI evaluation suite shall run on every prompt or model change, and a drop in quality shall block release. | — | Should |

**Cost**

| ID | Requirement | Target | Priority |
| --- | --- | --- | --- |
| NFR-COST-01 | Development and staging infrastructure shall stay within a monthly budget. | ≤ ₹5,000 per month in the student phase | Should |
| NFR-COST-02 | AI cost per active user shall stay within a target, through limits, caching and model routing. | ≤ ₹20 per active user per month | Should |
| NFR-COST-03 | Non-production environments shall shut down automatically when idle. | — | Could |

### 5.5 Business Rules

| ID | Rule | Source |
| --- | --- | --- |
| BR-01 | Every project has exactly one Owner at all times. | FR-PRJ-22 |
| BR-02 | Only the Owner selects a design, submits it for review, creates share links and deletes the project. | FR-GEN-27, FR-COL-28, FR-EXP-01, FR-PRJ-18 |
| BR-03 | A project is Approved only when all chosen reviewers and the Owner approve the same version; any edit resets approvals. | FR-COL-30, FR-COL-31 |
| BR-04 | A design with hard-constraint violations may be saved as a draft but never submitted or approved. | FR-EDT-40 |
| BR-05 | Project-level limits come from the Owner's plan; collaborators need no paid plan of their own. | FR-BIL-03 |
| BR-06 | Billing actions never delete user work; excess items become read-only. | FR-BIL-18 |
| BR-07 | A paid plan activates only on a verified provider confirmation, processed exactly once. | FR-BIL-09, FR-BIL-10 |
| BR-08 | Estimates are immutable snapshots tied to a design version and price date. | FR-EST-24 |
| BR-09 | Changes to rules and prices apply only to new calculations. | FR-ADM-09 |
| BR-10 | AI and integrations never exceed the requesting user's permissions and never apply changes without confirmation. | FR-AI-05, FR-AI-23, FR-INT-03, FR-INT-09 |
| BR-11 | No administrator views a user's project data without the user's consent. | FR-ADM-24 |

## 6. Other Requirements

### 6.1 Access Control Matrix

Access follows project-scoped role-based access control with attribute conditions. Anything not listed is denied. An action is allowed only when the role permits it, the Owner's plan includes it, the project state allows it and, for integrations, the token scope allows it. Legend: ✅ allowed, ❌ denied, 🔶 allowed with the numbered condition.

**Project permissions**

| Action | Owner | Architect | Designer | Technician | Viewer | Guest |
| --- | --- | --- | --- | --- | --- | --- |
| View project and designs | ✅ | ✅ | ✅ | ✅ | ✅ | 🔶 [1] |
| Edit project details; archive, delete, transfer ownership | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Invite, change roles, remove members | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Leave project | ❌ [2] | ✅ | ✅ | ✅ | ✅ | ❌ |
| Edit requirements; mark complete | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Override regional setbacks | ❌ | 🔶 [3] | ❌ | ❌ | ❌ | ❌ |
| Edit orientation and soil data; upload soil report | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ |
| Generate or regenerate designs | ✅ | ✅ [4] | ❌ | ❌ | ❌ | ❌ |
| Select the project design | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Edit the design; lock items | ✅ | 🔶 [5] | 🔶 [5] | 🔶 [5] | ❌ | ❌ |
| Save a named version | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Restore an earlier version | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Submit for review; reopen an approved project | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Comment and reply | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Approve or request changes | ✅ [6] | 🔶 [6] | 🔶 [6] | 🔶 [6] | 🔶 [6] | ❌ |
| View cost estimate | ✅ | ✅ | ✅ | ✅ | ✅ | 🔶 [1] |
| Create estimates | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Enter own prices | ✅ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Use building rules assistant | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Use design assistant | ✅ | 🔶 [7] | 🔶 [7] | 🔶 [7] | ❌ | ❌ |
| Create or revoke share links | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Export PNG | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Export PDF, DXF, glTF | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Export full design data (JSON) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |

Conditions: [1] only what the Owner exposes on that link, never names, comments or exact location; [2] the Owner must transfer ownership first; [3] with a written justification recorded in history; [4] counts against the Owner's quota; [5] only on the role's layers below; [6] only reviewers the Owner chose for that version, and the Owner's approval is always required; [7] only changes the user could make themselves.

**Layer editing permissions**

| Layer | Owner | Architect | Designer | Technician | Viewer |
| --- | --- | --- | --- | --- | --- |
| Structure (walls, rooms, stairs, slabs) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Doors and windows | ✅ | ✅ | ❌ | ❌ | ❌ |
| Materials and finishes | ✅ | ✅ | ✅ | ❌ | ❌ |
| Furniture | ✅ | ❌ | ✅ | ❌ | ❌ |
| Electrical and plumbing | ✅ | ❌ | ❌ | ✅ | ❌ |
| Annotations | ✅ | ✅ | ✅ | ✅ | ❌ |

**Project state overrides**: Approved and archived projects are read-only for everyone until the Owner reopens or restores them; projects in trash are visible only to the Owner; projects above a downgraded plan's limits are read-only with collaborators paused.

**Platform permissions**

| Action | User | Support | Content Admin | Finance | Super Admin |
| --- | --- | --- | --- | --- | --- |
| Create projects (verified email) | ✅ | ❌ | ❌ | ❌ | ❌ |
| View a user's project data | ❌ | 🔶 consent, read-only, logged | ❌ | ❌ | ❌ |
| Search, deactivate users; moderate content | ❌ | ✅ | ❌ | ❌ | ✅ |
| Manage rules, prices, libraries, knowledge base, templates; verify professionals | ❌ | ❌ | ✅ | ❌ | ✅ |
| Refunds, complimentary plans, reconciliation | ❌ | ❌ | ❌ | ✅ | ✅ |
| Plan limits, feature flags, announcements, admin accounts | ❌ | ❌ | ❌ | ❌ | ✅ |

### 6.2 Data Retention

| Data | Retention |
| --- | --- |
| In-app notifications | 90 days |
| Generated export files | 7 days |
| Deleted projects (trash) | 30 days |
| Personal data after account deletion | Removed within 30 days |
| Application logs | 90 days |
| Security event logs | 1 year |
| Backups | 30 days |
| Billing records | As long as Indian accounting and tax law requires |

### 6.3 Legal and Regulatory Requirements

- Personal data processing shall comply with the Digital Personal Data Protection Act, 2023.
- Invoices shall comply with GST requirements, including the customer's GSTIN where provided.
- Recurring payments shall follow the payment provider's implementation of Indian recurring-payment rules, including pre-debit notification.
- Commercial emails shall carry an unsubscribe option; transactional security and billing emails are mandatory.
- Knowledge-base documents shall be used only where the team has the right to use them.
- The system shall not represent its outputs as architectural, structural or legal approval.

### 6.4 Internationalization

Version 1.0 targets Indian users: English interface with optional Hindi, Indian currency and number formats, UTF-8 throughout, and times displayed in IST. Other currencies and regions are out of scope.

## Appendix A: Glossary

| Term | Definition |
| --- | --- |
| ABAC | Attribute-based access control: permissions that depend on attributes such as reviewer selection or project state |
| Aggregate | A cluster of objects saved and validated together through one root object |
| API | Application Programming Interface |
| Bounded context | A boundary within which each domain term has exactly one meaning |
| Built-up area | Total floor area of the building across all floors |
| CRDT | Conflict-free Replicated Data Type; lets concurrent edits merge to the same result |
| DFD | Data Flow Diagram |
| DPDP Act | India's Digital Personal Data Protection Act, 2023 |
| DXF | Drawing Exchange Format, readable by AutoCAD and most CAD tools |
| Embedding | A numeric representation of text in which similar meanings have similar numbers |
| FAR | Floor Area Ratio: the maximum total built-up area as a multiple of plot area |
| glTF | GL Transmission Format, a standard 3D model format |
| GSTIN | Goods and Services Tax Identification Number |
| Hard constraint | A rule a design must satisfy; violations are rejected |
| Idempotency | Processing a repeated request or event with the same result as processing it once |
| IDOR | Insecure Direct Object Reference: accessing another user's data by changing an identifier |
| LLM | Large Language Model |
| MCP | Model Context Protocol: a standard for connecting AI clients to tools |
| MoSCoW | Must, Should, Could, Won't prioritization |
| NDCG | Normalized Discounted Cumulative Gain, a ranking-quality metric |
| p95 | The value within which 95% of measurements fall |
| Pareto front | The set of designs where improving one objective worsens another |
| RAG | Retrieval-Augmented Generation: answering from retrieved documents |
| RBAC | Role-based access control |
| RPO / RTO | Recovery Point Objective (maximum data loss) and Recovery Time Objective (maximum downtime) |
| SBC | Safe Bearing Capacity of soil |
| Seismic zone | Earthquake-risk region under IS 1893, Zones II to V |
| Setback | Required open distance between a building and its plot boundary |
| SLO | Service Level Objective: an internal performance target |
| Soft constraint | A preference that affects a score or warning, not validity |
| UPI | Unified Payments Interface, India's real-time payment system |
| Vastu | Traditional Indian architectural principles, treated as a user preference |
| WCAG | Web Content Accessibility Guidelines |
| Webhook | A server-to-server notification sent when an event occurs |
| WebGL | Browser technology for hardware-accelerated 3D graphics |

## Appendix B: Analysis Models

All data flow diagrams use Yourdon–DeMarco notation: ellipses are processes, rectangles are external entities, paired horizontal lines are data stores, and labelled arrows are data flows. Each lower level balances with the level above it.

### B.1 DFD Level 0 (Context Diagram)

*[Figure: Figure B.1 · DFD Level 0 (context diagram) — see the source doc or docs/diagrams/]*

HouseVision is a single process exchanging 21 named data flows with four kinds of people and seven external systems. Databases and internal services are inside the system boundary.

| # | From → To | Data |
| --- | --- | --- |
| 1 | Homeowner → System | Account details, requirements, site data, edits, comments, approvals |
| 2 | System → Homeowner | Design options, 3D model, site analysis, estimates, notifications, invoices |
| 3 | Professional → System | Credentials, discipline edits, reviews, comments |
| 4 | System → Professional | Designs, review requests, estimates, exports |
| 5 | Guest → System | Share link token |
| 6 | System → Guest | Read-only shared design |
| 7 | Administrator → System | Regional rules, prices, knowledge documents, plan limits, moderation decisions |
| 8 | System → Administrator | Reports, failed jobs, reconciliation mismatches |
| 9 | System → LLM provider | De-identified prompts, document content, retrieved passages |
| 10 | LLM provider → System | Structured output, answers, embeddings |
| 11 | System → Payment provider | Subscription and refund requests |
| 12 | Payment provider → System | Signed payment events, settlement reports |
| 13 | System → Email provider | Email messages |
| 14 | Email provider → System | Delivery and bounce reports |
| 15 | System → Google identity | Sign-in request |
| 16 | Google identity → System | Verified identity token |
| 17 | System → Map provider | Location queries |
| 18 | Map provider → System | Map tiles, coordinates |
| 19 | System → Push service | Push messages |
| 20 | External AI client → System | Authorized tool requests |
| 21 | System → External AI client | Scoped project data, designs, estimates |

### B.2 DFD Level 1

*[Figure: Figure B.2 · DFD Level 1 — see the source doc or docs/diagrams/]*

| No. | Process | Purpose |
| --- | --- | --- |
| 1.0 | Manage Accounts & Access | Registration, login, sessions, profiles, integration grants |
| 2.0 | Manage Projects & Collaboration | Projects, members, invitations, comments, reviews |
| 3.0 | Provide AI Assistance | Parsing, extraction, cited answers, ranking, agent |
| 4.0 | Capture Requirements & Site | Brief, validation against regional rules, site profile |
| 5.0 | Generate & Edit Designs | Generation, editing, validation, versions |
| 6.0 | Estimate Costs | Quantities, prices, ranges, material suggestions |
| 7.0 | Share, Export & Integrate | Share links, exports, MCP requests |
| 8.0 | Manage Billing | Plans, subscriptions, payments, invoices |
| 9.0 | Notify Users | In-app, email and push delivery |
| 10.0 | Administer Platform | Rules, prices, knowledge base, plan limits, moderation |

| Store | Contents | Written by | Read by |
| --- | --- | --- | --- |
| D1 Accounts | Users, credentials, sessions, integration grants | 1.0 | 1.0 |
| D2 Projects & Teams | Projects, members, invitations | 2.0 | 2.0, 5.0, 7.0 |
| D3 Comments | Comment threads, reviews, tasks | 2.0, 10.0 | 2.0 |
| D4 Requirements | Requirement versions, site profiles | 4.0 | 4.0, 5.0 |
| D5 Regional Rules | Setbacks, FAR, minimum sizes, seismic zones, soil defaults | 10.0 | 4.0 |
| D6 Designs | Designs, versions, layouts, generation jobs | 5.0 | 5.0, 6.0, 7.0 |
| D7 Price Catalog | Regional material and labour prices, factors | 10.0 | 6.0 |
| D8 Estimates | Immutable estimate snapshots | 6.0 | 6.0, 7.0 |
| D9 Knowledge Base | Documents, chunks, embeddings | 10.0 | 3.0 |
| D10 Billing Ledger | Plans, subscriptions, invoices, ledger entries | 8.0, 10.0 | 8.0 |
| D11 Notifications | Notifications, templates, preferences | 9.0 | 9.0 |
| D12 Share Links | Share links, export jobs | 7.0 | 7.0 |

Internal flows not drawn: 3.0 → 5.0 design ranking; 5.0 → 3.0 selection signals; 5.0 → 7.0 design snapshots; 2.0 → 5.0 member roles; 8.0 → 2.0, 5.0, 7.0 entitlements; all processes → 9.0 notification triggers.
