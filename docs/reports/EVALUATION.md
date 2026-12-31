# Evaluation plan results (paper Table II)
Run on 31 December 2026 against main plus `feat/evaluation`, generator version 1.0.0. Method: ADR-038.

## Result

| Question | Metric | Target | Measured | Status |
|---|---|---|---|---|
| Validity | Generated options passing all hard constraints | 100% | **1,017 of 1,017** (210 runs). Independent check: 0 problems | **Met** |
| Diversity | Mean pairwise layout distance in the top 5 | > random baseline | **0.439 against 0.435** (+0.003, 95% CI −0.005 to +0.012, p = 0.44) | **Not met**: equal to random, with higher quality (below) |
| Ranking | NDCG@5, learned against rule | learned ≥ rule | Not measured. No learned ranker exists, and the ratings come from the usability study | **Open** |
| Latency | p95 time to first options | < 30 s | **p95 2.39 s**, p50 1.54 s, max 2.42 s (30 of 30 requests, one user) | **Met at light load** |
| Collaboration | Convergence after concurrent edits | 100% | **10 of 10 rounds**. 0 of 364 acknowledged notes lost | **Met** |
| RAG | Answers with the correct citation | > 90% | **92.0%** (69 of 75). Correct declines 96% (24 of 25) | **Met**, with the caveats below |
| Usability | SUS score, n ≥ 15 | ≥ 70 | Not run. The protocol and scoring are ready | **Open: needs participants** |

Four of the seven are met, one is not, and two need people.

Every figure can be regenerated with the commands at the end. Raw results are in [evaluation/](evaluation/).

## Validity and diversity
There are 7 typical requirement cases, from a 2BHK on a 30×40 ft plot to a 4BHK on three floors and an 18 ft wide plot. Each ran with 30 seeds at production settings: [evaluation/generator.md](evaluation/generator.md).

- **Validity.** Every presented design passed the engine's validator, and also an independent check that shares no code with it: setbacks, overlaps, minimum room sizes, floor area ratio, and the number of rooms and floors. Every run gave at least 3 options. One seed per case, repeated, gave identical results (7 of 7).
- **Diversity.** The table pairs each run with two baselines from the same seed: five random *valid* layouts, and the same search with the diversity step switched off. Paired Wilcoxon tests are in [evaluation/generator-stats.txt](evaluation/generator-stats.txt).

| Comparison (210 paired runs) | Distance: mean difference | p | Quality: mean difference | p |
|---|---|---|---|---|
| Ours − random valid layouts | +0.003 (−0.005 to +0.012) | 0.44 | **+0.039** (+0.037 to +0.042) | < 0.0001 |
| Ours − no diversity step | **+0.047** (+0.040 to +0.055) | < 0.0001 | −0.008 (−0.009 to −0.006) | < 0.0001 |

**Reading.** The generator's options are as spread out as random valid layouts, not more, but clearly better: the quality score is 7% higher, and higher in 202 of 210 runs. The diversity step does work. Without it the options are 11% closer together, and on the narrow plot about half as far apart (0.117 against 0.208). The step costs 1% of quality.

So the target as written, "more varied than random", is **not met**. A random sample of valid layouts is naturally spread out. The fair comparison would be against random layouts of equal quality, which do not exist in the random sample.

**Follow-up.** Selecting by max-min distance, or raising `minDistance` above 0.12, would likely raise diversity. Both would change which designs every seed produces (FR-GEN-31), so they belong in a new generator version.

## Latency
One user sent 30 design requests in turn across six cases, end to end through the gateway on the demo stack. Times run from the server's `createdAt` to `finishedAt`: [evaluation/latency.log](evaluation/latency.log).

- Request to stored options: **p50 1.54 s, p95 2.39 s, max 2.42 s.** All 30 completed with at least 3 options.
- The client saw them after p95 3.27 s, because it polls about every 0.85 s.
- **Under load the picture is different.** In the load test's burst of 200 simultaneous runs (ADR-035), generation p95 was 129 s on this laptop, because the CPU limits the work. So the < 30 s target holds for a quiet system, not for a launch-day burst on one laptop. Deployment hardware has to be measured again.

## Collaboration convergence
Four editors (the Owner and three architects) worked on one design for 10 rounds of 15 s: [evaluation/convergence.log](evaluation/convergence.log).

- Each editor ran the web app's own `EditSession`, fed live changes over the realtime socket, against the real design-svc.
- They made 1,023 edits: room moves, which often collided because the first four rooms were shared, and notes, which never collide.
- After each round, once everything was saved:
  - all 4 sessions held exactly the server's revision and layout, in **10 of 10 rounds**;
  - every note whose save had been acknowledged was still in the design, **0 of 364 lost**.
- **309 saves** were rebased onto someone else's newer changes. **101 were refused** as same-element conflicts, and each of those editors was told and reloaded, as ADR-028 intends.
- **Negative control.** With one session made to ignore live changes, the same check failed (3 of 4 sessions matched). So the 10 of 10 is a real pass.

## RAG citation accuracy
The knowledge base was the 4 seed sections plus a 30-section evaluation corpus. Every document is titled `SAMPLE (placeholder)`, and the values are illustrative, not a building code. The 100 questions were 75 in scope (two of them in Hinglish) and 25 out of scope, some of them traps. They ran through the real `/v1/ai/ask` with the offline provider: [evaluation/rag-offline.log](evaluation/rag-offline.log).

| | Result | Target |
|---|---|---|
| Correct and citing the expected section | **92.0%** (69 of 75) | > 90% (Table II), ≥ 85% (NFR-AIQ-02) |
| Search found the expected section | 96.0% | |
| Correctly said "I don't know" out of scope | **96.0%** (24 of 25) | ≥ 90% (NFR-AIQ-02) |

**Misses.**
- Three questions found nothing. They used words that are not in the text: "driveway", "RCD" and "steps … different heights".
- Three cited the wrong section. "back and sides" was answered from parking, "tread" from headroom, and "kitchen area" from floor area ratio.
- One trap was answered, "setback in the cricket team's batting order". The word-based embedding (ADR-032) cannot tell the two meanings apart.

**Caveats.**
- The team wrote both the corpus and the questions, so the figure is probably optimistic. Someone outside the team should add questions.
- The corpus is small (34 sections).
- The Claude provider was not run: it needs an API key (`python eval/rag_eval.py --provider claude`).

## Ranking (NDCG@5)
FR-AI-15 adopts a learned ranker only if it beats the rule ranking by 5% NDCG@5 on held-out choices (NFR-AIQ-04). No choices have been recorded yet, so no learned ranker exists.

Task 4 of the usability study collects ratings of every option without telling the participant HouseVision's order. `tests/evaluation/ranking.mjs` then gives the rule ranking's NDCG@5 against a random order. That is the baseline any learned ranker must beat.

## Usability (SUS)
This has not been run, because it needs at least 15 participants. The team should follow [../evaluation/USABILITY-STUDY.md](../evaluation/USABILITY-STUDY.md), which covers consent, the seven tasks, the standard SUS items, and the CSV files that `tests/evaluation/sus.mjs` scores. The same sessions measure NFR-USE-04 (requirements to designs within 10 minutes without help).

## What runs in CI
- On every push: the RAG evaluation, which fails the build below its targets (NFR-AIQ-05).
- In the demo-stack job: latency over 12 requests and convergence over 3 rounds.
- The full generator evaluation (about 4 minutes) is run locally before a release.

## Reproducing

```sh
npm run eval -w @housevision/design-engine -- 30 --json docs/reports/evaluation/generator.json > docs/reports/evaluation/generator.md
node tests/evaluation/generator-stats.mjs docs/reports/evaluation/generator.json
# the demo stack running (infra/demo.env):
node tests/evaluation/latency.mjs 30 --json docs/reports/evaluation/latency.json
node --import tsx tests/evaluation/convergence.ts 10 --json docs/reports/evaluation/convergence.json
CONTROL=drop-live node --import tsx tests/evaluation/convergence.ts 1      # must fail
# PostgreSQL with pgvector:
cd services/ai-svc && TEST_DATABASE_URL=... python eval/rag_eval.py --json ../../docs/reports/evaluation/rag-offline.json
# after the usability study:
node tests/evaluation/sus.mjs docs/evaluation/sus-responses.csv
node tests/evaluation/ranking.mjs docs/evaluation/ranking-responses.csv
```

Machine: Intel i7-12650H, 16 GB, Windows 11, Docker Desktop. The services, databases and the test clients all ran on that one laptop.
