# ADR-038 — Evaluation plan runs: reproducible scripts per Table II measure, results kept with the code, human studies left to people
Status: accepted (2026-12-31).

## Context
Table II of the IEEE paper sets seven falsifiable targets: validity, diversity, ranking (NDCG@5), latency, collaboration convergence, RAG citation accuracy and usability (SUS). Related requirements are NFR-CORR-01, NFR-PERF-07, NFR-AIQ-02, 04 and 05, and NFR-USE-04.

Some of these can be measured by code against the engine or the demo stack. Two need people: SUS, and the user choices that NDCG@5 needs. The project must not report numbers it did not measure.

## Decision
- **One script per measure, each with an exit code against its target.** Raw results go to `docs/reports/evaluation/`, and the summary to `docs/reports/EVALUATION.md`.
  - **Validity and diversity:** `npm run eval -w @housevision/design-engine -- 30 --json …` runs 7 cases × 30 seeds at production settings.
    - Validity uses two checks: the engine's validator, and an independent check that shares no code with it.
    - Diversity is compared with two baselines on the same seed: random valid layouts (random genomes, decoded and validated), and the same search with the diversity step switched off.
    - Quality (the composite score) is reported beside diversity, because a random baseline can be as varied as the generator while being worse.
    - Paired Wilcoxon tests (`tests/evaluation/generator-stats.mjs`) decide "greater than", not the means alone.
  - **Latency:** `tests/evaluation/latency.mjs`. One user, 30 requests, six cases, end to end through the gateway, timed from the server's `createdAt` to `finishedAt`. The loaded figure stays ADR-035's.
  - **Convergence:** `tests/evaluation/convergence.ts`. Four editors run **the web app's own `EditSession`**, fed by the real realtime socket, against the real design-svc. They make conflicting room moves and non-conflicting notes. Each round must end with every session equal to the server head and with no acknowledged note lost.
    - A negative control (`CONTROL=drop-live`, one session ignoring live changes) must fail, which shows the check can see divergence.
  - **RAG:** `services/ai-svc/eval/rag_eval.py`. The real `create_app` and pgvector knowledge base run with the seed documents plus a 30-section evaluation corpus, every section labelled `SAMPLE (placeholder)`. The set is 100 questions: 75 in scope and 25 out of scope, some of them traps.
    - Correct means citing the expected section *and* stating the expected fact.
    - A unit test checks that every expected fact appears in its section, so the set cannot be quietly loosened.
  - **NDCG@5 and SUS:** scoring code with unit tests (`ranking.mjs`, `sus.mjs`), a study protocol (`docs/evaluation/USABILITY-STUDY.md`) and empty CSV templates. The scripts say "not run yet" until real answers exist.
- **Results are not tuned after the fact.** The question set and the cases were fixed before the runs. Misses are reported, not edited away.
- **CI runs smaller copies as regression checks.** The RAG evaluation runs on every push (NFR-AIQ-05). The demo-stack job runs latency over 12 requests and convergence over 3 rounds. The generator evaluation (about 4 minutes) runs locally before a release.

## Consequences
- Every number in the report can be regenerated with one command, and a regression fails CI.
- **Diversity against random is not met:** the difference is 0.003 (p = 0.44). The generator matches random spread with higher quality, and its own diversity step clearly works. The fix would change the generator, and with it the designs every seed reproduces (FR-GEN-31), so it is left as a follow-up: a max-min selection, or a higher `minDistance`, behind a new generator version.
- **The learned ranker is not built**, so "learned ≥ rule" cannot be tested. FR-AI-15 keeps the rule ranking, and the study's ratings will give it a baseline NDCG@5.
- The RAG figure measures the pipeline on questions the team wrote, so it is likely optimistic. Someone outside the team should add questions. Running it with the Claude provider needs an API key and is a separate run.
