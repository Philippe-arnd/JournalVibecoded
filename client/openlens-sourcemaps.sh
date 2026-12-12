#!/bin/sh
# OpenLens source maps (https://openlens.philapps.com): run by the nginx image
# at start (/docker-entrypoint.d/). Uploads each browser bundle's map, built by
# the Dockerfile from this very image's bundles and kept out of the served
# directory, so browser errors show the original file and line.
# Needs OPENLENS_SOURCEMAP_TOKEN (an OpenLens API token, write scope); without
# it, without a release (no SOURCE_COMMIT at build) or without an OpenLens host,
# nothing is sent. Runs in the background and never stops nginx from starting.
dir=${OPENLENS_SOURCEMAP_DIR:-/openlens-sourcemaps}
[ -n "$OPENLENS_SOURCEMAP_TOKEN" ] || exit 0
release=$(cat "$dir/RELEASE" 2>/dev/null)
host=${OPENLENS_HOST:-$(cat "$dir/HOST" 2>/dev/null)}
host=${host%/}
project=${OPENLENS_PROJECT:-journal}
[ -n "$release" ] && [ -n "$host" ] || exit 0

(
  stored=0
  total=0
  for map in "$dir"/*.js.map; do
    [ -e "$map" ] || continue
    total=$((total + 1))
    bundle=$(basename "$map" .map) # index-3f9a.js
    # The token goes through stdin (--config -), not the command line.
    if printf 'header = "Authorization: Bearer %s"\n' "$OPENLENS_SOURCEMAP_TOKEN" |
      curl --config - -fsS -o /dev/null --max-time 30 -X PUT \
        -H 'Content-Type: application/json' --data-binary "@$map" \
        "$host/api/projects/$project/sourcemaps/$release/$bundle"; then
      stored=$((stored + 1))
    else
      echo "[openlens] source map $bundle: upload failed" >&2
    fi
  done
  echo "[openlens] $stored/$total source maps uploaded for release $release"
) &
exit 0
