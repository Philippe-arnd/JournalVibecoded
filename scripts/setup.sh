#!/bin/sh
# Writes .env from .env.example with fresh secrets. Never touches an existing .env.
#
#   sh scripts/setup.sh                                             http://localhost:8080
#   sh scripts/setup.sh https://journal.example.org                 behind your own HTTPS proxy
#   sh scripts/setup.sh https://journal.example.org --with-https    no proxy yet: adds one (Caddy)
set -eu
cd "$(dirname "$0")/.."
url=${1:-http://localhost:8080}
url=${url%/}
case $url in
  *[!A-Za-z0-9.:/_-]*) echo "This is not an address: $url" >&2; exit 1 ;;
  https://* | http://localhost | http://localhost:* | http://127.0.0.1:*) ;;
  *) echo "The address must start with https:// (or be http://localhost): sign-in needs it." >&2; exit 1 ;;
esac
files=docker-compose.app.yml
start='docker compose up -d'
# With the source here, build it. Without (the archive of a release), use the published images.
if [ -e server/Dockerfile ]; then start="$start --build"; else files=$files:docker-compose.image.yml; fi
case "${2:-} $url" in
  " "*) ;;
  "--with-https https://"*) files=$files:docker-compose.caddy.yml ;;
  --with-https*) echo "--with-https needs an address that starts with https://" >&2; exit 1 ;;
  *) echo "Unknown option: $2" >&2; exit 1 ;;
esac
if [ -e .env ]; then
  echo ".env exists already: nothing changed." >&2
  exit 1
fi
umask 077
key=$(openssl rand -base64 32)
sed -e "s|^COMPOSE_FILE=.*|COMPOSE_FILE=$files|" \
    -e "s|^APP_URL=.*|APP_URL=$url|" \
    -e "s|^ENTRY_ENCRYPTION_KEY=.*|ENTRY_ENCRYPTION_KEY=$key|" \
    -e "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -hex 32)|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" \
    -e "s|^POSTGRES_APP_PASSWORD=.*|POSTGRES_APP_PASSWORD=$(openssl rand -hex 24)|" \
    .env.example > .env
echo ".env is ready. Copy ENTRY_ENCRYPTION_KEY somewhere outside this server now:"
echo "without it, nobody can read the journal again, not even from a backup."
echo "Then: $start"
