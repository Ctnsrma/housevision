<!-- Exported from Claude Docs "HouseVision — Roles & Permissions Matrix" (https://claude.ai/artifact/ErqyUMSS4xtV9TS5hE4FZG) on 2026-12-20 by tools/docs-xml-to-md.mjs. Edit the source doc and re-export; do not hand-edit. -->

# HouseVision — Roles & Permissions Matrix

2026-10-12 · Chetan

## 1. Overview

This matrix defines who may do what in HouseVision, as required by FR-COL-12, FR-EDT-46 and FR-EXP-25. Anything not explicitly allowed is denied.

### 1.1 Role Types

| Kind | Roles | Scope |
| --- | --- | --- |
| Platform roles | Visitor, User, Support, Content Admin, Finance, Super Admin | The whole system |
| Project roles | Owner, Architect, Designer, Technician, Viewer | One project only |
| Link access | Guest | One share link only |

Account type describes who a person is; project role decides what they can do in one project. The same person may be an Architect on one project and the Owner of another.

### 1.2 Principles

- **Default deny:** an action missing from the matrix is refused.
- **Least privilege:** each role receives only what its job needs.
- **Owner decides, professionals recommend:** selecting a design, submitting for review, sharing and deleting belong to the Owner alone.
- **Admins manage the platform, not users' data:** no admin browses projects without the user's consent.

### 1.3 Effective Permission

An action is allowed only when all four conditions hold:

```text
Allowed = Role permits AND Plan includes AND Project state allows AND Token scope allows
```

| Condition | Source |
| --- | --- |
| Role permits | Matrices 1, 2 and 4 |
| Plan includes | Owner's plan entitlements (FR-BIL-03) |
| Project state allows | Matrix 3 |
| Token scope allows | Integrations only (FR-INT-09) |

### 1.4 Legend

| Symbol | Meaning |
| --- | --- |
| ✅ | Allowed |
| ❌ | Denied |
| 🔶 [n] | Allowed with condition n (see section 4.4) |

## 2. Matrix 1a — Project, Members, Requirements & Site

Only the Owner manages the project and its members; the Architect shares requirements work, and the Technician shares site data.

### 2.1 Project & Members

| Action | Owner | Architect | Designer | Technician | Viewer | Guest |
| --- | --- | --- | --- | --- | --- | --- |
| View project | ✅ | ✅ | ✅ | ✅ | ✅ | 🔶 [1] |
| Edit project details | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Archive / restore project | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Delete project | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Transfer ownership | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| View activity history | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| View member list | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Invite members / cancel invitations | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Change member roles | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Remove members | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Leave project | ❌ [2] | ✅ | ✅ | ✅ | ✅ | ❌ |

### 2.2 Requirements & Site

| Action | Owner | Architect | Designer | Technician | Viewer | Guest |
| --- | --- | --- | --- | --- | --- | --- |
| View requirements | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Edit requirements | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Mark requirements complete | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Override regional setbacks | ❌ | 🔶 [3] | ❌ | ❌ | ❌ | ❌ |
| View site analysis | ✅ | ✅ | ✅ | ✅ | ✅ | 🔶 [1] |
| Edit orientation and soil data | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ |
| Upload soil report | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ |

## 3. Matrix 1b — Generation, Editing & Collaboration

Professionals edit within their own layers; selecting, submitting and reopening a design remain Owner decisions.

### 3.1 Generation & Editing

| Action | Owner | Architect | Designer | Technician | Viewer | Guest |
| --- | --- | --- | --- | --- | --- | --- |
| Start generation / regenerate | ✅ | ✅ [4] | ❌ | ❌ | ❌ | ❌ |
| Lock rooms and regenerate | ✅ | ✅ [4] | ❌ | ❌ | ❌ | ❌ |
| Select the project design | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| View 3D, 2D and section views | ✅ | ✅ | ✅ | ✅ | ✅ | 🔶 [1] |
| Edit the design | ✅ | 🔶 [5] | 🔶 [5] | 🔶 [5] | ❌ | ❌ |
| Lock an item temporarily | ✅ | 🔶 [5] | 🔶 [5] | 🔶 [5] | ❌ | ❌ |
| Save a named version | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Restore an earlier version | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Submit a version for review | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Reopen an approved project | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |

### 3.2 Collaboration

| Action | Owner | Architect | Designer | Technician | Viewer | Guest |
| --- | --- | --- | --- | --- | --- | --- |
| Add and reply to comments | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Resolve / reopen a thread | ✅ | 🔶 [6] | 🔶 [6] | 🔶 [6] | 🔶 [6] | ❌ |
| Approve or request changes | ✅ [7] | 🔶 [7] | 🔶 [7] | 🔶 [7] | 🔶 [7] | ❌ |
| Create and assign tasks | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |

## 4. Matrix 1c — Estimation, AI & Export

Every member can view costs and use the assistants; sharing and full data export are Owner-only.

### 4.1 Estimation

| Action | Owner | Architect | Designer | Technician | Viewer | Guest |
| --- | --- | --- | --- | --- | --- | --- |
| View cost estimate | ✅ | ✅ | ✅ | ✅ | ✅ | 🔶 [1] |
| Create a new estimate | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Enter own prices | ✅ | ❌ | ❌ | ✅ | ❌ | ❌ |
| Apply a material suggestion | ✅ | 🔶 [5] | 🔶 [5] | ❌ | ❌ | ❌ |

### 4.2 AI Features

| Action | Owner | Architect | Designer | Technician | Viewer | Guest |
| --- | --- | --- | --- | --- | --- | --- |
| Use the building rules assistant | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Ask about project history | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Use the design assistant | ✅ | 🔶 [8] | 🔶 [8] | 🔶 [8] | ❌ | ❌ |

### 4.3 Export & Sharing

| Action | Owner | Architect | Designer | Technician | Viewer | Guest |
| --- | --- | --- | --- | --- | --- | --- |
| Create / revoke share links | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Export PNG screenshot | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Export PDF plans and report | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Export DXF and glTF | ✅ | ✅ | ✅ | ✅ | ❌ | ❌ |
| Export full design data (JSON) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |

### 4.4 Condition Notes

| Note | Condition | Source |
| --- | --- | --- |
| [1] | Guests see only what the Owner chose to show on that link, never member names, comments or the exact location | FR-EXP-07, FR-EXP-08 |
| [2] | The Owner must transfer ownership before leaving | FR-PRJ-22 |
| [3] | Architect only, with a written justification recorded in project history | FR-REQ-32 |
| [4] | Allowed, but counts against the Owner's plan quota | FR-BIL-03 |
| [5] | Only on that role's layers (Matrix 2) | FR-COL-13 |
| [6] | Only the thread's author, or the Owner | FR-COL-24 |
| [7] | Only members the Owner chose as reviewers for that version; the Owner's approval is always required too | FR-COL-30 |
| [8] | Can only propose changes the user could make themselves | FR-AI-23 |
| [9] | Requires a verified email; registering through an invitation link verifies it | FR-IDN-02 |
| [10] | Only with the user's permission, read-only, time-limited and logged | FR-ADM-24 |

## 5. Matrix 2 — Layer Editing Permissions

Each professional edits only their own discipline's layers (FR-COL-13); the Owner edits all layers.

| Layer / domain | Owner | Architect | Designer | Technician | Viewer |
| --- | --- | --- | --- | --- | --- |
| Structure (walls, rooms, stairs, slabs) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Doors & Windows | ✅ | ✅ | ❌ | ❌ | ❌ |
| Materials & finishes (tiles, paint, flooring) | ✅ | ✅ | ✅ | ❌ | ❌ |
| Furniture | ✅ | ❌ | ✅ | ❌ | ❌ |
| Electrical | ✅ | ❌ | ❌ | ✅ | ❌ |
| Plumbing | ✅ | ❌ | ❌ | ✅ | ❌ |
| Annotations | ✅ | ✅ | ✅ | ✅ | ❌ |

- **Owner on every layer:** most Free-plan users work alone, so they must be able to edit everything. Professionals protect work in progress with temporary locks (FR-COL-20).
- **Materials & finishes** is a permission domain over surface materials, not a visual layer. The Architect also holds it because some materials affect structure, such as AAC blocks versus brick walls.

## 6. Matrix 3 — Project State Overrides

A project's state can block an action that the role matrix allows; it never grants extra permission.

| Project state | Effect on everyone | Source |
| --- | --- | --- |
| Draft to Design Selected | Normal permissions apply | FR-PRJ-11 |
| In Review | Edits allowed, but each creates a new version and resets approvals | FR-COL-31 |
| Approved | No edits by anyone until the Owner reopens the project | FR-PRJ-13 |
| Archived | Read-only for all; only the Owner can restore | FR-PRJ-16 |
| In trash | Visible only to the Owner, who can restore within 30 days | FR-PRJ-18 |
| Above plan limit after downgrade | Read-only; collaborators paused | FR-BIL-18 |

## 7. Matrix 4 — Platform & Admin Permissions

Admin roles are separated by duty, and no admin — including the Super Admin — can browse users' projects without consent.

| Action | Visitor | User | Support | Content Admin | Finance | Super Admin |
| --- | --- | --- | --- | --- | --- | --- |
| Register | ✅ | — | — | — | — | — |
| Create projects | ❌ | 🔶 [9] | ❌ | ❌ | ❌ | ❌ |
| Manage own profile and sessions | ❌ | ✅ | ✅ | ✅ | ✅ | ✅ |
| View any user's project data | ❌ | ❌ | 🔶 [10] | ❌ | ❌ | ❌ |
| Search users | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ |
| Deactivate / reactivate accounts | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ |
| Review reported content | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ |
| Resolve failed notifications | ❌ | ❌ | ✅ | ❌ | ❌ | ✅ |
| Manage regional rules, prices and factors | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ |
| Manage Vastu rules, libraries and catalog | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ |
| Manage knowledge-base documents | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ |
| Manage notification templates | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ |
| Verify professionals | ❌ | ❌ | ❌ | ✅ | ❌ | ✅ |
| Issue refunds and complimentary plans | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| Review billing reconciliation | ❌ | ❌ | ❌ | ❌ | ✅ | ✅ |
| Change plan limits | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Toggle features and publish announcements | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Manage admin accounts and roles | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |

The Super Admin holds every admin function, making it the riskiest account. Limit it to one or two people, with mandatory two-factor authentication and full logging (FR-ADM-02, FR-ADM-03).

## 8. Integrations, AI & Enforcement

AI assistants and integrations have no permissions of their own; they act strictly within the requesting user's rights.

```text
AI or integration permission = user's permission ∩ token scope ∩ tools offered
```

A Viewer's AI client can never edit, and no integration can delete anything because no deletion tool is offered (FR-AI-23, FR-INT-04, FR-INT-09).

### 8.1 Enforcement Approach

| Rule | Reason |
| --- | --- |
| Every request is checked by the service that owns the data, not only the UI | Hidden buttons are user experience; anyone can call the API directly |
| Every project request verifies membership and role | Prevents Insecure Direct Object Reference (IDOR), a form of Broken Access Control, ranked first in the OWASP Top 10 |
| The matrix is stored as data and read by one permission check | Avoids scattered conditional logic that drifts out of sync |
| Every matrix cell becomes an automated test | Matrix 1 alone yields about 270 authorization tests that catch accidental permission changes |

### 8.2 Access-Control Model

HouseVision uses project-scoped role-based access control (RBAC) combined with attribute conditions such as reviewer selection, thread authorship and project state. This hybrid of RBAC and attribute-based access control (ABAC) keeps the matrix readable while expressing real-world rules.

### 8.3 Example Test

A Designer tries to move a structural wall and is refused (Structure layer). The same Designer changes a floor tile and succeeds. Calling the API directly to move the wall, bypassing the UI, is still refused by the backend.
