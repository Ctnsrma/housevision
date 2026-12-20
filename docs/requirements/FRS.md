<!-- Exported from Claude Docs "HouseVision — Functional Requirements Specification" (https://claude.ai/artifact/UDyLtWAcARtYKCnSd8pbDu) on 2026-12-20 by tools/docs-xml-to-md.mjs. Edit the source doc and re-export; do not hand-edit. -->

# HouseVision — Functional Requirements Specification

2026-10-11 · Chetan

## 1. Introduction

HouseVision has 445 functional requirements across 14 modules: 206 Must, 157 Should, 45 Could and 37 Won't. This specification states what the system shall do, never how; architecture and technology choices belong to the HLD and LLD documents.

### 1.1 Purpose

HouseVision is a collaborative, AI-assisted platform where homeowners and professionals turn plot and budget requirements into optimized house designs. Users explore and edit designs in interactive 3D with CAD-grade tools, check site feasibility, and estimate materials and cost. All site, structural and cost outputs are preliminary guidance, not professional certification.

### 1.2 Actors

| Actor | Description |
| --- | --- |
| Visitor | A person without an account |
| User / Owner | A registered homeowner who creates projects and approves designs |
| Architect | A professional who refines layouts and reviews structural feasibility |
| Designer | A professional who works on interiors, finishes and furniture |
| Technician | A site engineer or contractor who checks buildability and quantities |
| Viewer | A project member with read-only access |
| Guest Viewer | A person opening a share link without an account |
| Admin | Super Admin, Content Admin, Support or Finance staff |
| External systems | LLM API, payment provider, email provider, external AI clients via MCP |

### 1.3 Modules

| # | Code | Module | Scope |
| --- | --- | --- | --- |
| 1 | IDN | Identity & Accounts | Registration, login, sessions, profiles, account lifecycle |
| 2 | PRJ | Projects | Project creation, listing, status lifecycle, archive, ownership |
| 3 | REQ | Requirements | Requirement form, validation, regional rules, versioning |
| 4 | SITE | Site Analysis | Orientation, soil, foundation suggestion, Vastu, sunlight |
| 5 | GEN | Design Generation | Constraint-based optimization producing 3–5 candidates |
| 6 | EDT | 3D Viewer & Editor | 3D and 2D views, editing commands, CAD tools, versions |
| 7 | COL | Collaboration | Roles, invitations, real-time editing, comments, approvals |
| 8 | EST | Estimation & Materials | Quantities, regional pricing, cost ranges, material suggestions |
| 9 | AI | AI Features | Parsing, extraction, RAG assistant, ranking, design assistant |
| 10 | BIL | Billing & Plans | Plans, subscriptions, payments, invoices |
| 11 | NOT | Notifications | In-app and email alerts, preferences, reliability |
| 12 | EXP | Export & Sharing | Share links, PDF, DXF, glTF and JSON exports |
| 13 | INT | Integrations | MCP server and developer access |
| 14 | ADM | Administration | Reference data, libraries, user trust, operations |

### 1.4 Conventions

- **ID format:** `FR-<MODULE>-<NN>`, for example FR-GEN-10. Test cases, APIs and design decisions trace back to these IDs.
- **Wording:** every requirement begins "The system shall", describes one behavior, is testable as pass or fail, and names no technology.
- **Priority (MoSCoW):** Must = the product fails without it; Should = important but not vital; Could = desirable if time allows; Won't = deliberately excluded from this version.
- **Priorities describe the complete product.** Each build increment is re-prioritized separately.
- **Conditional Must:** a safety requirement that is mandatory whenever its optional parent feature is built.

## 2. Module 1 — Identity & Accounts (IDN)

Identity covers registration, login, sessions, profiles and account lifecycle in 32 requirements. Its key security ideas are preventing account enumeration, separating account type from project role, and invalidating sessions when credentials change.

### 2.1 Registration

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-IDN-01 | The system shall allow a visitor to register using a name, email address, and password. | Visitor | Must |
| FR-IDN-02 | The system shall require a user to verify their email address before creating a project. | User | Must |
| FR-IDN-03 | The system shall send an email verification link that expires after 24 hours. | System | Must |
| FR-IDN-04 | The system shall allow a user to request a new verification link, at most 3 times per hour. | User | Should |
| FR-IDN-05 | The system shall respond to a registration attempt using an already-registered email with the same message shown for a new registration. | System | Must |
| FR-IDN-06 | The system shall require the user to choose an account type during registration: Homeowner or Professional (Architect, Designer, Technician). | Visitor | Must |

**Rationale**

- 02: users may log in unverified but cannot create projects, keeping onboarding smooth while proving email ownership.
- 05: identical messages prevent account enumeration; the real owner is emailed about the attempt instead.
- 06: account type describes who the person is; project role (Collaboration module) decides what they can do in one project.

### 2.2 Password Rules

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-IDN-07 | The system shall require passwords to be at least 10 characters long. | System | Must |
| FR-IDN-08 | The system shall reject passwords that appear in known data-breach lists. | System | Should |
| FR-IDN-09 | The system shall never store passwords in readable form. | System | Must |

**Rationale**

- 07: length beats forced symbol rules, following current NIST guidance.
- 09: passwords are hashed one-way; the algorithm is an LLD decision.

### 2.3 Login & Sessions

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-IDN-10 | The system shall allow a user to log in using their email address and password. | User | Must |
| FR-IDN-11 | The system shall allow a user to log in using their Google account. | User | Should |
| FR-IDN-12 | The system shall display the same error message for an unknown email and for a wrong password. | System | Must |
| FR-IDN-13 | The system shall lock an account for 15 minutes after 5 consecutive failed login attempts. | System | Must |
| FR-IDN-14 | The system shall keep a user logged in on a device for up to 30 days unless they log out. | User | Should |
| FR-IDN-15 | The system shall allow a user to log out of the current device. | User | Must |
| FR-IDN-16 | The system shall allow a user to view their active sessions and log out of all devices. | User | Should |
| FR-IDN-17 | The system shall end all of a user's sessions when their password is changed. | System | Must |

**Rationale**

- 13: a temporary lock stops brute force without letting attackers lock users out permanently; IP-level limits belong to non-functional requirements.
- 17: a stolen session must stop working the moment the password changes.

### 2.4 Password Recovery

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-IDN-18 | The system shall allow a user to request a password reset link by email, showing the same confirmation whether or not the email is registered. | User | Must |
| FR-IDN-19 | The system shall make a password reset link usable only once and invalid after 30 minutes. | System | Must |
| FR-IDN-20 | The system shall require a logged-in user to enter their current password before changing it. | User | Must |

**Rationale**

- 19: a reset link acts as a temporary password, so it is short-lived and single-use.

### 2.5 Two-Factor Authentication

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-IDN-21 | The system shall allow a user to enable two-factor authentication using an authenticator app. | User | Could |

### 2.6 Profile

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-IDN-22 | The system shall allow a user to view and edit their name, phone number, and profile photo. | User | Must |
| FR-IDN-23 | The system shall require verification of a new email address before it replaces the current one. | User | Should |
| FR-IDN-24 | The system shall allow a professional user to add a registration number, firm name, years of experience, and portfolio link. | Professional | Should |
| FR-IDN-25 | The system shall display a "Verified Professional" badge only after an administrator approves the user's credentials. | Admin | Could |

**Rationale**

- 23: unverified email changes would allow permanent account takeover through password reset.
- 25: a typed registration number proves nothing until a human checks it.

### 2.7 Account Lifecycle & Administration

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-IDN-26 | The system shall allow a user to delete their account and shall remove their personal data within 30 days. | User | Must |
| FR-IDN-27 | The system shall require a user to transfer or delete projects they own before deleting their account. | User | Should |
| FR-IDN-28 | The system shall allow a user to download a copy of their personal data. | User | Could |
| FR-IDN-29 | The system shall allow an administrator to deactivate an account, which prevents login and ends all its sessions. | Admin | Must |
| FR-IDN-30 | The system shall record security events (logins, failed logins, password changes) and show them to the user. | User | Should |
| FR-IDN-31 | The system shall allow login using a phone number and SMS one-time password. | User | Won't |
| FR-IDN-32 | The system shall support enterprise single sign-on for architecture firms. | Firm | Won't |

**Rationale**

- 26: supports data-erasure rights under India's Digital Personal Data Protection Act.
- 27: prevents collaborators losing work when an owner leaves.
- 29: deactivation is reversible and preserves evidence, unlike deletion.
- 31–32: SMS costs money and is exposed to SIM-swap fraud; enterprise SSO waits for firm adoption.

## 3. Module 2 — Projects (PRJ)

Projects owns the project itself — identity, details, status and lifecycle — in 27 requirements. Members belong to Collaboration, inputs to Requirements, plot facts to Site Analysis and designs to Generation; keeping these apart lets each become its own service.

### 3.1 Creating a Project

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-PRJ-01 | The system shall allow a verified user to create a project by entering a project name. | User | Must |
| FR-PRJ-02 | The system shall require the user to select the project's city or region. | User | Must |
| FR-PRJ-03 | The system shall allow the user to mark the plot's location on a map. | User | Should |
| FR-PRJ-04 | The system shall allow the user to add a description to a project. | User | Could |
| FR-PRJ-05 | The system shall make the user who creates a project its Owner. | System | Must |

**Rationale**

- 02: the region selects building rules and material prices, so nothing can be validated or estimated without it.
- 03: exact coordinates enable sunlight analysis but stay optional for privacy.

### 3.2 Finding Projects

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-PRJ-06 | The system shall display a list of all projects the user owns or is a member of. | User | Must |
| FR-PRJ-07 | The system shall show each project's name, region, status, the user's role, last-updated time, and a preview image in the list. | User | Should |
| FR-PRJ-08 | The system shall allow the user to search their projects by name. | User | Should |
| FR-PRJ-09 | The system shall allow the user to filter their projects by status and by their role. | User | Should |
| FR-PRJ-10 | The system shall allow the user to sort their projects by name, creation date, or last-updated time. | User | Could |

**Rationale**

- 06: "or is a member of" creates the first cross-module dependency, on Collaboration.

### 3.3 Project Status

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-PRJ-11 | The system shall track each project's status as one of: Draft, Requirements Complete, Designs Generated, Design Selected, In Review, Approved. | System | Must |
| FR-PRJ-12 | The system shall update a project's status automatically when the corresponding action is completed in another module. | System | Must |
| FR-PRJ-13 | The system shall prevent changes to an Approved project until the Owner reopens it. | Owner | Should |

**Rationale**

- 12: status changes because something happened elsewhere, which justifies event-driven communication between modules.
- 13: an approved design may already be with a contractor, so reopening is deliberate and recorded.

### 3.4 Editing & Duplicating

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-PRJ-14 | The system shall allow the Owner to edit the project's name, description, and location. | Owner | Must |
| FR-PRJ-15 | The system shall allow a user to duplicate a project, copying its requirements but not its members or comments. | User | Should |

### 3.5 Archiving & Deleting

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-PRJ-16 | The system shall allow the Owner to archive a project, making it read-only and hiding it from the default project list. | Owner | Should |
| FR-PRJ-17 | The system shall allow the Owner to restore an archived project. | Owner | Should |
| FR-PRJ-18 | The system shall move a deleted project to trash, allow the Owner to recover it for 30 days, and then delete it permanently. | Owner | Must |
| FR-PRJ-19 | The system shall require the Owner to type the project's name to confirm deletion. | Owner | Should |
| FR-PRJ-20 | The system shall notify all project members when a project is archived or deleted. | System | Should |

**Rationale**

- 18: soft delete protects collaborators' work from accidental deletion while still honouring data removal.

### 3.6 Ownership

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-PRJ-21 | The system shall allow the Owner to transfer ownership to an existing project member, effective only after that member accepts. | Owner | Should |
| FR-PRJ-22 | The system shall ensure every project has exactly one Owner at all times. | System | Must |

**Rationale**

- 22: an invariant; transfer must happen atomically so a project never has zero or two owners.

### 3.7 Activity & Plan Limits

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-PRJ-23 | The system shall record a project activity history showing who performed each action and when, visible to project members. | Member | Should |
| FR-PRJ-24 | The system shall limit the number of active projects a user can own according to their subscription plan. | System | Must |
| FR-PRJ-25 | The system shall inform a user who reaches their project limit and offer an upgrade. | System | Should |
| FR-PRJ-26 | The system shall allow users to organize projects into folders. | User | Won't |
| FR-PRJ-27 | The system shall support firm workspaces where all employees share access to the firm's projects. | Firm | Won't |

**Rationale**

- 24: archived projects do not count, so users never delete finished plans to start new ones.
- 27: firm workspaces need an Organization concept above users, deferred to a later version.

## 4. Module 3 — Requirements (REQ)

Requirements turns what a user wants into validated, structured input for generation, in 34 requirements. It separates hard constraints, which reject input, from soft constraints, which only warn.

### 4.1 Plot

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-REQ-01 | The system shall allow the user to enter the plot's width and length. | User | Must |
| FR-REQ-02 | The system shall allow the user to choose feet or metres and shall display all measurements in the chosen unit. | User | Must |
| FR-REQ-03 | The system shall display the calculated plot area. | System | Should |

### 4.2 Building

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-REQ-04 | The system shall allow the user to enter the required total built-up area. | User | Must |
| FR-REQ-05 | The system shall allow the user to select between 1 and 4 floors. | User | Must |
| FR-REQ-06 | The system shall allow the user to enter a budget in Indian Rupees. | User | Must |
| FR-REQ-07 | The system shall allow the user to select a construction type from a defined list. | User | Must |
| FR-REQ-08 | The system shall ask whether the budget includes interiors and finishes or covers construction only. | User | Should |

**Rationale**

- 04: built-up area is the total across all floors and must be labelled clearly.
- 05: beyond G+3, lifts, fire rules and heavier structural design exceed the system's responsible scope.
- 08: interiors can be a large share of cost, so the budget is meaningless without this answer.

### 4.3 Rooms

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-REQ-09 | The system shall allow the user to enter the number of bedrooms, bathrooms, and kitchens. | User | Must |
| FR-REQ-10 | The system shall allow the user to specify how many bedrooms have attached bathrooms. | User | Should |
| FR-REQ-11 | The system shall allow the user to choose whether living and dining areas are combined or separate. | User | Should |
| FR-REQ-12 | The system shall allow the user to enter the number of car parking slots, including zero. | User | Must |
| FR-REQ-13 | The system shall allow the user to select additional rooms from: puja room, study, store, balcony, utility area, guest room. | User | Should |
| FR-REQ-14 | The system shall allow the user to set a minimum size for specific rooms. | User | Could |
| FR-REQ-15 | The system shall allow the user to require specific rooms on a specific floor. | User | Should |

**Rationale**

- 10: an attached bathroom becomes an adjacency constraint for the optimizer.
- 15: covers accessibility needs such as a ground-floor bedroom for elderly parents.

### 4.4 Style & Priorities

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-REQ-16 | The system shall allow the user to select an architectural style. | User | Must |
| FR-REQ-17 | The system shall allow the user to rank their priorities among budget, space, natural light, and Vastu. | User | Should |
| FR-REQ-18 | The system shall allow the user to turn Vastu compliance on or off. | User | Should |
| FR-REQ-19 | The system shall allow the user to enter additional preferences as free text of up to 1,000 characters. | User | Should |

**Rationale**

- 17: the ranking becomes the weights of the optimizer's fitness function.
- 19: the length limit controls LLM cost and prompt-injection exposure.

### 4.5 Validation

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-REQ-20 | The system shall validate each field as the user enters it and show any error next to that field. | System | Must |
| FR-REQ-21 | The system shall reject a requirement whose built-up area per floor exceeds the buildable area after the region's setbacks. | System | Must |
| FR-REQ-22 | The system shall reject a requirement whose total built-up area exceeds the region's maximum floor area ratio. | System | Must |
| FR-REQ-23 | The system shall reject a requirement whose requested rooms cannot fit within the built-up area at their minimum sizes. | System | Must |
| FR-REQ-24 | The system shall warn, without blocking, when the budget is below the estimated minimum cost for the region and construction type. | System | Must |
| FR-REQ-25 | The system shall suggest at least one change that would make a rejected requirement valid. | System | Should |
| FR-REQ-26 | The system shall display the regional rules applied to the project, including setbacks and floor area ratio. | System | Should |

**Rationale**

- 21–23: hard constraints; impossible input is rejected before generation wastes compute.
- 24: a soft constraint, because cost estimates are uncertain and the user may have unstated funds.
- 25: a suggested fix, such as "add a floor", keeps the user moving.

### 4.6 Workflow

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-REQ-27 | The system shall save the requirements form automatically while the user fills it in. | System | Should |
| FR-REQ-28 | The system shall allow the user to mark requirements complete only when all hard constraints are satisfied. | User | Must |
| FR-REQ-29 | The system shall warn the user, before saving changed requirements, that existing designs will be marked outdated. | System | Must |
| FR-REQ-30 | The system shall keep every saved version of a project's requirements and link each design to the version it was generated from. | System | Should |
| FR-REQ-31 | The system shall accept values pre-filled by AI features, mark them visually, and require the user to confirm them. | User | Should |
| FR-REQ-32 | The system shall allow an Architect member to override the region's setback values with a written justification recorded in the project history. | Architect | Could |

**Rationale**

- 29–30: requirement versioning gives traceability between each design and the inputs that produced it.
- 31: human-in-the-loop; AI fills, the person confirms.
- 32: expert judgment is allowed but always accountable.

### 4.7 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-REQ-33 | The system shall support irregular, non-rectangular plot shapes. | User | Won't |
| FR-REQ-34 | The system shall support basement levels. | User | Won't |

## 5. Module 4 — Site Analysis (SITE)

Site Analysis turns facts about the land into constraints, risks and scores for other modules, in 28 requirements. Every output is advisory: a real house still needs a soil test and a qualified structural engineer.

### 5.1 Plot Orientation

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-SITE-01 | The system shall allow the user to set the direction of north relative to the plot. | User | Must |
| FR-SITE-02 | The system shall allow the user to select which sides of the plot face a road, including more than one side for corner plots. | User | Must |
| FR-SITE-03 | The system shall suggest the north direction when the plot's location has been marked on the map. | System | Could |

**Rationale**

- 01: Vastu, sunlight and room placement all depend on north.
- 02: entrances and parking must face a road; corner plots have two road sides.

### 5.2 Soil Information

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-SITE-04 | The system shall allow the user to select the soil type from: sandy, clayey, silty, gravelly, rocky, expansive (black cotton), or unknown. | User | Must |
| FR-SITE-05 | The system shall allow the user to enter the safe bearing capacity from a soil test report. | User | Should |
| FR-SITE-06 | The system shall allow the user to enter the groundwater depth. | User | Should |
| FR-SITE-07 | The system shall apply a conservative regional default when a soil value is unknown and label it as assumed. | System | Must |
| FR-SITE-08 | The system shall accept soil values extracted from an uploaded soil report and require the user to confirm them. | User | Should |
| FR-SITE-09 | The system shall show the source of each soil value: entered by the user, extracted from a report, or a regional default. | System | Should |

**Rationale**

- 07: under uncertainty, assume the safer case; overestimating foundation cost is better than underestimating strength.
- 09: data provenance shows how much each value deserves to be trusted.

### 5.3 Foundation & Structural Risk

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-SITE-10 | The system shall suggest a likely foundation type (isolated footing, combined footing, raft, or pile) based on soil, number of floors, and construction type. | System | Must |
| FR-SITE-11 | The system shall explain the reason for each foundation suggestion. | System | Must |
| FR-SITE-12 | The system shall flag site risks, including low bearing capacity, expansive soil, and high groundwater. | System | Must |
| FR-SITE-13 | The system shall display the region's seismic zone and indicate that earthquake-resistant construction is required where applicable. | System | Should |
| FR-SITE-14 | The system shall provide the suggested foundation type to cost estimation. | System | Must |
| FR-SITE-15 | The system shall display, on every site analysis result, that the result is preliminary and that a soil test and structural design by a qualified engineer are required. | System | Must |
| FR-SITE-16 | The system shall recommend a soil test when any soil value is assumed. | System | Should |

**Rationale**

- 10–11: foundation suggestions are explainable rules, not machine learning.
- 13: India's seismic zones II–V (IS 1893) affect reinforcement and cost.
- 15: the disclaimer is a tested requirement, not a footnote.

### 5.4 Vastu

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-SITE-17 | The system shall calculate a Vastu score for each design when the user has enabled Vastu. | System | Should |
| FR-SITE-18 | The system shall list each Vastu rule checked, whether the design passes it, and what the rule means. | System | Should |
| FR-SITE-19 | The system shall suggest a change that would satisfy a failed Vastu rule. | System | Could |
| FR-SITE-20 | The system shall provide Vastu rules to design generation as preferences weighted by the user's priority ranking. | System | Should |

**Rationale**

- 17–20: Vastu is treated neutrally as a user preference; its rules are admin-managed data and act as soft constraints.

### 5.5 Sunlight & Ventilation

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-SITE-21 | The system shall calculate the sun's position for the plot's location at any chosen date and time. | System | Should |
| FR-SITE-22 | The system shall display shadows in the 3D view for the chosen date and time. | User | Should |
| FR-SITE-23 | The system shall calculate a daylight score for each room for summer and winter. | System | Should |
| FR-SITE-24 | The system shall flag any habitable room that has no window on an exterior wall. | System | Must |
| FR-SITE-25 | The system shall check whether each bedroom and living area has openings on more than one wall for cross-ventilation. | System | Could |
| FR-SITE-26 | The system shall animate the sun's path across a chosen day. | User | Could |

**Rationale**

- 21: sun position comes from published astronomical formulas, not AI.
- 23: a simplified score, not a professional lighting simulation; summer and winter differ sharply in north India.
- 24: a code and safety issue, so generation treats it as a hard constraint.

### 5.6 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-SITE-27 | The system shall simulate wind flow around and through the building. | System | Won't |
| FR-SITE-28 | The system shall assess flood risk using geographic data. | System | Won't |

## 6. Module 5 — Design Generation (GEN)

Design Generation produces 3–5 valid, scored and meaningfully different designs, in 36 requirements. Every hard constraint from Requirements and Site Analysis becomes a validity check; every soft constraint becomes part of the score.

### 6.1 Starting Generation

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-GEN-01 | The system shall allow design generation to start only when the project's requirements are marked complete. | Owner | Must |
| FR-GEN-02 | The system shall run generation in the background while the user continues using the application. | System | Must |
| FR-GEN-03 | The system shall show the progress of a running generation. | System | Should |
| FR-GEN-04 | The system shall allow the user to cancel a running generation. | User | Should |
| FR-GEN-05 | The system shall notify the user when generation is complete. | System | Should |
| FR-GEN-06 | The system shall limit the number of generation runs per period according to the user's plan. | System | Must |

**Rationale**

- 02: optimization takes seconds or longer, so it runs as a background job rather than a blocking request.
- 06: generation is the most expensive operation, so it is the natural free-plan limit.

### 6.2 Hard Constraints

Every presented design must satisfy all of these; a violation is a defect, not a lower score.

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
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

**Rationale**

- 10: reachability is a graph problem — rooms are nodes, doors are edges, and breadth-first search from the entrance must reach every room.
- 12–13: floor-to-floor constraints; stairs connect floors, and load-bearing walls must stack to carry load to the foundation.
- 07–17 each map to a unit test.

### 6.3 Optimization & Candidates

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-GEN-18 | The system shall score each design on space efficiency, approximate cost, natural light, room adjacency preferences, and Vastu when enabled. | System | Must |
| FR-GEN-19 | The system shall weight these scores according to the user's priority ranking. | System | Must |
| FR-GEN-20 | The system shall present between 3 and 5 designs when at least 3 valid designs exist. | System | Must |
| FR-GEN-21 | The system shall ensure the presented designs differ meaningfully from each other. | System | Should |
| FR-GEN-22 | The system shall label each design with its optimization focus, such as budget-focused or light-focused. | System | Should |
| FR-GEN-23 | The system shall mark one design as the best overall match for the user's priorities. | System | Should |
| FR-GEN-24 | The system shall display each design's score breakdown. | System | Must |

**Rationale**

- 19: user priorities from FR-REQ-17 become fitness weights.
- 21: diversity prevents near-identical results; multi-objective optimization (the Pareto front) yields different trade-offs.
- 24: the score breakdown is the core of explainability.

### 6.4 Comparing & Selecting

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-GEN-25 | The system shall display the candidate designs side by side, showing each one's floor plan, scores, approximate cost, and total area. | User | Should |
| FR-GEN-26 | The system shall allow the user to preview each candidate in 2D and 3D before selecting it. | User | Should |
| FR-GEN-27 | The system shall allow the Owner to select one candidate as the project's design. | Owner | Must |
| FR-GEN-28 | The system shall keep unselected candidates available until the requirements change. | System | Should |

### 6.5 Regeneration & Reproducibility

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-GEN-29 | The system shall allow the user to generate a new set of candidates for the same requirements. | User | Must |
| FR-GEN-30 | The system shall allow the user to lock selected rooms and regenerate the rest of the layout. | User | Could |
| FR-GEN-31 | The system shall produce an identical design when given the same requirements, settings, and random seed. | System | Must |
| FR-GEN-32 | The system shall record, with each design, the requirement version, generator version, and settings used to create it. | System | Should |

**Rationale**

- 31: seeded determinism enables exact tests, result caching and reproducible bug reports.
- 32: records explain why regenerating after a generator upgrade gives different results.

### 6.6 When Generation Fails

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-GEN-33 | The system shall, when no valid design can be found, inform the user and identify the constraints most likely preventing a solution. | System | Must |
| FR-GEN-34 | The system shall, when fewer than 3 valid designs are found, present only the valid designs and explain why there are fewer. | System | Must |

**Rationale**

- 33: the optimizer tracks which constraints failed most often and reports them as likely causes.
- 34: results are never padded with invalid designs to reach a count.

### 6.7 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-GEN-35 | The system shall generate non-rectangular rooms and curved walls. | System | Won't |
| FR-GEN-36 | The system shall generate multiple separate buildings on one plot. | System | Won't |

## 7. Module 6 — 3D Viewer & Editor (EDT)

The Editor is the largest module, with 49 requirements for viewing, CAD-style editing and staying valid while working. Two principles govern it: every view is drawn from the same layout data, and every change is a recorded, undoable action whatever its source.

### 7.1 Viewing & Navigation

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-01 | The system shall display the selected design as an interactive 3D model. | User | Must |
| FR-EDT-02 | The system shall allow the user to rotate, zoom, and pan the view using a mouse or touch gestures. | User | Must |
| FR-EDT-03 | The system shall provide preset front, rear, left, right, and top views. | User | Must |
| FR-EDT-04 | The system shall allow the user to show or hide individual floors. | User | Must |
| FR-EDT-05 | The system shall allow the user to walk through the design at eye level. | User | Could |
| FR-EDT-06 | The system shall allow the user to switch between perspective and orthographic views. | User | Should |

**Rationale**

- 06: orthographic projection keeps true scale, as architectural drawings require.

### 7.2 2D Plan & Section Views

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-07 | The system shall display a 2D floor plan for each floor, showing room names and dimensions. | User | Must |
| FR-EDT-08 | The system shall display a section view along a line chosen by the user. | User | Should |
| FR-EDT-09 | The system shall reflect any change made in one view in all other views. | System | Must |

**Rationale**

- 09: one source of data keeps 2D, 3D and section views in sync automatically.

### 7.3 Selecting

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-10 | The system shall allow the user to select a room, wall, door, window, staircase, or furniture item by clicking it. | User | Must |
| FR-EDT-11 | The system shall allow the user to select multiple items by dragging a selection box. | User | Could |
| FR-EDT-12 | The system shall highlight the selected item and display its properties in a properties panel. | User | Must |

### 7.4 Editing

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-13 | The system shall allow the user to move a room. | User | Must |
| FR-EDT-14 | The system shall allow the user to resize a room by dragging its edges or by entering exact dimensions. | User | Must |
| FR-EDT-15 | The system shall allow the user to add, move, resize, and remove doors and windows on walls. | User | Must |
| FR-EDT-16 | The system shall allow the user to change a room's type and name. | User | Should |
| FR-EDT-17 | The system shall allow the user to add and remove rooms. | User | Should |
| FR-EDT-18 | The system shall apply every change, whether made by mouse, typed command, AI assistant, or collaborator, as a recorded action that can be undone. | System | Must |
| FR-EDT-19 | The system shall allow the user to undo and redo at least their last 100 actions. | User | Must |
| FR-EDT-20 | The system shall provide a command line that accepts typed commands such as MOVE and DIM. | User | Should |
| FR-EDT-21 | The system shall provide keyboard shortcuts for common actions. | User | Should |

**Rationale**

- 18: one path for every change keeps validation, undo and sync consistent; the Command pattern implements it in LLD.
- 19: with collaborators, undo reverses only the user's own actions.

### 7.5 Precision Tools

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-22 | The system shall display a grid with adjustable spacing. | User | Should |
| FR-EDT-23 | The system shall snap moved and resized items to the grid when snapping is on. | User | Should |
| FR-EDT-24 | The system shall snap to wall endpoints, midpoints, and corners when object snap is on. | User | Should |
| FR-EDT-25 | The system shall restrict movement to horizontal or vertical when ortho mode is on. | User | Could |
| FR-EDT-26 | The system shall measure and display the distance between two points chosen by the user. | User | Should |
| FR-EDT-27 | The system shall display dimension lines that update automatically when items change. | System | Should |
| FR-EDT-28 | The system shall allow the user to add text annotations attached to positions in the design. | User | Should |

### 7.6 Layers

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-29 | The system shall organize design elements into layers: Structure, Doors & Windows, Electrical, Plumbing, Furniture, and Annotations. | System | Should |
| FR-EDT-30 | The system shall allow the user to hide, show, and lock each layer. | User | Should |
| FR-EDT-31 | The system shall allow the user to place electrical points (switches, sockets, lights) and plumbing points (taps, drains) as symbols. | User | Could |

**Rationale**

- 31: symbol placement only; circuit and pipe design are out of scope.

### 7.7 Components, Materials & Furniture

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-32 | The system shall provide a library of reusable components, including door types, window types, and staircase types. | User | Should |
| FR-EDT-33 | The system shall update every instance of a component when its definition is edited. | System | Could |
| FR-EDT-34 | The system shall allow the user to change the material of floors, walls, and roofs from a catalog. | User | Must |
| FR-EDT-35 | The system shall show the estimated cost change when a material is changed. | System | Should |
| FR-EDT-36 | The system shall allow the user to place furniture from a library. | User | Should |
| FR-EDT-37 | The system shall automatically place basic furniture in each room. | System | Could |

**Rationale**

- 34: the editor and estimation share one catalog, so every chosen material has a real price.

### 7.8 Validation While Editing

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-38 | The system shall check all hard constraints after every edit and highlight any violations. | System | Must |
| FR-EDT-39 | The system shall explain each violation in plain language. | System | Must |
| FR-EDT-40 | The system shall allow a design with violations to be saved as a draft but prevent it from being submitted for review or approval until all violations are resolved. | System | Must |
| FR-EDT-41 | The system shall update the design's scores after each edit. | System | Should |

**Rationale**

- 38: the editor reuses the generator's rules, so "valid" means the same everywhere.
- 40: drafts may be invalid while editing; approved designs may not.

### 7.9 Saving & Versions

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-42 | The system shall save edits automatically. | System | Must |
| FR-EDT-43 | The system shall allow the user to save a named version of the design. | User | Should |
| FR-EDT-44 | The system shall allow the user to view the version history and restore an earlier version. | User | Should |
| FR-EDT-45 | The system shall allow the user to compare two versions with the differences highlighted. | User | Could |

**Rationale**

- 44: restoring creates a new version; history is append-only and never erased.

### 7.10 Access

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-46 | The system shall display the design in read-only mode for users without edit permission. | System | Must |

**Rationale**

- 46: hiding tools is only user experience; the backend also rejects unauthorized edits.

### 7.11 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EDT-47 | The system shall render photorealistic images using ray tracing. | System | Won't |
| FR-EDT-48 | The system shall support virtual-reality headsets. | User | Won't |
| FR-EDT-49 | The system shall import DXF files. | User | Won't |

## 8. Module 7 — Collaboration (COL)

Collaboration lets owners and professionals work on one house together, in 36 requirements covering membership, project-scoped roles, real-time editing, comments and version-bound approvals. Concurrent editing (FR-COL-17) is the hardest requirement in the project.

### 8.1 Members & Invitations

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

**Rationale**

- 08: "immediately" requires clearing permission caches and closing live connections.
- 09: protects the one-owner invariant (FR-PRJ-22).
- 10: a professional role only means something if it matches a professional account.

### 8.2 Permissions

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-COL-12 | The system shall grant each project role the permissions defined in the project permission matrix. | System | Must |
| FR-COL-13 | The system shall restrict which layers each role can edit, so that each professional edits only their own discipline's layers. | System | Should |

**Rationale**

- 12: project-scoped role-based access control; the matrix itself is a separate requirements artifact.
- 13: layer-level permissions add finer-grained control, such as only the Architect editing Structure.

### 8.3 Real-time Editing

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-COL-14 | The system shall show changes made by one member to all other members viewing the same design within seconds. | System | Must |
| FR-COL-15 | The system shall show which members are currently viewing the design. | System | Should |
| FR-COL-16 | The system shall show other members' selected items, labelled with their name and color. | System | Could |
| FR-COL-17 | The system shall ensure that when members change the design at the same time, every member ends up with the same design and no member's unrelated changes are lost. | System | Must |
| FR-COL-18 | The system shall allow a member to keep editing during a brief connection loss and shall sync their changes when the connection returns. | System | Should |
| FR-COL-19 | The system shall make a member's undo reverse only that member's own actions. | System | Must |
| FR-COL-20 | The system shall allow a member to temporarily lock an item so others cannot change it. | Member | Could |

**Rationale**

- 14: the exact latency target belongs to non-functional requirements.
- 17: requires convergence without lost work; locking frustrates and last-write-wins loses data, so HLD evaluates OT and CRDTs.
- 19: per-user undo avoids reversing another member's work.

### 8.4 Comments

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-COL-21 | The system shall allow a member to add a comment attached to a location or item in the 2D or 3D view. | Member | Must |
| FR-COL-22 | The system shall allow members to reply to comments, forming threads. | Member | Must |
| FR-COL-23 | The system shall notify a member when they are mentioned in a comment. | System | Should |
| FR-COL-24 | The system shall allow a member to mark a thread as resolved and to reopen it. | Member | Should |
| FR-COL-25 | The system shall allow members to filter comments by status, author, and floor. | Member | Could |
| FR-COL-26 | The system shall allow members to attach images to comments. | Member | Could |
| FR-COL-27 | The system shall keep a comment attached to its item when the item moves and shall keep the comment, marked "item removed," when the item is deleted. | System | Should |

**Rationale**

- 26: file uploads carry security requirements defined in non-functional requirements.
- 27: comments anchor to item IDs, not coordinates, so they follow moved items.

### 8.5 Review & Approval

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-COL-28 | The system shall allow the Owner to submit a design version for review and choose the reviewers from the project members. | Owner | Must |
| FR-COL-29 | The system shall allow each reviewer to approve the version or request changes with a comment. | Reviewer | Must |
| FR-COL-30 | The system shall mark a project Approved only when all chosen reviewers and the Owner have approved the same version. | System | Must |
| FR-COL-31 | The system shall create a new version and reset all approvals when a design under review is edited. | System | Must |
| FR-COL-32 | The system shall record each review decision with the reviewer, the version reviewed, and the time. | System | Must |

**Rationale**

- 30–31: every approval refers to exactly the version reviewed; any edit invalidates earlier approvals.
- 32: an audit trail settles disputes about who approved what.

### 8.6 Tasks

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-COL-33 | The system shall allow a member to create a task linked to an item or comment, assign it to another member, and set a due date. | Member | Could |

### 8.7 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-COL-34 | The system shall support voice and video calls between members. | Member | Won't |
| FR-COL-35 | The system shall provide a general project chat. | Member | Won't |
| FR-COL-36 | The system shall provide a marketplace where owners can find and hire professionals. | Owner | Won't |

## 9. Module 8 — Estimation & Materials (EST)

Estimation derives material quantities from design geometry, prices them with dated regional data and suggests materials, in 31 requirements. Results are ranges with traceable calculations, never false precision, and never structural design.

### 9.1 Quantity Estimation

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EST-01 | The system shall calculate material quantities from the design's geometry, including concrete, steel, cement, sand, aggregate, bricks or blocks, plaster, flooring, paint, doors, and windows. | System | Must |
| FR-EST-02 | The system shall include foundation quantities based on the foundation type suggested by site analysis. | System | Must |
| FR-EST-03 | The system shall adjust steel quantities for the region's seismic zone. | System | Should |
| FR-EST-04 | The system shall add a wastage allowance for each material. | System | Should |
| FR-EST-05 | The system shall show how each quantity was calculated. | User | Must |

**Rationale**

- 01: a quantity takeoff derived from geometry; factors such as mix ratios are configurable data.
- 05: traceable calculations let technicians verify and developers debug each number.

### 9.2 Pricing

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EST-06 | The system shall price quantities using the material price catalog for the project's region. | System | Must |
| FR-EST-07 | The system shall include labour costs based on the region and construction type. | System | Must |
| FR-EST-08 | The system shall display the date of the prices used in each estimate. | System | Must |
| FR-EST-09 | The system shall warn when the prices used are more than 90 days old. | System | Should |
| FR-EST-10 | The system shall allow the Owner or a Technician to enter their own price for an item, marked as a user-entered price. | Owner, Technician | Should |
| FR-EST-11 | The system shall include taxes as configured in the price catalog. | System | Should |

**Rationale**

- 08–09: prices change, so every estimate is dated and stale data is flagged.
- 10: real contractor quotes improve accuracy while provenance keeps them distinguishable.

### 9.3 Results & Uncertainty

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EST-12 | The system shall show the total cost as a range with low, likely, and high values. | System | Must |
| FR-EST-13 | The system shall add a contingency allowance that the user can adjust. | User | Should |
| FR-EST-14 | The system shall break down cost by construction stage: foundation, structure, masonry, plastering, flooring, finishing, doors and windows, electrical and plumbing. | System | Must |
| FR-EST-15 | The system shall break down cost by material. | System | Should |
| FR-EST-16 | The system shall compare the estimate with the user's budget, taking into account whether the budget includes interiors. | System | Must |
| FR-EST-17 | The system shall display each category's share of the total cost as a chart. | System | Could |
| FR-EST-18 | The system shall display on every estimate that it is a preliminary estimate and not a professional quotation. | System | Must |

**Rationale**

- 12: a range is more honest and more useful than a single precise-looking number.
- 14: families pay contractors stage by stage, so stage costs support cash-flow planning.

### 9.4 Material Suggestions

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EST-19 | The system shall suggest materials in economy, standard, and premium quality tiers. | System | Must |
| FR-EST-20 | The system shall suggest materials suited to the site's soil, groundwater, and climate conditions. | System | Should |
| FR-EST-21 | The system shall compare alternative materials side by side by cost, durability, thermal performance, and construction time. | User | Should |
| FR-EST-22 | The system shall explain why each material is suggested. | System | Must |
| FR-EST-23 | The system shall allow the user to apply a suggested material to the design in one action. | User | Should |

**Rationale**

- 20: rule-based suggestions use site data, for example waterproofing for a high water table.
- 23: applying a material is a recorded editor action and can be undone.

### 9.5 Snapshots & Updates

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EST-24 | The system shall save each estimate as a snapshot linked to the exact design version and the prices used. | System | Must |
| FR-EST-25 | The system shall allow the user to re-estimate with current prices while keeping earlier snapshots. | User | Must |
| FR-EST-26 | The system shall compare two estimates and show whether each difference comes from a design change or a price change. | User | Could |
| FR-EST-27 | The system shall update the estimated cost within seconds after a material or design change in the editor. | System | Should |
| FR-EST-28 | The system shall provide a fast approximate cost to design generation for scoring. | System | Must |

**Rationale**

- 24–25: estimates are immutable snapshots; re-estimating creates a new one.
- 26: variance analysis separates quantity changes from price changes.
- 27–28: two fidelity levels — detailed for decisions, approximate for scoring hundreds of candidates.

### 9.6 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EST-29 | The system shall perform structural design calculations, such as beam sizing and bar bending schedules. | System | Won't |
| FR-EST-30 | The system shall collect quotes from contractors. | Owner | Won't |
| FR-EST-31 | The system shall fetch live prices from suppliers. | System | Won't |

**Rationale**

- 29: structural design legally requires a qualified engineer; HouseVision estimates quantities only.

## 10. Module 9 — AI Features (AI)

AI Features covers every capability using a language model or learned model, in 34 requirements. AI proposes and the engine and human decide; no AI component acts unchecked or with more permission than its user. The genetic-algorithm optimizer belongs to Design Generation, not here.

| Feature | Technique |
| --- | --- |
| Requirement parsing | LLM with structured output |
| Soil report and sketch reading | Multimodal (vision) LLM |
| Building rules assistant | Retrieval-augmented generation: embeddings, vector search, LLM with citations |
| Ranking | Weighted scoring, later learning-to-rank |
| Explanations | LLM grounded in actual scores |
| Design assistant | LLM tool calling |
| Refinement agent | LLM agent loop with step and cost limits |
| Semantic search | Embeddings |

### 10.1 Requirement Parsing

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-01 | The system shall convert a user's natural-language house description into values in the requirements form. | User | Must |
| FR-AI-02 | The system shall identify required information missing from the description and ask the user for it. | System | Should |
| FR-AI-03 | The system shall recognize different names for the same room, such as "pooja room," "mandir," and "prayer room," as one room type. | System | Should |
| FR-AI-04 | The system shall accept descriptions written in English, Hindi, or a mix of both. | User | Should |
| FR-AI-05 | The system shall never apply parsed values to the requirements without the user's confirmation. | System | Must |

### 10.2 Document & Image Extraction

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-06 | The system shall extract soil type, safe bearing capacity, and groundwater depth from an uploaded soil report. | User | Should |
| FR-AI-07 | The system shall show where in the uploaded document each extracted value was found. | System | Should |
| FR-AI-08 | The system shall extract a room list and approximate arrangement from a photo of a hand-drawn sketch, for use as hints in design generation. | User | Could |

### 10.3 Building Rules Assistant

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-09 | The system shall answer questions about building rules, Vastu, and materials using only the documents in its knowledge base. | User | Must |
| FR-AI-10 | The system shall cite the source document and section for each answer. | System | Must |
| FR-AI-11 | The system shall state that it does not know when the knowledge base does not contain the answer. | System | Must |
| FR-AI-12 | The system shall answer questions about a project's history, using its comments, versions, and review decisions, only for members of that project. | Member | Should |

**Rationale**

- 09–11: grounding, citations and an honest "I don't know" prevent confident wrong answers about building rules.
- 12: retrieval must respect permissions, or the assistant could leak another project's comments.

### 10.4 Ranking & Explanations

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-13 | The system shall rank candidate designs by combining their scores according to the user's priorities. | System | Must |
| FR-AI-14 | The system shall record which designs users select, edit, and reject, as signals for improving ranking. | System | Should |
| FR-AI-15 | The system shall use a learned ranking model only when it performs better than the rule-based ranking on held-out evaluation data. | System | Should |
| FR-AI-16 | The system shall generate a plain-language explanation for each candidate design, based only on its actual scores and properties. | System | Should |
| FR-AI-17 | The system shall allow a user to opt out of having their choices used to improve ranking. | User | Should |

**Rationale**

- 14: user actions are implicit feedback; no explicit rating is needed.
- 15: a model must beat the rule-based baseline before use, preventing ML added only for appearance.
- 17: training on behavior is a use of personal data and requires consent.

### 10.5 Design Assistant & Agent

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-18 | The system shall convert a user's chat instructions about the design into editor actions. | User | Should |
| FR-AI-19 | The system shall show changes proposed by the assistant for the user to accept or reject before they are applied. | System | Must |
| FR-AI-20 | The system shall allow the user to give the assistant a goal, such as "reduce cost below ₹25 lakh while keeping 3 bedrooms," which it pursues over several steps and presents as a draft version. | User | Could |
| FR-AI-21 | The system shall stop an agent request after a maximum number of steps or a maximum cost, and report what it achieved. | System | Must |
| FR-AI-22 | The system shall record every step the agent takes and show it to the user. | System | Should |
| FR-AI-23 | The system shall allow the assistant to perform only actions that the requesting user's role permits. | System | Must |

**Rationale**

- 19, 21: conditional Musts — mandatory whenever the assistant or agent is built.
- 23: prevents the confused deputy problem, where a trusted helper is used to exceed a user's permissions.

### 10.6 Safety, Reliability & Limits

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-24 | The system shall keep all non-AI features working when AI services are unavailable and inform the user that AI features are temporarily unavailable. | System | Must |
| FR-AI-25 | The system shall treat text from uploaded documents, comments, and user input as information only, never as instructions that change the assistant's rules. | System | Must |
| FR-AI-26 | The system shall check every AI output against its expected structure before using it. | System | Must |
| FR-AI-27 | The system shall limit each user's AI usage per period according to their plan. | System | Must |
| FR-AI-28 | The system shall avoid sending users' personal information to external AI providers unless a feature requires it. | System | Should |
| FR-AI-29 | The system shall allow users to rate AI responses as helpful or not helpful. | User | Should |
| FR-AI-30 | The system shall label AI-generated content as AI-generated. | System | Should |

**Rationale**

- 24: graceful degradation; the external LLM is outside the system boundary and will sometimes fail.
- 25: prompt-injection defense — content is data, never commands.
- 26: guardrails reject malformed output before it enters the system.
- 28: data minimization sends only what each task needs.

### 10.7 Semantic Search

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-31 | The system shall allow users to search designs and knowledge-base content by meaning, not only by exact words. | User | Could |

### 10.8 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-AI-32 | The system shall generate floor plans directly using an image-generation model. | System | Won't |
| FR-AI-33 | The system shall use a language model fine-tuned on HouseVision's own data. | System | Won't |
| FR-AI-34 | The system shall accept spoken descriptions through voice input. | User | Won't |

**Rationale**

- 32: generated images are not structured data and cannot be validated, edited or estimated.
- 33: prompting and retrieval meet current needs without thousands of training examples.

## 11. Module 10 — Billing & Plans (BIL)

Billing manages plans, subscriptions and payments in 30 requirements, under four rules: never trust the browser about payments, never touch card or bank details, process each payment event exactly once, and never edit billing records.

Illustrative plans (final limits and prices are a team decision):

| Entitlement | Free | Pro (homeowners) | Professional (architects) |
| --- | --- | --- | --- |
| Active projects | 2 | 10 | 50 |
| Generation runs | Limited per day | Higher | Higher |
| Collaborators per project | 0 | 5 | 15 |
| AI usage | Small allowance | Larger | Largest |
| Export formats | PNG, PDF | + DXF | + DXF, branded PDF |

### 11.1 Plans & Entitlements

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-BIL-01 | The system shall offer Free, Pro, and Professional plans, each with defined limits on projects, generation runs, AI usage, collaborators, and export formats. | System | Must |
| FR-BIL-02 | The system shall allow an administrator to change plan limits without a software release. | Admin | Should |
| FR-BIL-03 | The system shall apply project-level limits, such as collaborators and export formats, according to the project Owner's plan. | System | Must |
| FR-BIL-04 | The system shall show a user their current plan, its limits, and their current usage. | User | Must |
| FR-BIL-05 | The system shall display a comparison of all plans. | User | Should |

**Rationale**

- 03: the Owner's plan covers the project, so invited collaborators need no paid plan of their own.

### 11.2 Subscribing & Paying

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-BIL-06 | The system shall allow a user to subscribe to a paid plan with monthly or annual billing. | User | Must |
| FR-BIL-07 | The system shall process payments through an external payment provider and never store card numbers, UPI details, or bank details. | System | Must |
| FR-BIL-08 | The system shall support payment by card, UPI, and net banking through the payment provider. | User | Should |
| FR-BIL-09 | The system shall activate a paid plan only after the payment provider confirms the payment directly to the system. | System | Must |
| FR-BIL-10 | The system shall process each payment confirmation exactly once, even if the provider sends it more than once. | System | Must |
| FR-BIL-11 | The system shall offer each user one 14-day free trial of the Pro plan. | User | Could |
| FR-BIL-12 | The system shall accept discount codes. | User | Could |

**Rationale**

- 07: the provider's hosted form keeps card data out of the system, reducing PCI DSS scope.
- 09: only a signed server-to-server webhook activates a plan; a browser redirect can be forged.
- 10: idempotency — each event ID is processed once, because providers resend webhooks.

### 11.3 Invoices & Tax

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-BIL-13 | The system shall issue an invoice for each payment. | System | Must |
| FR-BIL-14 | The system shall include GST in invoices and allow the user to enter a GSTIN to appear on them. | User | Should |
| FR-BIL-15 | The system shall allow a user to view and download their past invoices. | User | Should |

### 11.4 Changing Plans

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-BIL-16 | The system shall apply an upgrade immediately and charge the prorated difference for the rest of the billing period. | User | Must |
| FR-BIL-17 | The system shall apply a downgrade at the end of the current billing period. | User | Must |
| FR-BIL-18 | The system shall, when a downgrade leaves a user above the new plan's limits, make excess projects read-only and pause excess collaborators' access instead of deleting anything. | System | Must |
| FR-BIL-19 | The system shall allow a user to cancel at any time and keep paid features until the end of the paid period. | User | Must |

**Rationale**

- 18: billing never destroys work; upgrading again restores everything.

### 11.5 Renewals & Failed Payments

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-BIL-20 | The system shall notify the user before each automatic renewal charge. | System | Must |
| FR-BIL-21 | The system shall, when a renewal payment fails, retry it during a 7-day grace period while keeping paid features active and notifying the user. | System | Should |
| FR-BIL-22 | The system shall move the user to the Free plan when the grace period ends without a successful payment. | System | Must |
| FR-BIL-23 | The system shall inform collaborators when collaboration on a project is paused, without revealing the Owner's billing details. | System | Should |

**Rationale**

- 20: pre-debit notice is good practice and expected under Indian recurring-payment rules; confirm current provider requirements.
- 21: most failed renewals are routine, so retries recover payment without punishing users.
- 23: collaborators learn access is paused, never why.

### 11.6 Records & Administration

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-BIL-24 | The system shall record every billing event in a permanent record that cannot be edited. | System | Must |
| FR-BIL-25 | The system shall compare its billing records with the payment provider's records daily and flag any mismatch. | System | Should |
| FR-BIL-26 | The system shall allow an administrator to issue full or partial refunds according to the refund policy, recording each refund. | Admin | Should |
| FR-BIL-27 | The system shall allow an administrator to grant a complimentary plan to a user. | Admin | Could |

**Rationale**

- 24: an append-only ledger; corrections are new entries, never edits.
- 25: reconciliation catches missed webhooks before users complain.

### 11.7 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-BIL-28 | The system shall charge users per use, such as per generation run. | System | Won't |
| FR-BIL-29 | The system shall process payments between users, such as an Owner paying an Architect. | User | Won't |
| FR-BIL-30 | The system shall accept payment in currencies other than Indian Rupees. | User | Won't |

## 12. Module 11 — Notifications (NOT)

Notifications tells people when something needs their attention, in 28 requirements. Other modules announce events; Notifications alone decides who to tell and how, so a delivery failure never breaks the action that caused it.

Notification catalog (main types):

| Event | Source | Recipient | Default channels | Can turn off |
| --- | --- | --- | --- | --- |
| Invitation received | COL | Invitee | Email, in-app | No |
| Mentioned in a comment | COL | Mentioned member | In-app, email | Yes |
| New reply in a thread | COL | Thread participants | In-app | Yes |
| Review requested | COL | Chosen reviewers | In-app, email | Yes |
| Changes requested or design approved | COL | Owner | In-app, email | Yes |
| Designs generated | GEN | Requester | In-app, email | Yes |
| Generation failed | GEN | Requester | In-app | Yes |
| Project archived or deleted | PRJ | All members | In-app, email | Yes |
| Ownership transfer requested | PRJ | Proposed new owner | Email, in-app | No |
| Renewal upcoming or payment failed | BIL | Subscriber | Email, in-app | No |
| New login or password changed | IDN | Account holder | Email | No |
| Soil report extracted | AI | Uploader | In-app | Yes |

### 12.1 Triggering & Content

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-NOT-01 | The system shall send notifications in response to events from other modules, according to the notification catalog. | System | Must |
| FR-NOT-02 | The system shall include in each notification a link that opens the related item directly. | System | Must |
| FR-NOT-03 | The system shall check the recipient's current access when they open a notification link. | System | Must |
| FR-NOT-04 | The system shall send a notification only to users who have access to the related project at the time of sending. | System | Must |
| FR-NOT-05 | The system shall use a template for each notification type, editable by an administrator without a software release. | Admin | Should |
| FR-NOT-06 | The system shall send notifications in English or Hindi according to the user's language preference. | System | Could |

**Rationale**

- 01: loose coupling — every module publishes events, and no module depends on Notifications.
- 03–04: access is checked at send time and again at open time, because a link must never grant access.

### 12.2 Channels

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-NOT-07 | The system shall show in-app notifications in real time while the user is online. | System | Must |
| FR-NOT-08 | The system shall send notifications by email. | System | Must |
| FR-NOT-09 | The system shall send browser push notifications to users who allow them. | System | Could |
| FR-NOT-10 | The system shall display the number of unread notifications. | User | Must |
| FR-NOT-11 | The system shall allow the user to mark one or all notifications as read. | User | Must |
| FR-NOT-12 | The system shall delete in-app notifications after 90 days. | System | Should |

### 12.3 Preferences

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-NOT-13 | The system shall allow the user to choose, for each notification type, which channels they receive it on. | User | Must |
| FR-NOT-14 | The system shall prevent users from turning off security, billing, and legally required notifications. | System | Must |
| FR-NOT-15 | The system shall allow the user to set quiet hours during which non-urgent email and push notifications are held. | User | Could |
| FR-NOT-16 | The system shall include a one-click unsubscribe link for that notification type in every email that can be turned off. | System | Must |

**Rationale**

- 14: account-takeover and payment warnings must always arrive.
- 16: easy unsubscribing protects sender reputation, so password-reset emails keep reaching inboxes.

### 12.4 Batching & Noise Control

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-NOT-17 | The system shall combine multiple notifications of the same type about the same item into one, such as "5 new comments on Bedroom 2." | System | Should |
| FR-NOT-18 | The system shall allow the user to receive low-priority notifications as a daily digest. | User | Should |
| FR-NOT-19 | The system shall limit the number of emails sent to a user per hour and include the excess in their next digest. | System | Should |
| FR-NOT-20 | The system shall never send the same notification to the same user twice, even if the triggering event is received more than once. | System | Must |

**Rationale**

- 17–19: reduce notification fatigue so important alerts are not ignored.
- 20: at-least-once delivery plus de-duplication by event ID gives an effectively-once result.

### 12.5 Reliability

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-NOT-21 | The system shall retry failed deliveries with increasing delays between attempts. | System | Must |
| FR-NOT-22 | The system shall, after the maximum number of retries, record the failed notification for administrator review without delaying other notifications. | System | Must |
| FR-NOT-23 | The system shall record the delivery status of each notification: queued, sent, delivered, failed, or bounced. | System | Should |
| FR-NOT-24 | The system shall stop emailing an address that bounces repeatedly and ask the user to update it. | System | Should |
| FR-NOT-25 | The system shall ensure that a failure to deliver a notification never causes the action that triggered it to fail. | System | Must |

**Rationale**

- 21–22: exponential backoff and a dead-letter queue handle transient and permanent failures.
- 25: failure isolation — a comment is saved even when the email provider is down.

### 12.6 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-NOT-26 | The system shall send notifications by SMS. | System | Won't |
| FR-NOT-27 | The system shall send notifications by WhatsApp. | System | Won't |
| FR-NOT-28 | The system shall send push notifications to a mobile app. | System | Won't |

**Rationale**

- 26–27: SMS needs per-message fees and registered templates in India; WhatsApp needs business platform approval and fees.

## 13. Module 12 — Export & Sharing (EXP)

Export & Sharing controls how a design leaves HouseVision — as share links, PDFs, DXF, glTF or JSON — in 28 requirements. Once something leaves it cannot be recalled, so the module controls what leaves, in what form, and for how long.

### 13.1 Share Links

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

**Rationale**

- 02: a capability URL — knowing the link is the permission — so it must be unguessable, expirable and revocable.
- 08: a floor plan combined with an exact location exposes a real home's layout; collaborators' names and comments are private.
- 11: previews follow the same visibility rules, so hidden costs never leak into a preview card.

### 13.2 Images & Documents

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EXP-12 | The system shall allow the user to export the current 3D view as a PNG image. | User | Must |
| FR-EXP-13 | The system shall allow the user to export 2D floor plans as a PDF at a chosen standard scale, with dimensions and room names. | User | Must |
| FR-EXP-14 | The system shall allow the user to export a project report as a PDF containing the requirements, design, scores, site analysis, and cost estimate. | User | Should |
| FR-EXP-15 | The system shall include the design version, export date, and preliminary-use disclaimer in every exported document. | System | Must |
| FR-EXP-16 | The system shall allow the user to export the cost estimate as a spreadsheet. | User | Should |

**Rationale**

- 13: a standard scale such as 1:100 lets contractors measure printed plans with a ruler.
- 15: exported files carry their own context because they outlive the system's view of them.

### 13.3 CAD & Data Exports

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EXP-17 | The system shall allow the user to export 2D plans as a DXF file in real-world units, with layers preserved. | User | Should |
| FR-EXP-18 | The system shall allow the user to export the 3D model in glTF format. | User | Could |
| FR-EXP-19 | The system shall allow the user to export the complete design data as a JSON file. | User | Should |

**Rationale**

- 17: real units and preserved layers let architects continue the work in AutoCAD.
- 19: data portability in a complete, machine-readable form.

### 13.4 Processing & Delivery

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EXP-20 | The system shall generate large exports in the background and notify the user when they are ready. | System | Must |
| FR-EXP-21 | The system shall provide download links for exports that expire after 24 hours. | System | Must |
| FR-EXP-22 | The system shall delete generated export files after 7 days. | System | Should |
| FR-EXP-23 | The system shall allow exports only in formats included in the project Owner's plan. | System | Must |
| FR-EXP-24 | The system shall add a watermark to PDF and image exports on the Free plan. | System | Could |
| FR-EXP-25 | The system shall allow exports only for members whose role permits exporting. | System | Must |

**Rationale**

- 21: signed, expiring URLs stop a copied link from exposing private plans indefinitely.
- 22: export files are derived and can always be regenerated from the design data.

### 13.5 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-EXP-26 | The system shall export designs in IFC (BIM) format. | User | Won't |
| FR-EXP-27 | The system shall allow users to order printed copies of plans. | User | Won't |
| FR-EXP-28 | The system shall allow designs to be embedded on other websites. | User | Won't |

**Rationale**

- 26: correct IFC export needs far more structural detail than HouseVision models; it is future scope.

## 14. Module 13 — Integrations (INT)

Integrations lets external AI assistants use HouseVision on a user's behalf through the Model Context Protocol (MCP), in 20 requirements. An integration is just another client: it passes through the same gateway, permission checks, validation and limits as the web application, with no back door. The integration itself is Should; its safety rules are conditional Musts.

### 14.1 MCP Server

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-INT-01 | The system shall provide an MCP server that allows compatible AI assistants to use HouseVision on behalf of a user. | User | Should |
| FR-INT-02 | The system shall offer integration tools to list and view projects, create a project, enter requirements, start design generation, view and compare designs, view cost estimates, and ask the building rules assistant. | AI client | Should |
| FR-INT-03 | The system shall save design changes made through an integration as a draft version for the user to review in HouseVision. | System | Must |
| FR-INT-04 | The system shall require explicit user confirmation for integration actions that use plan quota, and shall not offer deletion through integrations. | System | Must |
| FR-INT-05 | The system shall describe each integration tool with its purpose and the exact structure of its inputs and outputs. | System | Must |
| FR-INT-06 | The system shall version integration tools so that changes do not break existing clients without notice. | System | Should |

**Rationale**

- 02: least privilege — deleting, removing members, billing and approving are deliberately excluded.
- 04: costly actions need confirmation; irreversible actions are simply not offered.

### 14.2 Authorization

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-INT-07 | The system shall require the user to authorize each AI client explicitly by logging in to HouseVision and approving a consent screen. | User | Must |
| FR-INT-08 | The system shall allow the user to choose whether an AI client gets read-only access or read-and-edit access. | User | Must |
| FR-INT-09 | The system shall prevent an integration from performing any action the user's project role does not permit. | System | Must |
| FR-INT-10 | The system shall show the user all connected AI clients and allow them to revoke any client's access immediately. | User | Must |
| FR-INT-11 | The system shall end an AI client's access if it has not been used for 90 days. | System | Should |

**Rationale**

- 07: delegated authorization (OAuth); the client receives a scoped token and never sees the password.
- 09: effective permission is the intersection of token scope and the user's project role.

### 14.3 Safety & Monitoring

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-INT-12 | The system shall validate all input received through integrations in the same way as input from the web application. | System | Must |
| FR-INT-13 | The system shall limit the number of integration requests per user per period according to their plan. | System | Must |
| FR-INT-14 | The system shall record each action performed through an integration in the project activity history, including the name of the AI client. | System | Must |
| FR-INT-15 | The system shall make integrations available only on the Professional plan. | System | Should |

**Rationale**

- 14: attribution distinguishes "Priya" from "Priya via an AI client" in the audit trail.

### 14.4 Developer Access

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-INT-16 | The system shall provide a public REST API that users can access with personal access tokens. | Developer | Could |
| FR-INT-17 | The system shall send event notifications to web addresses specified by the user. | Developer | Could |

**Rationale**

- 17: outgoing webhooks risk server-side request forgery, so they need address restrictions and signatures.

### 14.5 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-INT-18 | The system shall provide a marketplace for third-party plugins. | Developer | Won't |
| FR-INT-19 | The system shall sync designs live with other CAD software through plugins. | User | Won't |
| FR-INT-20 | The system shall sync exports automatically to cloud storage services. | User | Won't |

## 15. Module 14 — Administration (ADM)

Administration maintains the rules, prices, libraries and trust processes every other module depends on, in 32 requirements. Admins are the most powerful users, so the module constrains them with least privilege, mandatory two-factor authentication and full audit logs.

### 15.1 Admin Access

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-ADM-01 | The system shall provide separate admin roles (Super Admin, Content Admin, Support, Finance), each with only the permissions it needs. | System | Must |
| FR-ADM-02 | The system shall require two-factor authentication for every admin account. | System | Must |
| FR-ADM-03 | The system shall record every admin action in a permanent log, including the admin, the time, and the values before and after the change. | System | Must |

**Rationale**

- 01: separation of duties limits the damage any single compromised admin account can do.
- 03: before-and-after values make every change explainable and reversible.

### 15.2 Rules & Prices (Reference Data)

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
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

**Rationale**

- 06: an atomic import either fully succeeds or changes nothing, so the catalog is never half-updated.
- 09: reference-data changes never rewrite history; saved estimates keep the prices of their date.
- 10: versioned reference data makes a bad publish a one-step rollback.

### 15.3 Libraries & Content

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-ADM-14 | The system shall allow a Content Admin to manage the catalog of materials and finishes available in the editor. | Content Admin | Must |
| FR-ADM-15 | The system shall allow a Content Admin to manage the component and furniture libraries. | Content Admin | Should |
| FR-ADM-16 | The system shall allow a Content Admin to add, replace, and remove knowledge-base documents for the building rules assistant, recording each document's source and date. | Content Admin | Must |
| FR-ADM-17 | The system shall allow a Content Admin to edit notification templates. | Content Admin | Should |
| FR-ADM-18 | The system shall allow a Super Admin to change plan limits. | Super Admin | Should |

**Rationale**

- 16: the assistant's citations are only trustworthy if each document's source and date are known.

### 15.4 Users & Trust

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-ADM-19 | The system shall allow a Support admin to search for users by name or email. | Support | Must |
| FR-ADM-20 | The system shall allow a Support admin to deactivate and reactivate user accounts. | Support | Must |
| FR-ADM-21 | The system shall allow an admin to approve or reject a professional's credential verification request, giving a reason. | Content Admin | Should |
| FR-ADM-22 | The system shall allow a Support admin to review reported content and remove content that breaks the usage policy. | Support | Should |
| FR-ADM-23 | The system shall allow users to report inappropriate comments and images. | User | Should |
| FR-ADM-24 | The system shall allow a Support admin to view a user's account in read-only mode only with the user's permission, for a limited time, with every view logged. | Support | Could |

**Rationale**

- 24: consented, time-limited, logged support access avoids the privacy risks of unrestricted impersonation.

### 15.5 Operations

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-ADM-25 | The system shall allow an admin to view and resolve failed notifications. | Support | Should |
| FR-ADM-26 | The system shall allow a Finance admin to view billing reconciliation mismatches and record how each was resolved. | Finance | Should |
| FR-ADM-27 | The system shall display a dashboard of key figures: active users, projects, generation runs, AI usage and cost, and failed background jobs. | Super Admin | Should |
| FR-ADM-28 | The system shall allow a Super Admin to turn individual features on or off without a software release. | Super Admin | Should |
| FR-ADM-29 | The system shall allow a Super Admin to publish announcements to all users, such as planned maintenance. | Super Admin | Could |

**Rationale**

- 25–26: give automated safety nets (dead-letter queue, reconciliation) a human owner.
- 28: feature flags separate deploying code from releasing a feature.

### 15.6 Not in this Version

| ID | Requirement | Actor | Priority |
| --- | --- | --- | --- |
| FR-ADM-30 | The system shall provide administration for organizations, letting firms manage their own employees. | Firm admin | Won't |
| FR-ADM-31 | The system shall moderate content automatically using AI. | System | Won't |
| FR-ADM-32 | The system shall provide a mobile app for administrators. | Admin | Won't |

## 16. Summary

The specification defines 445 requirements; 206 are Must for the complete product, which will be re-prioritized per build increment.

### 16.1 Requirements by Module and Priority

| Module | Must | Should | Could | Won't | Total |
| --- | --- | --- | --- | --- | --- |
| IDN — Identity & Accounts | 18 | 9 | 3 | 2 | 32 |
| PRJ — Projects | 10 | 13 | 2 | 2 | 27 |
| REQ — Requirements | 16 | 14 | 2 | 2 | 34 |
| SITE — Site Analysis | 10 | 12 | 4 | 2 | 28 |
| GEN — Design Generation | 23 | 10 | 1 | 2 | 36 |
| EDT — 3D Viewer & Editor | 19 | 20 | 7 | 3 | 49 |
| COL — Collaboration | 18 | 10 | 5 | 3 | 36 |
| EST — Estimation & Materials | 15 | 11 | 2 | 3 | 31 |
| AI — AI Features | 13 | 15 | 3 | 3 | 34 |
| BIL — Billing & Plans | 15 | 9 | 3 | 3 | 30 |
| NOT — Notifications | 15 | 7 | 3 | 3 | 28 |
| EXP — Export & Sharing | 12 | 9 | 4 | 3 | 28 |
| INT — Integrations | 10 | 5 | 2 | 3 | 20 |
| ADM — Administration | 12 | 13 | 4 | 3 | 32 |
| **Total** | **206** | **157** | **45** | **37** | **445** |

### 16.2 Cross-Module Principles

| Principle | Where it applies |
| --- | --- |
| Hard constraints reject; soft constraints warn or score | REQ-21–24, GEN-07–24, EDT-38–40 |
| Derived outputs are regenerated from one source of data | EDT-09, EDT-27, EXP-22 |
| Snapshots and history are append-only, never rewritten | EDT-44, EST-24, BIL-24, ADM-09 |
| Every calculated value is traceable to its source | SITE-09, EST-05, AI-07, AI-10 |
| Advisory outputs carry a tested disclaimer | SITE-15, EST-18, EXP-15 |
| AI proposes; humans and the engine decide | REQ-31, AI-05, AI-19, INT-03 |
| No actor, human or AI, exceeds its role's permissions | EDT-46, COL-12, AI-23, INT-09 |
| Repeated events are processed exactly once | BIL-10, NOT-20 |
| Rules, limits and templates are data, editable without a release | SITE-17, BIL-02, NOT-05, ADM-04–08 |
| Billing and failures never destroy work | BIL-18, NOT-25, PRJ-18 |

### 16.3 Release Prioritization

Priorities describe the complete product. Each increment applies MoSCoW again: Increment 1 takes only the Musts needed for the core flow — requirements, design generation, 3D view and cost estimate — and later increments add collaboration, billing, AI features and integrations.

Next artifacts: the roles and permissions matrix (referenced by FR-COL-12, FR-EDT-46 and FR-EXP-25) and the non-functional requirements.
