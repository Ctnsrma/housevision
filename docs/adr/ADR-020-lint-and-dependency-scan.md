# ADR-020 — Lint and dependency scan in CI
Status: accepted (2026-12-21)

## Context
NFR-MAINT-03 asks for code style enforced in CI, and NFR-SEC-12 for a dependency scan with no known critical vulnerability released. The first scan found 13 vulnerable packages, three of them in shipped code: `mongodb` (critical), `nodemailer` and `zod` (high).

## Decision
- **ESLint** with the recommended JavaScript and TypeScript rules, React hook rules, strict equality, no `console` in services, and no dropped promises in shipped code. Warnings fail. Exceptions need an inline reason.
- **No formatter.** The code has a consistent compact style, and reformatting everything would hide the history. Lint covers mistakes, not layout.
- **`npm audit --audit-level=high`** in its own CI job, on every push and every Monday, because advisories appear without code changes. It covers development packages too, since they run in CI and on our machines.
- **Upgrade rather than ignore.** mongodb 7, nodemailer 10, zod 4, vite 8 and vitest 5 bring the count to zero.

## Consequences
- A new high advisory turns the scan red even when our code did not change. Fix it within 7 days (NFR-SEC-12).
- zod 4 treats a map keyed by an enum as needing every key. Use `z.partialRecord` for partial maps, and `prefault({})` where defaults inside an object should apply.
- `tools/test-all.sh` runs what CI runs, with independent parts side by side.
