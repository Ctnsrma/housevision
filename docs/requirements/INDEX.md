# Requirements index
The full requirement documents are Claude Docs, exported to Markdown here (source of truth stays the Claude Doc; each file header names its source). Re-export with `tools/docs-xml-to-md.mjs` (see tools/README.md).

| File to save here | Source doc | Contents |
|---|---|---|
| `FRS.md` | HouseVision — Functional Requirements Specification | 14 modules, 445 FRs with rationale |
| `NFR.md` | HouseVision — Non-Functional Requirements | 92 NFRs (+SAFE-01/02) |
| `SRS.md` | HouseVision — SRS (IEEE Format) | Full SRS with DFD, UML, ER |
| `ROLES.md` | HouseVision — Roles & Permissions Matrix | RBAC/ABAC matrix |
| `DOMAIN.md` | HouseVision — Domain Model & Bounded Contexts | 11 contexts, aggregates |
| `USECASES.md` | HouseVision — Use Cases | 50 use cases |

Totals: 445 FR (206 Must / 157 Should / 45 Could / 37 Won't), 94 NFR, 50 UC, 11 BR.
Word deliverables (Capstone-I report, IEEE paper, invention form) are in `docs/deliverables/`. Diagrams (+ Graphviz sources) are in `docs/diagrams/`.
