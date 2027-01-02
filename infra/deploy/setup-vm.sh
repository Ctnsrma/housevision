#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 VM for HouseVision (ADR-039). Run as root, or with sudo, once:
#   sudo bash infra/deploy/setup-vm.sh <deploy-user>
# Installs Docker from Docker's own apt repository, rotates container logs, opens only SSH, HTTP and HTTPS,
# turns on automatic security updates, and schedules the nightly encrypted backup.
set -euo pipefail
USER_NAME="${1:?usage: setup-vm.sh <the user that will run the stack>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
. /etc/os-release; [ "$ID" = ubuntu ] || echo "warning: written for Ubuntu, this is $ID" >&2

# Docker Engine and the Compose plugin (docs.docker.com/engine/install/ubuntu).
apt-get update -q
apt-get install -y -q ca-certificates curl ufw unattended-upgrades openssl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
apt-get update -q
apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
usermod -aG docker "$USER_NAME"

# Container logs rotate (10 MB x 5 per container), so they cannot fill the disk.
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'JSON'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" }, "live-restore": true }
JSON
systemctl restart docker

# Firewall: SSH, HTTP (redirect and certificate checks), HTTPS. Only Caddy publishes 80 and 443; Mailpit and
# observability publish on 127.0.0.1 only, which a tunnel reaches.
ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; ufw allow 443/udp
ufw --force enable

# Security updates install themselves.
dpkg-reconfigure -f noninteractive unattended-upgrades

# Nightly encrypted backup at 02:30 UTC, as the deploy user, into /var/backups/housevision.
install -d -m 700 -o "$USER_NAME" /var/backups/housevision
echo "30 2 * * * $USER_NAME $ROOT/infra/deploy/backup.sh >> /var/log/housevision-backup.log 2>&1" > /etc/cron.d/housevision-backup
touch /var/log/housevision-backup.log; chown "$USER_NAME" /var/log/housevision-backup.log

echo "setup done. Log out and in again (docker group), then: node infra/deploy/gen-secrets.mjs <domain> <email>"
echo "(no Node on the VM? docker run --rm -u \$(id -u) -v \"\$PWD\":/w -w /w node:22-alpine node infra/deploy/gen-secrets.mjs <domain> <email>)"
