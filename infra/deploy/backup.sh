#!/usr/bin/env bash
# Encrypted backup of everything the stack stores (ADR-039, NFR-REL backups): every PostgreSQL database, MongoDB and
# the export files, in one file encrypted with AES-256 under HV_BACKUP_PASSPHRASE. Keeps the newest $KEEP (14).
#   infra/deploy/backup.sh            # cron, daily: see DEPLOYMENT.md. Copy the files off the VM as well.
. "$(dirname "$0")/lib.sh"
OUT="${BACKUP_DIR:-/var/backups/housevision}"; KEEP="${KEEP:-14}"
mkdir -p "$OUT"; chmod 700 "$OUT"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
dc exec -T postgres pg_dumpall -U hv --clean --if-exists > "$TMP/postgres.sql"
dc exec -T mongo mongodump --quiet --archive --username hv --password "$(envval HV_MONGO_PASSWORD)" --authenticationDatabase admin > "$TMP/mongo.archive"
dc exec -T export-worker tar -C /data/exports -cf - . > "$TMP/exports.tar"
NAME="housevision-$(date -u +%Y%m%dT%H%M%SZ).tar.gz.enc"
export HV_BACKUP_PASSPHRASE; HV_BACKUP_PASSPHRASE="$(envval HV_BACKUP_PASSPHRASE)"
tar -C "$TMP" -czf - postgres.sql mongo.archive exports.tar | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:HV_BACKUP_PASSPHRASE -out "$OUT/$NAME"
chmod 600 "$OUT/$NAME"
# shellcheck disable=SC2012 # our own file names, no spaces
ls -1t "$OUT"/housevision-*.tar.gz.enc | tail -n +"$((KEEP + 1))" | xargs -r rm --
echo "backup: $OUT/$NAME ($(du -h "$OUT/$NAME" | cut -f1))"
