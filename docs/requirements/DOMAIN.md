<!-- Exported from Claude Docs "HouseVision — Domain Model & Bounded Contexts" (https://claude.ai/artifact/Q8dVvZbEarBSCUeRCdmnrb) on 2026-12-20 by tools/docs-xml-to-md.mjs. Edit the source doc and re-export; do not hand-edit. -->

# HouseVision — Domain Model & Bounded Contexts

2026-10-14 · Chetan

## 1. Overview

HouseVision's domain is divided into 11 bounded contexts, each with its own model and language; these boundaries become the service boundaries in the high-level design. This is the analysis-phase model and feeds the SRS.

### 1.1 Concepts

- **Ubiquitous language:** the team and the code use the same words with the same meaning.
- **Bounded context:** the boundary inside which each term has exactly one meaning.
- **Modules, contexts and services differ:** modules group requirements, contexts group models, services are deployment units. They often align but need not.
- **Entity, value object, aggregate:** an entity has identity; a value object is only a value; an aggregate is a cluster saved and validated together through one root.
- **References by ID:** aggregates refer to one another by ID only — no object references, foreign keys or joins across services.

### 1.2 One Thing, Several Models

| Real thing | Context | Model |
| --- | --- | --- |
| A person | Identity & Access | **User**: email, password hash, sessions |
| A person | Project | **Member**: role in one project |
| A person | Billing | **Subscriber**: plan and payment status |
| A person | Notification | **Recipient**: address and channel preferences |
| A design | Design | **Layout**: floors, rooms, walls, openings, layers |
| A design | Estimation | **Takeoff input**: wall areas, slab volumes, materials |
| A design | Export & Sharing | **Renderable**: content to draw as PDF, DXF or PNG |

### 1.3 Subdomain Types

| Type | Meaning | Effort |
| --- | --- | --- |
| Core | What makes HouseVision unique | Built carefully in-house |
| Supporting | Necessary and specific, but not the differentiator | Built in-house, kept simple |
| Generic | Needed by every product | Use proven solutions where possible |

## 2. Bounded Contexts

Design is the only core context; seven are supporting and four generic. Three boundary decisions shape the split.

| # | Context | Type | Built from modules | Responsibility |
| --- | --- | --- | --- | --- |
| 1 | Design | Core | GEN, EDT, design scoring from SITE | Generating, editing, validating, scoring and versioning layouts |
| 2 | Requirements & Site | Supporting | REQ, site facts from SITE | The validated brief: what to build, where, on what soil, under which rules |
| 3 | Estimation | Supporting | EST | Quantities, prices, cost ranges, material suggestions |
| 4 | Project | Supporting | PRJ, membership from COL | Project identity, lifecycle, ownership, members, invitations |
| 5 | Collaboration | Supporting | COL (comments, reviews, tasks) | Discussion and approval of designs |
| 6 | AI Assistance | Supporting | AI | Parsing, extraction, knowledge base, ranking model, agent |
| 7 | Export & Sharing | Supporting | EXP | Share links and export jobs |
| 8 | Identity & Access | Generic | IDN, admin roles | Accounts, credentials, sessions, platform roles |
| 9 | Billing | Generic | BIL | Plans, entitlements, subscriptions, payments, ledger |
| 10 | Notification | Generic | NOT | Templates, preferences, delivery |
| 11 | Platform Configuration | Generic | Part of ADM | Feature flags, announcements |

### 2.1 Key Boundary Decisions

| Decision | Reason |
| --- | --- |
| Generation and Editing merge into one Design context | Both operate on the same aggregate with the same constraints, scoring and versioning; one aggregate has one owner |
| Membership moves from Collaboration into Project | Membership is authorization data every context needs and is tied to the one-owner invariant (FR-PRJ-22) |
| Administration is not a bounded context | It has no model of its own; each piece of reference data belongs to the context that uses it, and the admin area calls those contexts |
| Integrations (MCP) is not a bounded context | It is an adapter — another entrance to the same functions with no business rules |
| Realtime is not a bounded context | It is a technical component serving the Design and Collaboration contexts |

## 3. Design Context (Core)

Design owns the layout from generation through editing, validation, scoring and versioning. A generation job produces candidate Designs; each Design keeps every version of its layout.

*[Figure: Design aggregate · root, versions, layout, floors, elements — see the source doc or docs/diagrams/]*

Everything below Design is saved and validated together, so the layout is stored as one document per version.

| Aspect | Details |
| --- | --- |
| Aggregates | **Design** (root) → DesignVersion → Layout → Floor → Room, Opening, Staircase, FurnitureItem, plus Annotations; **GenerationJob** (settings, seed, status, results) |
| Reference data owned | Vastu rules, component library, furniture library |
| Key value objects | Rect, Point, Length (value and unit), ScoreBreakdown, ObjectiveWeights, Seed, LayerName |
| Language | Layout, candidate, hard constraint, score, strategy, seed, version, layer, command |
| Cross-references | Design holds `projectId` and `requirementVersionId` as IDs only |
| Publishes | `GenerationRequested`, `DesignsGenerated`, `GenerationFailed`, `DesignSelected`, `DesignVersionCreated` |
| Consumes | `RequirementsCompleted`, `RequirementsChanged`, `EntitlementsChanged` |

## 4. Requirements & Site and Estimation

Requirements & Site owns the validated brief and the regional rules behind it; Estimation owns quantities, prices and the material catalog the editor shows.

### 4.1 Requirements & Site Context

| Aspect | Details |
| --- | --- |
| Aggregates | **RequirementSet** (root, versioned as RequirementVersion); **SiteProfile** (orientation, road sides, soil values with provenance, foundation suggestion, risks) |
| Reference data owned | **RegionalRuleSet** (setbacks, FAR, minimum room sizes, seismic zone, soil defaults), versioned |
| Key value objects | PlotDimensions, Money, PriorityRanking, SoilValue (value and source), Direction |
| Publishes | `RequirementsCompleted`, `RequirementsChanged`, `SiteProfileUpdated` |
| Consumes | `ProjectCreated`, `SoilReportExtracted` |

The foundation suggestion lives here because it depends only on the site's own facts. Vastu and sunlight scoring live in Design because they score a layout.

### 4.2 Estimation Context

| Aspect | Details |
| --- | --- |
| Aggregates | **Estimate** (immutable snapshot: line items, range, contingency, price date, design version ID); **PriceCatalog** (regional MaterialRates with effective dates, versioned); **EstimationFactorSet** (mix ratios, wastage, labour rates) |
| Key value objects | Money, Quantity (value and unit), CostRange (low, likely, high), StageBreakdown |
| Publishes | `EstimateCompleted`, `PriceCatalogPublished` |
| Consumes | `DesignVersionCreated`, `SiteProfileUpdated` |

The editor's material catalog is owned here and read by Design, so every material a user picks has a price.

## 5. Project and Collaboration

Project owns who belongs to a project and with what role; Collaboration owns the discussion and approval of its designs.

### 5.1 Project Context

| Aspect | Details |
| --- | --- |
| Aggregates | **Project** (root: details, status, ownerId, region, Members with roles); **Invitation** (token, role, expiry — a separate aggregate with its own lifecycle); **ActivityEntry** (append-only) |
| Invariants | Exactly one Owner; status changes only through allowed transitions |
| Publishes | `ProjectCreated`, `ProjectStatusChanged`, `ProjectArchived`, `ProjectDeleted`, `MemberAdded`, `MemberRoleChanged`, `MemberRemoved`, `OwnershipTransferred` |
| Consumes | `RequirementsCompleted`, `DesignsGenerated`, `DesignSelected`, `ReviewSubmitted`, `ProjectApproved`, `EntitlementsChanged` |

### 5.2 Collaboration Context

| Aspect | Details |
| --- | --- |
| Aggregates | **CommentThread** (comments, anchor as design item ID, resolved state); **Review** (design version ID, chosen reviewers, decisions); **Task** |
| Publishes | `CommentAdded`, `MemberMentioned`, `ReviewSubmitted`, `ChangesRequested`, `ProjectApproved` |
| Consumes | `DesignVersionCreated` (resets approvals, FR-COL-31), `MemberRemoved`, `DesignItemDeleted` (marks comments "item removed") |

## 6. AI Assistance, Export & Sharing, Identity & Access

AI Assistance owns the knowledge base and models, Export & Sharing owns links and export jobs, and Identity & Access owns accounts and credentials.

### 6.1 AI Assistance Context

| Aspect | Details |
| --- | --- |
| Aggregates | **KnowledgeDocument** (source, date, chunks, embeddings); **AssistantSession**; **AgentRun** (steps, limits, outcome); **RankingModel** (version, evaluation metrics, active flag); **FeedbackSignal** |
| Publishes | `RequirementsParsed`, `SoilReportExtracted`, `AgentRunCompleted`, `RankingModelActivated` |
| Consumes | `DesignSelected`, `DesignRejected` (ranking signals, unless the user opted out) |

### 6.2 Export & Sharing Context

| Aspect | Details |
| --- | --- |
| Aggregates | **ShareLink** (token, visibility settings, fixed or latest version, expiry, revoked); **ExportJob** (format, design version, status, file reference, link expiry) |
| Publishes | `ExportReady`, `ShareLinkRevoked` |
| Consumes | `ProjectDeleted`, `ProjectArchived`, `MemberRemoved` |

### 6.3 Identity & Access Context

| Aspect | Details |
| --- | --- |
| Aggregates | **User** (credentials, profile, account type, platform roles, verification state); **Session**; **SecurityEvent** (append-only); **IntegrationGrant** (AI client, scopes, last used) |
| Publishes | `UserRegistered`, `EmailVerified`, `PasswordChanged`, `UserDeactivated`, `UserDeleted`, `ProfessionalVerified` |

## 7. Billing, Notification, Platform Configuration

The three remaining generic contexts handle money, delivery of alerts, and platform-wide switches.

### 7.1 Billing Context

| Aspect | Details |
| --- | --- |
| Aggregates | **Plan** (entitlements as data); **Subscription** (state machine: Free, Trialing, Active, PastDue, Cancelling); **Invoice**; **LedgerEntry** (append-only); **ProcessedWebhook** (idempotency record) |
| Publishes | `SubscriptionActivated`, `PaymentFailed`, `SubscriptionDowngraded`, `EntitlementsChanged` |

### 7.2 Notification Context

| Aspect | Details |
| --- | --- |
| Aggregates | **Notification** (recipient, type, channel, delivery status); **NotificationTemplate**; **RecipientPreference**; **ProcessedEvent** (de-duplication) |
| Consumes | Events from almost every context, mapped through the notification catalog |

### 7.3 Platform Configuration Context

| Aspect | Details |
| --- | --- |
| Aggregates | **FeatureFlag**; **Announcement** |

This context is small and may start as a module inside another service; being a separate context does not require a separate service.

## 8. Context Map

Upstream contexts supply data or decisions; downstream contexts depend on them. Design sits at the centre, receiving the validated brief and supplying versions to Estimation, Collaboration and Export.

*[Figure: Context map · upstream at top, downstream below — see the source doc or docs/diagrams/]*

Notification is omitted from the drawing for clarity: it consumes events from almost every context. Billing also supplies entitlements to Design, Collaboration, Export and AI Assistance.

### 8.1 External Systems

| External system | Context | Protected by |
| --- | --- | --- |
| LLM provider | AI Assistance | Anti-corruption layer |
| Payment provider | Billing | Anti-corruption layer |
| Email provider | Notification | Anti-corruption layer |
| External AI clients (MCP) | All, via the API gateway | Integration adapter |

### 8.2 Relationship Patterns

| Pattern | Meaning | Where in HouseVision |
| --- | --- | --- |
| Customer–Supplier | The downstream context's needs shape what the upstream provides | Requirements & Site supplies Design with a validated brief in the shape Design needs |
| Anti-Corruption Layer | A translator converts another model into the context's own | Estimation translates Design's layout into its takeoff model; AI, Billing and Notification wrap external providers |
| Open Host Service | A stable, documented API anyone may use | Design's command API, used by the editor, the AI assistant and MCP |
| Published Language | A shared, documented exchange format | Event schemas in the event catalog |
| Shared Kernel | A small shared model changed only by agreement | The design engine package (geometry types and validation), shared by the Design service and the browser editor |
| Conformist | The downstream context accepts the upstream model as is | Notification accepts other contexts' event formats |

The shared kernel makes browser-side validation within 200 ms (NFR-PERF-06) possible; it must stay small because every change needs both sides' agreement.

## 9. Consequences and Evolution

Two modelling choices carry directly into the high-level design, and the original domain model survived largely intact.

### 9.1 Consequences for HLD

| Consequence | Detail | Resolved in |
| --- | --- | --- |
| Replicated membership data | Contexts keep a local copy of project membership, updated from `MemberAdded`, `MemberRoleChanged` and `MemberRemoved`, so they need not call Project on every request. Copies update eventually, while FR-COL-08 requires immediate revocation. | HLD: authorization and caching design |
| Versioned reference data | Regional rules, price catalogs and Vastu rules are versioned, and every estimate or design records the version it used, so admin changes never rewrite history (FR-ADM-09). | HLD: data ownership |

### 9.2 Evolution from the Original Model

| Original model | Current model |
| --- | --- |
| User | Split into User (Identity), Member (Project), Subscriber (Billing), Recipient (Notification) |
| Project | Project aggregate including members; invitations as their own aggregate |
| HouseRequirement (one per project) | Versioned RequirementSet plus a separate SiteProfile |
| Design → DesignVersion → Layout | Same structure, adding GenerationJob, layers, annotations and furniture |
| Rooms stored inside the design | Still inside the Design aggregate, stored as one document per version |
| CostEstimate per design version | Immutable Estimate snapshot plus a versioned PriceCatalog |
| ShareLink | Moved to Export & Sharing, with visibility settings |

The aggregate reasoning used for rooms in the first model is the same reasoning behind the Design context's document storage.
