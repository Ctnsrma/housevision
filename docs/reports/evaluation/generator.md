| Case | Runs | Designs | Invalid (engine) | Problems (second check) | Runs with < 3 designs | Smallest distance | p50 s | p95 s | Max s |
|---|---|---|---|---|---|---|---|---|---|
| 2BHK, 1 floor, 30x40 | 30 | 150 | 0 | 0 | 0 | 0.121 | 1.22 | 2.35 | 3.23 |
| 3BHK, 2 floors, 30x50 | 30 | 150 | 0 | 0 | 0 | 0.135 | 1.61 | 2.30 | 2.92 |
| 3BHK + parking + puja, 30x50 | 30 | 150 | 0 | 0 | 0 | 0.131 | 2.17 | 3.68 | 4.52 |
| 3BHK load-bearing, 30x50 | 30 | 150 | 0 | 0 | 0 | 0.120 | 3.05 | 4.50 | 4.93 |
| 3BHK corner plot, north 30 deg | 30 | 150 | 0 | 0 | 0 | 0.125 | 2.18 | 2.62 | 3.12 |
| 4BHK, 3 floors, 40x60 | 30 | 150 | 0 | 0 | 0 | 0.122 | 2.71 | 4.59 | 4.99 |
| 2BHK narrow plot, 18x60 | 30 | 117 | 0 | 0 | 0 | 0.121 | 2.08 | 3.15 | 4.26 |
| **All** | 210 | 1017 | 0 | 0 | 0 | 0.120 | 2.19 | 3.52 | 4.99 |

Same seed repeated: 7/7 identical.

### Diversity: mean pairwise distance of the presented designs (higher is more varied), and mean quality

| Case | Ours: distance | Random valid: distance | No diversity step: distance | Ours: quality | Random valid: quality | No diversity step: quality | Runs where ours is more varied than random |
|---|---|---|---|---|---|---|---|
| 2BHK, 1 floor, 30x40 | 0.354 | 0.346 | 0.327 | 0.631 | 0.591 | 0.634 | 14/30 |
| 3BHK, 2 floors, 30x50 | 0.528 | 0.528 | 0.493 | 0.571 | 0.531 | 0.573 | 13/30 |
| 3BHK + parking + puja, 30x50 | 0.450 | 0.455 | 0.414 | 0.632 | 0.596 | 0.636 | 18/30 |
| 3BHK load-bearing, 30x50 | 0.464 | 0.480 | 0.377 | 0.595 | 0.561 | 0.609 | 11/30 |
| 3BHK corner plot, north 30 deg | 0.475 | 0.482 | 0.459 | 0.675 | 0.640 | 0.678 | 12/30 |
| 4BHK, 3 floors, 40x60 | 0.592 | 0.592 | 0.553 | 0.607 | 0.561 | 0.613 | 14/30 |
| 2BHK narrow plot, 18x60 | 0.208 | 0.164 | 0.117 | 0.525 | 0.479 | 0.547 | 24/30 |
| **All** | 0.439 | 0.435 | 0.391 | 0.605 | 0.566 | 0.613 | 106/210 |

Random genomes tried per run to find the valid ones: median 20.
