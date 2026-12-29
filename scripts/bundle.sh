#!/bin/sh
# The few files needed to host the app from the published images, without its source. Attached to
# each release (.github/workflows/release.yml).
#
#   sh scripts/bundle.sh journal-selfhost.tar.gz
set -eu
case $1 in /*) out=$1 ;; *) out=$PWD/$1 ;; esac
cd "$(dirname "$0")/.."
tar -czf "$out" LICENSE .env.example docker-compose.yml docker-compose.app.yml docker-compose.image.yml \
  docker-compose.caddy.yml scripts/setup.sh scripts/check-backup.sh scripts/db-init-app-user.sh
