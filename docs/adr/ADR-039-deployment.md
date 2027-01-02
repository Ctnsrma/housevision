# ADR-039 — Deployment: one VM, Compose with a production override, Caddy for TLS, an env file as the secret store
Status: accepted (2027-01-02).

## Context
HLD 8 plans "Capstone demo: single VM/managed containers, one compose stack, TLS at proxy", with Kubernetes as the production target. The security review (ADR-036) left five items for deployment: TLS and HSTS, encryption at rest, a secret store, actions pinned by SHA, and an ASVS L2 walk-through. ADR-035 measured that the stack's CPU need grows with load: generation takes about 6.4 CPU-seconds per run.

The demo stack (`infra/docker-compose.yml`) is built for a laptop:
- development secrets marked `dev_only`;
- every port published;
- MongoDB and Redis without passwords;
- a gateway that trusts no proxy headers, which is correct there, because nginx is its only client.

The team has not yet chosen a cloud account or a domain. That choice is the team's, because it costs money and outlives the course.

## Decision
- **One VM, Docker Compose, with a production override** (`infra/deploy/docker-compose.prod.yml`) layered on the same compose file. It is not a second copy, so a service added to the stack cannot be forgotten in a separate file. A test (`tools/test/deploy.test.mjs`) renders the two files together and fails on:
  - any development secret;
  - any credential-free `postgres://`, `mongodb://`, `redis://` or `amqp://` URL;
  - any `localhost` link;
  - an application service not in production mode;
  - any port published beyond 127.0.0.1 other than Caddy's.
- **Caddy for TLS.** It obtains and renews Let's Encrypt certificates by itself, uses TLS 1.2 and 1.3 only, redirects HTTP, and sends HSTS for one year (NFR-SEC-01). It trusts no incoming `X-Forwarded-For` and sends the connection's address on. The gateway now runs with `TRUST_PROXY=true`, so the per-IP limits see real clients; before, every user shared nginx's address. The web container's nginx stays behind Caddy unchanged.
- **Secret store: a generated env file** (`gen-secrets.mjs` → `infra/deploy/prod.env`):
  - written with mode 600, never overwritten, and listed in `.gitignore`;
  - a copy lives in the team's password manager;
  - passwords are random hex (safe in URLs), the JWT key is a fresh Ed25519 PKCS#8 key, and the two-factor key is 32 random bytes;
  - Compose refuses to start if a value is missing (`:?`), and services refuse `dev_only` values in production (ADR-036 F3).
  
  A cloud secret manager is the step up with Kubernetes, not for one VM.
- **Every store is authenticated** on the internal network too: PostgreSQL, MongoDB (root user, `authSource=admin`), Redis (`requirepass`) and RabbitMQ. No database, broker or service port is published. Mailpit and observability bind to 127.0.0.1 and are reached over SSH tunnels.
- **Encryption at rest** comes from the provider's encrypted volumes. Backups are encrypted by us: `backup.sh` dumps every PostgreSQL database (`pg_dumpall --clean`), MongoDB and the export volume into one AES-256 file (openssl, PBKDF2 with 200,000 iterations). It runs nightly from cron and keeps 14. `restore.sh` replaces the data and restarts the stack.
- **Deploys are manual and scripted.** `deploy.sh <git ref>` backs up, checks out, builds, starts and runs `smoke.sh`. Rolling back is deploying the previous tag. No continuous deployment: CI would need SSH credentials to the server, and SHA pinning (F5) should come first.
- **VM size:** 4 vCPU, 8 GB RAM and 80 GB SSD, on Ubuntu 24.04. The stack uses about 2 GB idle (measured; 568 MiB of it is the generation worker). `setup-vm.sh` installs Docker from Docker's apt repository, rotates container logs, allows only 22, 80 and 443 through ufw, turns on unattended upgrades, and schedules the backup.

## Laptop trial (2027-01-02)
The full production stack ran on the development laptop with `HV_DOMAIN=localhost`. Caddy used its local certificate authority, on ports 18081 and 18443.

| Check | Result |
|---|---|
| Every service starts with `NODE_ENV=production` and the generated secrets | All 21 containers healthy |
| `smoke.sh`: HTTPS with HSTS and CSP, HTTP → HTTPS, public API 200, protected API 401, no extra public port | ok |
| IDOR probe over HTTPS | 0 findings |
| Role-matrix probe over HTTPS | 177 cells, 0 findings |
| Time to first options over HTTPS, 6 requests | p95 3.84 s |
| Convergence over `wss://` through Caddy, 4 editors | First 1 of 4 sessions matched (bug below); after the fix 2 of 2 rounds, 0 of 71 notes lost |
| Backup, then a new sign-up and a deleted export file, then restore | Back to the backed-up state exactly (19 users, 6 files), in 53 s. The app worked afterwards |

**Bug found.** The override gave design-svc no Redis password, so its live-change publishes were refused. Edits still saved, because side effects never fail a user action (ADR-006). So nothing looked wrong, except that the other editors never saw the changes. The convergence check caught it. The deploy test above now catches any credential-free store URL.

**Not exercised:**
- a real domain and Let's Encrypt;
- `setup-vm.sh` on a fresh VM;
- `deploy.sh` itself, which checks out a git ref (its steps ran one by one).

These need the team's VM.

## Consequences
- The security review's TLS, HSTS, encryption-at-rest and secret-store items are closed for the one-VM deployment. SHA pinning and the ASVS L2 walk-through stay open.
- **One VM is one point of failure,** and no load test has been run against a VM yet. The burst figures from ADR-035 suggest generation needs more cores, or the Kubernetes target, for real traffic.
- **The ops scripts are bash** for the Linux VM. They also run from Git Bash for a restore drill on Windows.
- **Payments remain the sandbox** (ADR-031). Mail goes to Mailpit until an SMTP relay is configured in `HV_SMTP_URL`.
