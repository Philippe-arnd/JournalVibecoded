#!/bin/sh
# Restores a backup into a throwaway Postgres and checks that it can be read again. Needs only
# Docker; touches no other database; deletes the copy afterwards, also on failure.
#
#   sh scripts/check-backup.sh journal.dump
#
# Asks for ENTRY_ENCRYPTION_KEY unless it is in the environment. Type the copy you keep outside the
# server: it is what you would have left after a disaster. LEGACY_ENCRYPTION_KEY, ALLOW_UNREADABLE,
# and the roles POSTGRES_APP_USER and POSTGRES_USER if you changed them, are read from the environment (server/src/scripts/check-backup.ts).
set -eu
dump=${1:?usage: sh scripts/check-backup.sh <file>}
[ -s "$dump" ] || { echo "BACKUP NOT OK: $dump is missing or empty" >&2; exit 1; }
if [ -z "${ENTRY_ENCRYPTION_KEY:-}" ]; then
  printf 'ENTRY_ENCRYPTION_KEY: ' >&2
  stty -echo 2>/dev/null || true
  read -r ENTRY_ENCRYPTION_KEY
  stty echo 2>/dev/null || true
  echo >&2
fi
export ENTRY_ENCRYPTION_KEY LEGACY_ENCRYPTION_KEY="${LEGACY_ENCRYPTION_KEY:-}" ALLOW_UNREADABLE="${ALLOW_UNREADABLE:-0}"
name=journal-backup-check-$$
trap 'docker rm -fv $name >/dev/null 2>&1 || true; docker network rm $name >/dev/null 2>&1 || true' EXIT
trap 'exit 1' INT TERM
started=$(date +%s)

image=${JOURNAL_IMAGE:-}
source=$(dirname "$0")/../server
if [ -z "$image" ] && [ -e "$source/Dockerfile" ]; then image=$(docker build -q "$source"); fi
image=${image:-ghcr.io/philippe-arnd/journalvibecoded-server:latest}
docker network create "$name" >/dev/null
docker run -d --name "$name" --network "$name" -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=journal \
  "${POSTGRES_IMAGE:-postgres:19-alpine}" >/dev/null
# Over TCP: while it initialises, the image runs a first server on its socket only.
tries=0
until docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres -d journal; do
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || { echo "BACKUP NOT OK: Postgres did not start" >&2; exit 1; }
  sleep 1
done
# A dump holds no roles, only grants to them. POSTGRES_USER: the owner, when it is not postgres.
for role in "${POSTGRES_APP_USER:-app_user}" "${POSTGRES_USER:-postgres}"; do
  [ "$role" = postgres ] || docker exec "$name" psql -q -h 127.0.0.1 -U postgres -d journal -c "CREATE ROLE \"$role\""
done
docker exec -i "$name" pg_restore -h 127.0.0.1 -U postgres -d journal --no-owner --exit-on-error < "$dump" \
  || { echo "BACKUP NOT OK: the file cannot be restored" >&2; exit 1; }
docker run --rm --network "$name" -e ENTRY_ENCRYPTION_KEY -e LEGACY_ENCRYPTION_KEY -e ALLOW_UNREADABLE \
  -e "DATABASE_ADMIN_URL=postgresql://postgres@$name:5432/journal" -e "DATABASE_URL=postgresql://postgres@$name:5432/journal" \
  "$image" ./node_modules/.bin/tsx src/scripts/check-backup.ts
echo "$(date -u +%Y-%m-%d): restored and read in $(($(date +%s) - started)) s"
