#!/bin/bash
# Follows docs/self-hosting.md (CI): install, accounts without email, moving a journal, backup,
# restore, HTTPS. Works on the archive of a release, in an empty folder. The images are the ones of
# this commit, under their published names: built here, or already there with IMAGES_READY=1.
# Needs Docker and `npm ci` at the root.
set -euo pipefail
cd "$(dirname "$0")/.."
source=$PWD
url=http://localhost:8080
work=$(mktemp -d)
trap 'rc=$?; if [ $rc != 0 ]; then docker compose ps -a; docker compose logs --tail=100; fi; docker compose down -v >/dev/null 2>&1 || true; exit $rc' EXIT

if [ -z "${IMAGES_READY:-}" ]; then
  for part in server client; do docker build -t "ghcr.io/philippe-arnd/journalvibecoded-$part:latest" "$part"; done
fi
sh scripts/bundle.sh "$work/journal-selfhost.tar.gz"
mkdir "$work/journal" && cd "$work/journal"
tar -xzf "$work/journal-selfhost.tar.gz"

if sh scripts/setup.sh http://localhost:8080 --with-https 2>/dev/null; then echo "HTTPS on http://"; exit 1; fi
sh scripts/setup.sh
if sh scripts/setup.sh 2>/dev/null; then echo "setup.sh overwrote .env"; exit 1; fi
docker compose up -d --wait --wait-timeout 180
[ "$(docker compose exec -T server id -u)" != 0 ]
curl -fsS $url/api/health; echo
curl -fsS $url/ | grep -q '<div id="root"'
# The script policy written at build (client/csp.mjs): on the page, and on the scripts for their workers.
curl -fsS -o /dev/null -D - $url/ | grep -qi "^content-security-policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval';"
# Scripts: the Brotli copy for a browser that takes it, the plain file for the others, one type.
script=$(curl -fsS $url/ | grep -o '/assets/index-[^"]*\.js' | head -1)
curl -fsS -o /dev/null -D - -H 'Accept-Encoding: gzip, br' "$url$script" | tr -d '\r' > /tmp/asset-headers
grep -qix 'content-encoding: br' /tmp/asset-headers
grep -qi '^content-type: application/javascript' /tmp/asset-headers
grep -qi "^content-security-policy: default-src 'self'" /tmp/asset-headers
[ "$(curl -fsS -D - -o /dev/null "$url$script" | grep -ci '^content-encoding')" = 0 ]
[ "$(curl -sS -o /dev/null -w '%{http_code}' "$url$script.br")" = 404 ]
# Live dictation: both language packs are served, and a missing file is a 404, not the app's page.
for pack in fr-de en-es-it-pt; do
  [ "$(curl -fsS -o /dev/null -w '%{size_download}' $url/speech/tinyasr-10/$pack.tzf.gz)" -gt 30000000 ]
done
[ "$(curl -sS -o /dev/null -w '%{http_code}' $url/speech/tinyasr-10/none)" = 404 ]

curl -sS -X POST $url/api/auth/sign-up/email -H "Origin: $url" -H 'Content-Type: application/json' \
  -d '{"email":"c@example.org","password":"Some-Passw0rd","name":"c"}' | grep -q 'ask its administrator'
account() { docker compose exec -T server node dist/scripts/user.js create "$1" | sed -n 's/^Password: //p'; }
a=$(account a@example.org); b=$(account b@example.org)
[ "$(curl -sS -o /dev/null -w '%{http_code}' $url/api/v1/entries)" = 401 ]
[ "$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' $url/mcp)" = 401 ]
curl -fsS $url/.well-known/oauth-protected-resource/mcp | grep -q "$url/mcp"
(cd "$source" && node scripts/archive-roundtrip.mjs $url a@example.org "$a" b@example.org "$b")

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

# On a bare server: the HTTPS proxy comes with it, and the first account needs no terminal
docker compose down -v
rm .env
# Caddy signs *.localhost itself: no real certificate asked from here
url=https://journal.localhost
sh scripts/setup.sh $url --with-https
sed -i -e 's/^FIRST_USER_EMAIL=.*/FIRST_USER_EMAIL=a@example.org/' -e "s/^FIRST_USER_PASSWORD=.*/FIRST_USER_PASSWORD=$a/" .env
docker compose up -d --wait --wait-timeout 180
resolve=(--resolve journal.localhost:443:127.0.0.1 --resolve journal.localhost:80:127.0.0.1)
curl -fsSk --retry 10 --retry-all-errors --retry-delay 1 "${resolve[@]}" $url/api/health; echo
curl -sS -o /dev/null -w '%{redirect_url}' "${resolve[@]}" http://journal.localhost/ | grep -q "^$url"
curl -fsSk -o /dev/null -D "$work/headers" "${resolve[@]}" -X POST $url/api/auth/sign-in/email -H "Origin: $url" \
  -H 'Content-Type: application/json' -d "{\"email\":\"a@example.org\",\"password\":\"$a\"}"
grep -qi '^set-cookie: __Secure-.*Secure' "$work/headers"

# Without its settings, the server says all that is missing at once
if out=$(docker run --rm ghcr.io/philippe-arnd/journalvibecoded-server:latest 2>&1); then echo "started without settings"; exit 1; fi
grep -q 'DATABASE_URL is not set' <<< "$out" && grep -q 'ENTRY_ENCRYPTION_KEY is not set' <<< "$out"

# On a platform: its own port, and another address for the API
docker run -d --name journal-client-check -e PORT=8099 -e API_ADDRESS=elsewhere:4000 ghcr.io/philippe-arnd/journalvibecoded-client:latest >/dev/null
conf=
for _ in $(seq 20); do
  if docker exec journal-client-check curl -fsS -o /dev/null http://127.0.0.1:8099/ 2>/dev/null; then
    conf=$(docker exec journal-client-check cat /etc/nginx/conf.d/default.conf); break
  fi
  sleep 1
done
docker rm -f journal-client-check >/dev/null
grep -q 'elsewhere:4000' <<< "$conf"
echo "Self-hosting guide: OK"
