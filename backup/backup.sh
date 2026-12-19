#!/bin/sh
# Backs up the journal database: once at start, then every night at BACKUP_HOUR (local TZ).
# - pg_dump custom format (compressed), checked with pg_restore --list before it counts
# - the last BACKUP_KEEP_LOCAL dumps kept in /backups (a volume)
# - copied to S3 when BACKUP_S3_SECRET is set; remote dumps older than BACKUP_KEEP_DAYS deleted
# Restore: pg_restore --clean --if-exists -d journal <dump> (see CLAUDE.md, "Database backups").
set -eu

: "${PGHOST:=db}" "${PGUSER:=postgres}" "${PGDATABASE:=journal}"
# The app's own connection string wins over the PG* defaults: POSTGRES_DB is not necessarily the
# database the app uses (in prod it named an empty one, and every dump was 1 KB of nothing).
DB="${BACKUP_DATABASE_URL:-}"
# Runs a libpq tool against that database (quoted: the URL may hold ?, & or %).
on_db() { if [ -n "$DB" ]; then "$@" --dbname="$DB"; else "$@"; fi; }
: "${BACKUP_HOUR:=3}" "${BACKUP_KEEP_LOCAL:=14}" "${BACKUP_KEEP_DAYS:=30}"
: "${BACKUP_S3_PREFIX:=journal}"
export PGHOST PGUSER PGDATABASE
DIR=/backups
mkdir -p "$DIR"

log() { echo "[backup] $(date '+%Y-%m-%d %H:%M:%S') $*"; }

s3_enabled() { [ -n "${BACKUP_S3_SECRET:-}" ] && [ -n "${BACKUP_S3_KEY:-}" ] && [ -n "${BACKUP_S3_BUCKET:-}" ]; }

if s3_enabled; then
  # rclone remote "s3", configured from the environment only (nothing written to disk).
  export RCLONE_CONFIG_S3_TYPE=s3
  export RCLONE_CONFIG_S3_PROVIDER="${BACKUP_S3_PROVIDER:-Other}"
  export RCLONE_CONFIG_S3_ENDPOINT="${BACKUP_S3_ENDPOINT:-}"
  export RCLONE_CONFIG_S3_REGION="${BACKUP_S3_REGION:-}"
  export RCLONE_CONFIG_S3_ACCESS_KEY_ID="$BACKUP_S3_KEY"
  export RCLONE_CONFIG_S3_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET"
  export RCLONE_CONFIG_S3_FORCE_PATH_STYLE=true
fi

backup() {
  until on_db pg_isready -q; do log "waiting for the database"; sleep 10; done
  name="journal-$(date '+%Y%m%d-%H%M%S').dump"
  tmp="$DIR/.$name.partial"
  if ! on_db pg_dump --format=custom --compress=9 --file="$tmp"; then
    log "ERROR pg_dump failed"; rm -f "$tmp"; return 1
  fi
  if ! pg_restore --list "$tmp" > /dev/null; then
    log "ERROR dump unreadable, discarded"; rm -f "$tmp"; return 1
  fi
  # A dump of the wrong database is valid but useless: require the entries table's data.
  if ! pg_restore --list "$tmp" | grep -q "TABLE DATA public entries "; then
    log "ERROR dump has no entries table data: wrong database? discarded"; rm -f "$tmp"; return 1
  fi
  mv "$tmp" "$DIR/$name"
  entries=$(on_db psql -At -c "select count(*) from entries" 2>/dev/null || echo "?")
  log "OK $name ($(du -h "$DIR/$name" | cut -f1), $entries entries)"

  # Local retention: newest first, drop the rest.
  # shellcheck disable=SC2012 # our own file names, no spaces
  ls -1t "$DIR"/journal-*.dump 2>/dev/null | tail -n +"$((BACKUP_KEEP_LOCAL + 1))" | xargs -r rm -f

  if s3_enabled; then
    if rclone copyto "$DIR/$name" "s3:$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX/$name" --s3-no-check-bucket; then
      log "OK uploaded to s3://$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX/$name"
      rclone delete "s3:$BACKUP_S3_BUCKET/$BACKUP_S3_PREFIX" --min-age "${BACKUP_KEEP_DAYS}d" --include 'journal-*.dump' \
        || log "WARN remote retention cleanup failed"
    else
      log "ERROR upload to S3 failed (the local dump is kept)"
    fi
  else
    log "WARN BACKUP_S3_SECRET not set: local copy only, NOT off the server"
  fi
}

# Seconds until the next BACKUP_HOUR:00 (local time).
# Falls back to 24h if `date -d` cannot parse (it should: busybox accepts this format).
seconds_until_next_run() {
  now=$(date +%s)
  if ! next=$(date -d "$(date '+%Y-%m-%d') $(printf '%02d' "$BACKUP_HOUR"):00:00" +%s 2>/dev/null); then
    echo 86400; return
  fi
  if [ "$next" -le "$now" ]; then next=$((next + 86400)); fi
  echo $((next - now))
}

backup || true
while true; do
  wait_s=$(seconds_until_next_run)
  log "next backup in ${wait_s}s"
  sleep "$wait_s"
  backup || true
done
