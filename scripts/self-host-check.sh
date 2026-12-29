#!/bin/bash
# Follows docs/self-hosting.md on a clean clone (CI): install, accounts without email, moving a
# journal, backup, restore. Needs Docker and `npm ci` at the root. Creates .env and containers.
set -euo pipefail
cd "$(dirname "$0")/.."
url=http://localhost:8080

sh scripts/setup.sh
if sh scripts/setup.sh 2>/dev/null; then echo "setup.sh overwrote .env"; exit 1; fi
docker compose up -d --build --wait --wait-timeout 180
[ "$(docker compose exec -T server id -u)" != 0 ]
curl -fsS $url/api/health; echo
curl -fsS $url/ | grep -q '<div id="root"'

curl -sS -X POST $url/api/auth/sign-up/email -H "Origin: $url" -H 'Content-Type: application/json' \
  -d '{"email":"c@example.org","password":"Some-Passw0rd","name":"c"}' | grep -q 'ask its administrator'
account() { docker compose exec -T server ./node_modules/.bin/tsx src/scripts/user.ts create "$1" | sed -n 's/^Password: //p'; }
a=$(account a@example.org); b=$(account b@example.org)
[ "$(curl -sS -o /dev/null -w '%{http_code}' $url/api/v1/entries)" = 401 ]
[ "$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' $url/mcp)" = 401 ]
curl -fsS $url/.well-known/oauth-protected-resource/mcp | grep -q "$url/mcp"
node scripts/archive-roundtrip.mjs $url a@example.org "$a" b@example.org "$b"

dump=$(mktemp)
docker compose exec -T db pg_dump -U postgres -Fc journal > "$dump"
ENTRY_ENCRYPTION_KEY=$(sed -n 's/^ENTRY_ENCRYPTION_KEY=//p' .env); export ENTRY_ENCRYPTION_KEY
sh scripts/check-backup.sh "$dump"
refused() { if out=$("$@" 2>&1); then echo "should have failed: $out"; exit 1; else grep -q "$expected" <<< "$out" || { echo "$out"; exit 1; }; fi; }
expected='cannot be decrypted' ENTRY_ENCRYPTION_KEY=$(openssl rand -base64 32) refused sh scripts/check-backup.sh "$dump"
head -c $(($(stat -c %s "$dump") / 2)) "$dump" > "$dump.cut"
expected='BACKUP NOT OK' refused sh scripts/check-backup.sh "$dump.cut"
[ -z "$(docker ps -aq --filter name=journal-backup-check)" ]

# The restore of the guide, over the running database
docker compose stop server
docker compose exec -T db pg_restore -U postgres -d journal --clean --if-exists --no-owner --exit-on-error < "$dump"
docker compose up -d --wait --wait-timeout 180
curl -sS -o /dev/null -w '%{http_code}\n' -X POST $url/api/auth/sign-in/email -H "Origin: $url" -H 'Content-Type: application/json' \
  -d "{\"email\":\"a@example.org\",\"password\":\"$a\"}" | grep -qx 200
echo "Self-hosting guide: OK"
