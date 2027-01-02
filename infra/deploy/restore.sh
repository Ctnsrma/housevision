#!/usr/bin/env bash
# Restores a backup.sh file into the stack (ADR-039). Replaces every database and the export files: stop users first.
#   infra/deploy/restore.sh /var/backups/housevision/housevision-<time>.tar.gz.enc
. "$(dirname "$0")/lib.sh"
FILE="${1:?usage: restore.sh <backup file>}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
export HV_BACKUP_PASSPHRASE; HV_BACKUP_PASSPHRASE="$(envval HV_BACKUP_PASSPHRASE)"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:HV_BACKUP_PASSPHRASE -in "$FILE" | tar -C "$TMP" -xzf -
APPS=(identity-svc project-svc site-svc design-svc estimation-svc collab-svc admin-bff generation-worker api-gateway realtime-gateway notification-svc billing-svc ai-svc export-worker web caddy)
dc up -d --wait postgres mongo
dc stop "${APPS[@]}"   # nobody writes while the data is replaced
# --clean dumps drop and recreate each database; "cannot drop the currently logged-in role" is expected and harmless.
dc exec -T postgres psql -q -U hv -d postgres -f - < "$TMP/postgres.sql" > "$TMP/psql.log" 2>&1 || true
grep -v 'current user cannot be dropped\|already exists' "$TMP/psql.log" | grep -i error && { echo "restore: PostgreSQL errors above" >&2; exit 1; } || true
dc exec -T mongo mongorestore --quiet --drop --archive --username hv --password "$(envval HV_MONGO_PASSWORD)" --authenticationDatabase admin < "$TMP/mongo.archive"
dc run --rm --no-deps -T --entrypoint sh export-worker -c 'rm -rf /data/exports/* && tar -C /data/exports -xf -' < "$TMP/exports.tar"
dc up -d --wait
echo "restore: done from $FILE"
