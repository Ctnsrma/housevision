<!-- Exported from Claude Docs "HouseVision — Use Cases" (https://claude.ai/artifact/XKeKhsS6JvUtu4AUSpnWWX) on 2026-12-20 by tools/docs-xml-to-md.mjs. Edit the source doc and re-export; do not hand-edit. -->

# HouseVision — Use Cases

2026-10-16 · Chetan

## 1. Overview

HouseVision has 50 use cases in 11 packages, each traced to its functional requirements; four high-risk use cases are fully described. A use case is a goal an actor achieves with the system, named verb plus noun.

### 1.1 Use Case Levels

| Level | Example | Use |
| --- | --- | --- |
| Summary | Plan a house | Too broad for a diagram |
| User goal | Generate Designs | The level used for diagrams: one sitting, one clear result |
| Subfunction | Validate Hard Constraints | Appears only as an included use case |

### 1.2 UML Elements

| Element | Notation | Meaning |
| --- | --- | --- |
| Actor | Stick figure | A role, person or system, that interacts with the system |
| Use case | Oval | A goal |
| System boundary | Rectangle | What lies inside HouseVision |
| Association | Plain line | The actor takes part in the use case |
| «include» | Dashed arrow, base to included | The base always performs the included behaviour |
| «extend» | Dashed arrow, extension to base | Optional or conditional behaviour added at an extension point |
| Generalization | Hollow-triangle arrow | A child actor inherits the parent's use cases |

### 1.3 Include versus Extend

Generate Designs always validates hard constraints, so it includes Validate Hard Constraints. Edit Design only sometimes uses the AI assistant, so Use Design Assistant extends Edit Design. Include points to the shared part; extend points from the optional part to the base.

### 1.4 Actor Kinds

- **Primary actors** start a use case to reach their goal.
- **Supporting actors** are systems a use case relies on, such as the payment provider.
- **Time** starts scheduled use cases such as renewals and data purging.

## 2. Actors

Actor generalization keeps diagrams readable: a use case linked to Project Member applies to every project role, and one linked to Design Editor applies to Owner, Architect, Designer and Technician.

*[Figure: Actor generalization · project roles and admin roles — see the source doc or docs/diagrams/]*

Project Member and Design Editor are abstract: nobody is only a Design Editor. The Super Admin inherits every admin use case.

| Actor | Kind | Notes |
| --- | --- | --- |
| Visitor | Person, primary | No account yet |
| Registered User | Person, primary | Any logged-in user |
| Project Member (abstract) | Person, primary | Any role in a project |
| Design Editor (abstract) | Person, primary | Owner, Architect, Designer, Technician |
| Owner, Architect, Designer, Technician, Viewer | Person, primary | Project roles |
| Reviewer | Person, primary | A member chosen to review one version; a situational role |
| Guest | Person, primary | Holds a share link |
| Content Admin, Support, Finance, Super Admin | Person, primary | Platform roles |
| External AI client | System, primary | Starts use cases through MCP |
| Time | Trigger, primary | Starts scheduled use cases |
| LLM, payment, email, Google identity, map and push providers | System, supporting | Used by use cases |

## 3. Use Case Catalog — Part 1

The first four packages cover accounts, projects, the requirements brief and design work: 23 use cases.

### 3.1 Account & Identity

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-01 | Register Account (includes Verify Email) | Visitor | Email | IDN-01–06 |
| UC-02 | Log In (extended by Sign In with Google) | Registered User | Google identity | IDN-10–14 |
| UC-03 | Reset Password | Registered User | Email | IDN-18–20 |
| UC-04 | Manage Profile | Registered User | Email | IDN-22–24 |
| UC-05 | Manage Sessions and Security | Registered User | — | IDN-15–17, 21, 30 |
| UC-06 | Delete Account | Registered User | — | IDN-26–28 |

### 3.2 Projects & Members

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-07 | Create Project | Registered User | Map | PRJ-01–05 |
| UC-08 | Manage Projects (find, archive, restore) | Project Member | — | PRJ-06–10, 14–17 |
| UC-09 | Delete Project | Owner | — | PRJ-18–20 |
| UC-10 | Transfer Ownership | Owner | Email | PRJ-21–22 |
| UC-11 | Invite Member | Owner | Email | COL-01–06, 11 |
| UC-12 | Respond to Invitation | Invitee | — | COL-03, 05 |
| UC-13 | Manage Members | Owner | — | COL-07–10 |

### 3.3 Requirements & Site

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-14 | Enter Requirements (includes Validate Requirements; extended by Describe House in Natural Language) | Owner, Architect | LLM | REQ-01–31, AI-01–05 |
| UC-15 | Record Site Profile (extended by Upload Soil Report) | Owner, Architect, Technician | LLM, Map | SITE-01–16, AI-06–07 |
| UC-16 | Override Regional Setbacks | Architect | — | REQ-32 |

### 3.4 Design

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-17 | Generate Designs (includes Validate Hard Constraints and Score Designs; extended by Lock Rooms and Regenerate) | Owner, Architect | Email | GEN-01–34 |
| UC-18 | Compare Designs | Project Member | — | GEN-24–26 |
| UC-19 | Select Design | Owner | — | GEN-27–28 |
| UC-20 | View Design | Project Member | — | EDT-01–12 |
| UC-21 | Edit Design (includes Validate Hard Constraints; extended by Use Design Assistant) | Design Editor | LLM | EDT-13–45, COL-14–20 |
| UC-22 | Manage Versions | Design Editor | — | EDT-42–45 |
| UC-23 | Customize Materials and Furniture | Owner, Architect, Designer | — | EDT-32–37 |

## 4. Use Case Catalog — Part 2

The remaining seven packages cover collaboration, estimation and AI, export, billing, notifications, integrations and administration: 27 use cases.

### 4.1 Collaboration

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-24 | Comment on Design (extended by Mention Member) | Project Member | Email | COL-21–27 |
| UC-25 | Submit Design for Review (includes Validate Hard Constraints) | Owner | Email | COL-28, EDT-40 |
| UC-26 | Review Design | Reviewer | Email | COL-29–32 |
| UC-27 | Manage Tasks | Design Editor | — | COL-33 |

### 4.2 Estimation & AI

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-28 | Estimate Cost (includes Calculate Quantities) | Design Editor | — | EST-01–25 |
| UC-29 | Compare Estimates | Project Member | — | EST-26 |
| UC-30 | Ask Building Rules Assistant | Project Member | LLM | AI-09–12 |
| UC-31 | Run Design Refinement Agent | Owner, Architect | LLM | AI-20–23 |

### 4.3 Export & Sharing

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-32 | Share Design | Owner | — | EXP-01–11 |
| UC-33 | View Shared Design | Guest | — | EXP-06–09 |
| UC-34 | Export Design | Project Member | Email | EXP-12–25 |

### 4.4 Billing

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-35 | Subscribe to Plan | Registered User | Payment, Email | BIL-01–15 |
| UC-36 | Change or Cancel Plan | Registered User | Payment | BIL-16–19 |
| UC-37 | Renew Subscription | Time | Payment, Email | BIL-20–23 |
| UC-38 | View Invoices and Usage | Registered User | — | BIL-04, 13–15 |

### 4.5 Notifications

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-39 | Receive Notifications | Registered User | Email, Push | NOT-01–12, 17–25 |
| UC-40 | Manage Notification Preferences | Registered User | — | NOT-13–16 |

### 4.6 Integrations

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-41 | Connect AI Client | Registered User | — | INT-07–11 |
| UC-42 | Use HouseVision through an AI Client | External AI client | — | INT-01–06, 12–14 |

### 4.7 Administration & Scheduled

| ID | Use case | Primary actor | Supporting | Requirements |
| --- | --- | --- | --- | --- |
| UC-43 | Manage Reference Data | Content Admin | — | ADM-04–13 |
| UC-44 | Manage Knowledge Base | Content Admin | LLM | ADM-16 |
| UC-45 | Verify Professional | Content Admin | Email | ADM-21, IDN-25 |
| UC-46 | Moderate Content | Support | — | ADM-22–23 |
| UC-47 | Manage User Accounts | Support | — | ADM-19–20, 24 |
| UC-48 | Handle Refunds and Reconciliation | Finance | Payment | BIL-25–27, ADM-26 |
| UC-49 | Configure Platform | Super Admin | — | ADM-18, 27–29 |
| UC-50 | Purge Expired Data | Time | — | DATA-06, PRJ-18, IDN-26 |

Validate Hard Constraints is included by UC-17, UC-21 and UC-25: shared, mandatory behaviour written once, implemented by the shared design engine.

## 5. Core Design Flow Diagram

This diagram covers the requirements, design and collaboration packages — the most important flow in HouseVision.

*[Figure: Core design flow · requirements, design and review packages — see the source doc or docs/diagrams/]*

Generate Designs, Submit Design for Review and Edit Design all include the highlighted Validate Hard Constraints. The LLM appears only on optional extensions, so the core flow works without it. The Architect also performs Enter Requirements and Generate Designs; that association is omitted for readability. The remaining packages follow the same notation in the SRS.

## 6. Use Case Descriptions — Generation and Editing

These descriptions use Cockburn's fully dressed template. An extension numbered 2a branches from step 2; one marked *a can occur at any step.

### 6.1 UC-17 Generate Designs

| Field | Details |
| --- | --- |
| Goal | Obtain 3–5 valid, scored, meaningfully different designs for the project |
| Primary actor | Owner (or Architect) |
| Supporting actors | Email provider (completion notice) |
| Preconditions | User is logged in with permission to generate; requirements are complete; the Owner's plan has generation runs left; project is not Approved or Archived |
| Trigger | User selects "Generate designs" |

**Main success scenario**

1. User requests generation.
2. System checks the user's permission, the project's state and the Owner's plan quota.
3. System creates a generation job, reserves one run from the quota and shows the job as queued.
4. System searches for layouts that satisfy every hard constraint, reporting progress.
5. System scores candidates by the user's priorities, picks 3–5 diverse designs and marks the best overall.
6. System stores the designs with requirement version, generator version, settings and seed.
7. System sets the project status to Designs Generated and notifies the user.
8. User views the candidates side by side with their score breakdowns.

**Extensions**

- **2a. Quota used up:** system shows the limit and an upgrade option; the use case ends.
- **2b. Requirements incomplete:** system directs the user to finish them; the use case ends.
- **4a. User cancels:** the job stops and the reserved run is returned.
- **4b. No valid layout exists:** system names the constraints most likely blocking a solution and suggests changes; the run is not counted and the status is unchanged.
- **4c. Worker crashes or restarts:** the job resumes or retries; it is never silently lost.
- **5a. Fewer than 3 valid designs:** system presents only the valid ones and explains why.

**Postconditions**

- *Success:* 3–5 valid designs (or fewer, all valid) are stored and visible; status is Designs Generated.
- *Always:* no invalid design is presented, and the quota count stays consistent.

**Related requirements:** FR-GEN-01–34, FR-PRJ-12, NFR-PERF-07, NFR-SCAL-03, NFR-REL-04, NFR-CORR-01.

### 6.2 UC-21 Edit Design

| Field | Details |
| --- | --- |
| Goal | Change the selected design while keeping it valid and in sync for everyone |
| Primary actor | Design Editor (Owner, Architect, Designer, Technician) |
| Supporting actors | Other members viewing the design; LLM provider for the assistant extension |
| Preconditions | A design is selected; the user can edit at least one layer; project is not Approved or Archived |
| Trigger | User opens the design in the editor |

**Main success scenario**

1. System loads the latest version and shows which members are present.
2. User selects an element.
3. System shows its properties, editable only on layers the user's role may edit.
4. User changes the element by dragging, typing exact values or using the command line.
5. System records the change as an action, validates hard constraints and updates all views, scores and the cost preview.
6. System sends the change to other members viewing the design.
7. System autosaves; steps 2–7 repeat.
8. User optionally saves a named version.

**Extensions**

- **3a. Layer not permitted:** the element is read-only and the system says why.
- **4a. Item locked by another member:** the change is refused, showing who holds the lock.
- **4b. User asks the design assistant** (extension point for Use Design Assistant): proposed changes are shown to accept or reject.
- **4c. User undoes:** the system reverses only that user's last action.
- **5a. A hard constraint is violated:** the violation is highlighted and explained; the design can be saved as a draft but not submitted for review.
- **6a. Two members change the same element at once:** everyone converges on the same result and unrelated changes are kept.
- **6b. Connection lost:** editing continues locally and syncs on reconnection, for up to 5 minutes.
- ***a. Design is under review:** before the first edit, the system warns that editing creates a new version and resets approvals.

**Postconditions**

- *Success:* every change is a recorded, undoable action, and all viewers see the same design.
- *Always:* at most 10 seconds of edits can be lost in a crash.

**Related requirements:** FR-EDT-10–46, FR-COL-14–20, FR-COL-31, NFR-PERF-06, NFR-PERF-08, NFR-REL-07.

## 7. Use Case Descriptions — Review and Billing

Review binds approvals to an exact version; subscription activates a plan only on a verified payment confirmation.

### 7.1 UC-26 Review Design

| Field | Details |
| --- | --- |
| Goal | Approve a design version or request changes |
| Primary actor | Reviewer |
| Supporting actors | Owner; Email provider |
| Preconditions | The Owner submitted a violation-free version and chose this member as a reviewer |
| Trigger | Reviewer opens the review request |

**Main success scenario**

1. System shows the submitted version, its scores, the estimate and open comments.
2. Reviewer inspects the design and adds pinned comments.
3. Reviewer approves the version.
4. System records the decision with reviewer, version and time.
5. When all chosen reviewers and the Owner have approved the same version, the system marks the project Approved, locks editing and notifies all members.

**Extensions**

- **3a. Reviewer requests changes:** the comment is recorded, the status returns to Design Selected and the Owner is notified.
- ***a. Design is edited during review:** a new version is created, all approvals are reset and reviewers are asked to review again.
- ***b. Reviewer is removed from the project:** the pending review is cancelled and the Owner is informed.

**Postconditions**

- *Success:* every decision is permanently recorded against an exact version.
- *Always:* a project is never Approved on a version someone did not review.

**Related requirements:** FR-COL-21–32, FR-PRJ-11–13, FR-EDT-40.

### 7.2 UC-35 Subscribe to Plan

| Field | Details |
| --- | --- |
| Goal | Upgrade to a paid plan |
| Primary actor | Registered User |
| Supporting actors | Payment provider; Email provider |
| Preconditions | User is logged in with a verified email and is not already on the chosen plan |
| Trigger | User selects "Upgrade" |

**Main success scenario**

1. System shows the plans, their limits and the user's current usage.
2. User chooses a plan and a monthly or annual period.
3. System creates a subscription request with the payment provider and sends the user to the provider's secure payment page.
4. User completes payment on the provider's page.
5. The payment provider sends a signed payment event directly to the system.
6. System verifies the signature, processes the event exactly once, activates the plan, adds a ledger entry and issues an invoice.
7. System applies the new entitlements and notifies the user.

**Extensions**

- **2a. User is eligible for a trial:** the trial starts without payment.
- **4a. Payment fails or is abandoned:** nothing changes and the user can retry.
- **4b. Browser returns with "success" before the event arrives:** the system shows "processing"; the redirect alone never activates the plan.
- **5a. The same event arrives twice:** the second is ignored.
- **5b. The event never arrives:** daily reconciliation detects the payment and activates the plan.
- **6a. Signature is invalid:** the event is rejected and recorded as a security event.

**Postconditions**

- *Success:* the plan is active, with a ledger entry and an invoice.
- *Always:* no plan activates without a verified provider confirmation, and no payment is processed twice.

**Related requirements:** FR-BIL-01–19, FR-BIL-24–25, NFR-SEC-15.

## 8. Selection and Common Mistakes

Only the most important and riskiest use cases are fully described; the remaining 46 are covered by the catalog and their requirements.

### 8.1 Why These Four

| Use case | Reason for full description |
| --- | --- |
| UC-17 Generate Designs | Core value of the product, with complex failure paths |
| UC-21 Edit Design | Most-used flow, with permissions, concurrency and offline cases |
| UC-26 Review Design | Integrity rule binding approvals to an exact version |
| UC-35 Subscribe to Plan | Money: forged confirmations, duplicates and missed events |

If more full descriptions are required, the next candidates are UC-11 Invite Member, UC-28 Estimate Cost and UC-32 Share Design.

### 8.2 Common Mistakes

| Mistake | Why it is wrong |
| --- | --- |
| "Click Generate button" as a use case | A UI step, not a goal |
| One use case per functional requirement | Produces hundreds of ovals; group at user-goal level |
| «include» for optional behaviour | Optional behaviour is «extend» |
| Extend arrow from base to extension | Extend points from the extension to the base |
| Showing step order on the diagram | Use case diagrams show what, not in what order |
| Databases or internal services as actors | Actors lie outside the system boundary |
| Describing only the happy path | Extensions hold the real requirements and the likely bugs |

Every extension in the four descriptions becomes a test case in the testing strategy.
