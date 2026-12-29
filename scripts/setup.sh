#!/bin/sh
# Writes .env from .env.example with fresh secrets. Never touches an existing .env.
set -eu
cd "$(dirname "$0")/.."
if [ -e .env ]; then
  echo ".env exists already: nothing changed." >&2
  exit 1
fi
umask 077
key=$(openssl rand -base64 32)
sed -e "s|^ENTRY_ENCRYPTION_KEY=.*|ENTRY_ENCRYPTION_KEY=$key|" \
    -e "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -hex 32)|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" \
    -e "s|^POSTGRES_APP_PASSWORD=.*|POSTGRES_APP_PASSWORD=$(openssl rand -hex 24)|" \
    .env.example > .env
echo ".env is ready. Copy ENTRY_ENCRYPTION_KEY somewhere outside this server now:"
echo "without it, nobody can read the journal again, not even from a backup."
