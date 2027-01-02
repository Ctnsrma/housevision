# Deploying HouseVision
This runbook puts the whole system on one Linux VM behind HTTPS: ADR-039, and HLD 8's "capstone demo: single VM, one compose stack, TLS at proxy". Everything it uses is in `infra/deploy/`. The stack was tried end to end on a laptop with `HV_DOMAIN=localhost` (results in ADR-039).

## What you need
| | Minimum | Why |
|---|---|---|
| VM | 4 vCPU, 8 GB RAM, 80 GB SSD, Ubuntu 24.04 LTS | Idle, the stack uses about 2 GB. Design generation takes a full CPU core per run, and 4 vCPUs keep a class demo responsive. The load test (ADR-035) shows that bursts need more |
| Disk encryption | On: the provider's encrypted volumes, which most turn on by default | Encryption at rest (NFR-SEC-02). Backups are encrypted separately |
| Domain | An A record (and AAAA, if the VM has IPv6) pointing at the VM | Let's Encrypt has to reach it on port 80 or 443 to issue the certificate |
| E-mail address | For Let's Encrypt's expiry notices | |
| Optional: SMTP relay | Any provider's SMTP credentials | Without one, e-mails (verification, invitations, resets) stay in Mailpit on the VM |
| Optional: Anthropic API key | For `HV_AI_PROVIDER=claude` | The offline provider needs none |

Student credit offers from cloud providers change, so check the current GitHub Student Developer Pack and your provider's own education programme.

## First deployment
```sh
# 1. On the VM, as a sudo user: get the code, then set up Docker, logs, the firewall, updates and backups
git clone https://github.com/Ctnsrma/housevision.git && cd housevision
sudo bash infra/deploy/setup-vm.sh "$USER"
exit                                   # log in again so the docker group applies

# 2. Secrets: writes infra/deploy/prod.env (mode 600). Copy it off the VM to a safe place (see "Secrets")
node infra/deploy/gen-secrets.mjs house.example.org ops@example.org
#    no Node on the VM:
docker run --rm -u "$(id -u)" -v "$PWD":/w -w /w node:22-alpine node infra/deploy/gen-secrets.mjs house.example.org ops@example.org

# 3. Optional: edit prod.env for HV_SMTP_URL, or HV_AI_PROVIDER=claude plus ANTHROPIC_API_KEY

# 4. Build, start and check: about 10 minutes for the first build
SKIP_BACKUP=1 infra/deploy/deploy.sh origin/main
```

`deploy.sh` finishes with `smoke.sh`, which checks:
- HTTPS answers, with the HSTS and CSP headers;
- HTTP redirects to HTTPS;
- the public API answers and a protected route says 401;
- no port other than Caddy's is open to the world.

Then open `https://<domain>`, register, and find the verification e-mail (below).

## Everyday operations
The helper `dc` in `infra/deploy/lib.sh` is the compose command with the production files:
`. infra/deploy/lib.sh; dc ps`, `dc logs -f api-gateway`, `dc restart design-svc`.

| Task | How |
|---|---|
| Deploy a new version | `infra/deploy/deploy.sh v1.1.0` (a tag, or `origin/main`). It takes a backup first |
| Roll back | `infra/deploy/deploy.sh <previous tag>`. So far every migration only adds: none drops or renames. Older code therefore runs on a newer schema. Keep it that way (expand, then contract in a later release), or restore the backup taken before the deploy |
| Read e-mails (no SMTP relay) | `ssh -L 8025:localhost:8025 <vm>`, then open http://localhost:8025 |
| Dashboards and alerts | `dc --profile observability up -d`, then `ssh -L 3000:localhost:3000 -L 9090:localhost:9090 <vm>`. Grafana's admin password is `HV_GRAFANA_PASSWORD` |
| Trace a request | `node tools/trace.mjs <correlation id>` with the logs (ADR-034) |
| Health | `https://<domain>/healthz`, plus `dc ps`: every service has a health check |

## Backups and restore
- **Nightly backup.** `setup-vm.sh` schedules `backup.sh` at 02:30 UTC. It writes one file to `/var/backups/housevision/` holding every PostgreSQL database, MongoDB and the export files, encrypted with AES-256 under `HV_BACKUP_PASSPHRASE`. The newest 14 are kept.
- **Keep a copy off the VM.** A backup on the VM's own disk does not survive losing the VM. Copy the files elsewhere, for example with `rclone copy /var/backups/housevision remote:housevision`, or `scp` to a team machine.
- **Restore.** `infra/deploy/restore.sh <file>` stops the applications, replaces every database and the export files, and starts everything again. It needs the same `prod.env`, because the passphrase is in it.
- **Practise a restore** before the demo, on a second VM or a laptop: this is the only way to know the backups work. ADR-039 records the laptop trial.

## Secrets
`infra/deploy/prod.env` is the secret store:
- It holds the database and broker passwords, the JWT signing key, the two-factor sealing key, the webhook, link and unsubscribe HMAC secrets, the Grafana password and the backup passphrase.
- It is readable only by its owner and is listed in `.gitignore`.
- With `NODE_ENV=production`, every service refuses to start on a `dev_only` development value (ADR-036 F3). Compose refuses to start if a value is missing.

**Keep a copy outside the VM**, in the team's password manager. Losing `HV_TWO_FACTOR_KEY` makes every enrolled two-factor secret unreadable, and losing `HV_BACKUP_PASSPHRASE` makes every backup unreadable.

**Rotating a key:**
- `HV_JWT_PRIVATE_KEY`: replace it and restart identity-svc. Everyone signs in again.
- HMAC secrets: replace and restart. Old export and unsubscribe links stop working.
- Database passwords: change them in the database first, then in the file.
- `HV_TWO_FACTOR_KEY`: do not rotate it without re-sealing (not built).

## What is exposed
| Port | What | From where |
|---|---|---|
| 22 | SSH | Anywhere (ufw). Keys only: turn off password login in sshd |
| 80, 443 (TCP), 443 (UDP, HTTP/3) | Caddy | Anywhere |
| 8025, 3000, 9090, 9093 | Mailpit, Grafana, Prometheus, Alertmanager | 127.0.0.1 only, through an SSH tunnel |
| Everything else | Databases, broker, services | The Docker network only, with passwords |

## The security review's deployment items
| Item (SECURITY-REVIEW.md) | Status |
|---|---|
| TLS 1.2+ and HSTS (NFR-SEC-01) | Caddy: Let's Encrypt, TLS 1.2 and 1.3, HSTS for one year, HTTP redirected |
| Encryption at rest (NFR-SEC-02) | Provider disk encryption, plus AES-256 backups. Two-factor secrets are sealed in the application |
| Secret store (NFR-SEC-03) | A root-only env file on the VM, with a copy in the team's password manager. A cloud secret manager is the step up on Kubernetes |
| Actions pinned by SHA (F5) | Still open: CI holds no deployment secrets, because deployment is manual over SSH |
| ASVS L2 walk-through | Still open |

## Not covered here
- **Production target in HLD 8:** Kubernetes, autoscaling the generation worker on queue depth, managed databases and a CDN.
- **Continuous deployment to staging.** Deploys are manual with `deploy.sh`, because CI holds no server credentials.
- **Real payments.** Billing runs the sandbox provider until the team has a Razorpay account (ADR-031).
