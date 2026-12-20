# Git and GitHub workflow

## One-time setup (use your own identity)
    git config user.name  "Your Name"
    git config user.email "you@example.com"
    # create an empty repo on GitHub (no README), then:
    git remote add origin git@github.com:<you>/housevision.git
    git branch -M main
    git push -u origin main

## Branching
- `main`: always green (tests pass). Protected on GitHub (require PR + CI) once the team is working in parallel.
- `feat/<module>-<short-name>` e.g. `feat/idn-register`, one backlog item per branch.
- Merge by pull request; squash for small items.

## Commit rules
- Small commits, message `<area>: <what>` (e.g. `identity: add login endpoint`).
- Commit at the end of each backlog item, after `npm test` passes.
- Commit at the end of every phase (below) and tag it.

## Phase commits and tags
| Phase | Tag | When |
|---|---|---|
| Requirements and analysis | `v0.1-requirements` | requirements docs exported into docs/ |
| HLD | `v0.2-hld` | HLD + ADRs reviewed |
| Foundation (Increment 0) | `v0.3-foundation` | contracts, shared libs, service template |
| Capstone-I build | `v1.0-capstone1` | Increment 1 done, demo works |
| Editor and estimation | `v1.1-inc2` | Increment 2 |
| Collaboration and notifications | `v1.2-inc3` | Increment 3 |
| Billing, AI, export | `v1.3-inc4` | Increment 4 |
| Final submission | `v2.0-final` | deployed + final report |

    git tag -a v0.2-hld -m "HLD complete"
    git push origin main --tags

## Never commit
`.env`, secrets, real API keys, database dumps. Use `.env.example`.
