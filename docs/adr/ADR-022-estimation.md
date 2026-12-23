# ADR-022 — Cost estimation (estimation-svc and @housevision/estimation)
Status: accepted (2026-12-23)

## Context
FR-EST asks for a quantity takeoff from the design, regional prices, a cost range, stage and material breakdowns, a budget comparison, material suggestions and saved snapshots. FR-EST-27 asks for the cost to update within seconds while editing, and FR-EST-28 asks for a fast cost for generation. HLD 2 gives estimation-svc its own PostgreSQL database with estimates and the price catalog.

## Decision
- **The arithmetic is a pure package, `packages/estimation`.** estimation-svc, the web app and later the generator use the same functions. As with `evaluate()` in ADR-021, the browser computes the live figure and the service saves the official one. Both use the same inputs, so they agree.
- **Quantities are derived from the layout's geometry** with the engine's wall list. The factors are data inside the catalog (mix ratios, wall thickness, steel density, foundation sizes, labour shares, uncertainty), not code, so correcting them is a new catalog revision and needs no release (FR-EST-01 rationale). Every line keeps the arithmetic behind it (FR-EST-05).
- **The range** comes from two sources: each item's low, likely and high price, and a quantity uncertainty per stage. The foundation's uncertainty is wider when the soil was not tested. Contingency (0–30%, default 10%) and GST are added on top. All amounts are integer paise.
- **An estimate is bound to a saved design version** and a catalog revision, and it is immutable (FR-EST-24). To estimate what is on screen, the web app reuses the newest version when nothing has changed since, and otherwise saves a version first.
- **The inputs are read from their owners** with the caller's token: the layout from design-svc, and the requirements and the advisory foundation suggestion (type, seismic zone, soil) from site-svc. The service keeps no copies, so nothing goes stale. This follows ADR-011 and ADR-014.
- **Catalogs follow the rule-set pattern** (ADR-011): `<region>@<revision>`, immutable, looked up from the most specific region. A revision is refused unless every item the takeoff can need is priced, including every finish a layout can choose. The seeded `IN@1` is a placeholder and is flagged on every estimate.
- **Finish ids are shared with the design-engine material catalog,** so a finish chosen in the editor (ADR-021) is priced directly. Suggestions are rule-based: three tiers per surface, plus site advice from groundwater, expansive soil and seismic zone. Applying one is an ordinary `setFinish` command, so it can be undone (FR-EST-23).
- **Users' own prices** (FR-EST-10) are stored per project and item. They replace the catalog price in the next estimate, and the line is marked as user-entered.
- **Docker Compose** gains a one-off `postgres-databases` service. It creates any missing database on every `up`, because the init script runs only on an empty volume. Port 4006.

## Consequences
- The placeholder figures give plausible totals: about ₹2,300 a sq ft likely for an RCC house. They are not market rates, and every estimate made with them says so.
- Saving an estimate costs four calls to other services (membership, design, requirement, foundation). That is acceptable for a user action. The live figure needs one context request, which is cached for five minutes.
- Estimating an edited layout leaves a saved version labelled "For cost estimate" in the design's history.
- Open items: FR-EST-28 (cost-based budget scoring in the generator, which will pass a catalog snapshot in the job, as HLD 4 allows), FR-EST-26 (comparing two estimates), and the catalog screens in the admin console.
