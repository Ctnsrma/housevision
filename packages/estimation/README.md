# @housevision/estimation
Cost estimation as pure functions (FR-EST). It is used by estimation-svc for saved estimates and by the web app for the live cost in the editor. Deterministic, no I/O. Decisions: ADR-022, ADR-026.

| Module | What | Requirements |
|---|---|---|
| `takeoff.ts` | `measure(layout)` gives areas, wall lengths and openings. `takeoff(layout, inputs, factors)` gives quantity lines, each with the arithmetic behind it (`basis`) | FR-EST-01..05 |
| `price.ts` | `estimate(layout, inputs, catalog, options)` returns low/likely/high paise with wastage, GST, labour, contingency, stage and item breakdowns, a budget comparison, staleness and the disclaimer. `catalogProblems(catalog)` checks a catalog before it is published | FR-EST-06..18 |
| `suggest.ts` | `suggestMaterials(catalog, site)` gives three tiers per finish with reasons, and advice from soil, groundwater and seismic zone | FR-EST-19..22 |
| `generation.ts` | `costScorer(model)` prices a candidate layout for the generator and gives a budget score 0..1 (`budgetScore`: 0.5 at the budget, a smooth curve either side). The same `estimate()`, so a design's generation score matches its later estimate | FR-EST-28 |
| `compare.ts` | `compareEstimates(a, b)` splits the change between two estimates into design (quantities), prices (rates) and the contingency setting, by stage and by line; the parts add up exactly | FR-EST-26 |
| `placeholder-catalog.ts` | `PLACEHOLDER_CATALOG` (`IN@1`): **placeholder** prices and takeoff factors, seeded by estimation-svc | — |

```ts
import { estimate, PLACEHOLDER_CATALOG } from '@housevision/estimation';
const e = estimate(layout, { constructionType: 'rcc_frame', foundation: 'isolated', seismicZone: 'III', soilAssumed: true },
  PLACEHOLDER_CATALOG, { asOf: '2026-12-23', contingencyPct: 10, budget: { budgetPaise: 50_00_000_00, includesInteriors: false } });
e.total;     // { low, likely, high } in paise
e.byStage;   // foundation, structure, masonry, plastering, flooring, finishing, doors_windows, electrical_plumbing
e.lines[0];  // { item, quantity, unit, basis, unitPrice, amount, tax, priceSource }
```

How it works:
- **Quantities are metric** and come from the engine's wall list, so a shared wall is counted once. Doors and windows are deducted from wall areas.
- **Concrete and mortar** are split into cement bags, sand and aggregate with the catalog's mix ratios and dry-volume factors. Steel follows concrete volume, with a multiplier for the seismic zone.
- **The foundation** is sized per m² of plinth for the type site analysis suggests (isolated, combined, raft or pile). It is advisory.
- **Finishes** are priced by the material chosen in the layout. Catalog item ids match design-engine material ids, and a catalog must price every one.
- **The range** comes from each item's low/likely/high price and a quantity uncertainty per stage. The uncertainty is wider for the foundation when the soil was not tested.
- **Factors are data in the catalog,** not code, so a new catalog revision can correct them.

- **Speed:** an estimate takes about 0.1 ms, cheap enough for the generator to price every candidate it scores. Number formatting for the `basis` text reuses one `Intl.NumberFormat`; building a new one per call was 20 times slower.
- **Comparing:** a line's likely cost is quantity × unit cost. The design part is the change in quantity at the old unit cost, the price part the change in unit cost at the new quantity. A line on one side only (another finish, a new room type) is all design. Changed construction or foundation inputs count as design and are named in the notes.
