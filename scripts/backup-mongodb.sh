#!/usr/bin/env bash

# Create, verify, list and deliberately restore encrypted-credential-safe
# MongoDB archives for OmniFM. Connection credentials are passed through a
# private MongoDB tools config file so they never appear in the process list.
set -euo pipefail
umask 077

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${OMNIFM_BACKEND_ENV:-$APP_DIR/backend/.env}"
BACKUP_DIR="${OMNIFM_MONGO_BACKUP_DIR:-$APP_DIR/.update-backups/mongodb}"
MODE="${1:-create}"
TOOLS_CONFIG=""
# Units of this checkout: omnifm-* in production, omnifm-staging-* on staging.
# shellcheck disable=SC2034  # read by instance-env.sh
ROOT="$APP_DIR"
# shellcheck source=scripts/instance-env.sh
. "$APP_DIR/scripts/instance-env.sh"
# A backup waits this long for a running backup or restore (seconds).
LOCK_WAIT_SECONDS=1800

fatal() {
  echo "[ERROR] $*" >&2
  exit 1
}

cleanup() {
  if [[ -n "$TOOLS_CONFIG" && -f "$TOOLS_CONFIG" ]]; then
    rm -f -- "$TOOLS_CONFIG"
  fi
}
trap cleanup EXIT

read_env_value() {
  local key="$1" line value
  line="$(grep -m1 -E "^${key}=" "$ENV_FILE" 2>/dev/null || true)"
  value="${line#*=}"
  if [[ "$value" == \"*\" && "$value" == *\" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "$value"
}

load_config() {
  [[ -f "$ENV_FILE" ]] || fatal "Backend configuration is missing: $ENV_FILE"

  MONGO_URL="$(read_env_value MONGO_URL)"
  DB_NAME="$(read_env_value DB_NAME)"
  [[ -n "$MONGO_URL" ]] || fatal "MONGO_URL is missing in $ENV_FILE"
  [[ "$MONGO_URL" != *[[:cntrl:]]* ]] || fatal "MONGO_URL contains control characters."
  [[ -n "$DB_NAME" ]] || fatal "DB_NAME is missing in $ENV_FILE"
  [[ "$DB_NAME" =~ ^[A-Za-z0-9._-]+$ ]] || fatal "DB_NAME contains unsupported characters."

  mkdir -p "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR" 2>/dev/null || true
  if [[ -n "$TOOLS_CONFIG" && -f "$TOOLS_CONFIG" ]]; then
    rm -f -- "$TOOLS_CONFIG"
  fi
  TOOLS_CONFIG="$(mktemp "$BACKUP_DIR/.mongo-tools.XXXXXX.yml")"
  # A YAML string in double quotes, backslash and quote escaped; control
  # characters, the only other thing YAML would need escaped, are refused above.
  # Builtins and stdin only, so the password never shows in a process list.
  printf 'uri: "%s"\n' "$(printf '%s' "$MONGO_URL" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')" > "$TOOLS_CONFIG"
  chmod 600 "$TOOLS_CONFIG"
}

require_backup_tools() {
  command -v mongodump >/dev/null 2>&1 || fatal "mongodump is required (package: mongodb-database-tools)."
  command -v gzip >/dev/null 2>&1 || fatal "gzip is required for MongoDB backup verification."
}

require_restore_tools() {
  command -v mongorestore >/dev/null 2>&1 || fatal "mongorestore is required (package: mongodb-database-tools)."
}

archive_name() {
  printf 'mongodb-%s-%s-%s.archive.gz' "$DB_NAME" "$(date -u +%Y%m%dT%H%M%SZ)" "${BASHPID:-$$}"
}

verify_backup() {
  local archive="$1" checksum_file
  [[ -f "$archive" ]] || fatal "MongoDB backup archive not found: $archive"
  [[ -s "$archive" ]] || fatal "MongoDB backup archive is empty: $archive"
  command -v gzip >/dev/null 2>&1 || fatal "gzip is required for MongoDB backup verification."
  gzip -t -- "$archive" || fatal "MongoDB backup archive is corrupt: $archive"

  checksum_file="${archive}.sha256"
  if [[ -f "$checksum_file" ]]; then
    command -v sha256sum >/dev/null 2>&1 || fatal "sha256sum is required to verify $checksum_file"
    (
      cd "$(dirname "$archive")"
      sha256sum -c "$(basename "$checksum_file")" >/dev/null
    ) || fatal "MongoDB backup checksum does not match: $archive"
  fi
  echo "[OK] MongoDB backup verified: $archive"
}

create_backup() {
  local archive temp_archive checksum_file dump_log
  load_config
  require_backup_tools

  archive="$BACKUP_DIR/$(archive_name)"
  temp_archive="${archive}.tmp"
  checksum_file="${archive}.sha256"
  # mongodump reports "done dumping <db>.<collection> (<n> documents)" per
  # collection. The log stays next to the archive: the monthly restore check
  # (scripts/verify-mongo-backup.mjs) compares a restored copy against it.
  dump_log="${archive}.log"
  rm -f -- "$temp_archive"

  if ! mongodump \
    --config="$TOOLS_CONFIG" \
    --db="$DB_NAME" \
    --archive="$temp_archive" \
    --gzip 2> "$dump_log"; then
    cat -- "$dump_log" >&2
    rm -f -- "$temp_archive" "$dump_log"
    fatal "mongodump failed."
  fi
  chmod 600 "$temp_archive" "$dump_log"
  gzip -t -- "$temp_archive" || fatal "mongodump created an invalid compressed archive."
  mv -- "$temp_archive" "$archive"
  chmod 600 "$archive"

  if command -v sha256sum >/dev/null 2>&1; then
    (
      cd "$BACKUP_DIR"
      sha256sum "$(basename "$archive")" > "$(basename "$checksum_file")"
    )
    chmod 600 "$checksum_file"
  fi

  echo "[OK] MongoDB backup created: $archive"
}

list_backups() {
  local archive
  if [[ ! -d "$BACKUP_DIR" ]]; then
    echo "No MongoDB backups found."
    return 0
  fi
  for archive in "$BACKUP_DIR"/mongodb-*.archive.gz; do
    [[ -f "$archive" ]] || continue
    printf '%s\n' "$archive"
  done | sort
}

ensure_omnifm_stopped() {
  local pid_file pid
  for pid_file in "$APP_DIR/run/backend.pid" "$APP_DIR/run/frontend.pid" "$APP_DIR/run/bot.pid"; do
    [[ -f "$pid_file" ]] || continue
    pid="$(cat "$pid_file" 2>/dev/null || true)"
    if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
      fatal "Stop OmniFM first with ./stop.sh before restoring MongoDB."
    fi
  done

  # The systemd services write no PID files (#524). Restart=always units sit
  # in activating between two starts, the oneshot backup is activating for as
  # long as it runs: every state but inactive/failed still uses the database.
  command -v systemctl >/dev/null 2>&1 || return 0
  local unit
  for unit in "$UNIT_PREFIX-backend" "$UNIT_PREFIX-bot" "$UNIT_PREFIX-frontend"; do
    if unit_busy "$unit"; then
      fatal "systemd unit $unit is $UNIT_STATE. Stop OmniFM first with ./stop.sh before restoring MongoDB."
    fi
  done
  if unit_busy "$UNIT_PREFIX-backup"; then
    fatal "The nightly backup ($UNIT_PREFIX-backup) is running. Restore once it has finished (systemctl status $UNIT_PREFIX-backup)."
  fi
}

unit_busy() {
  UNIT_STATE="$(systemctl is-active "$1.service" 2>/dev/null || true)"
  case "$UNIT_STATE" in
    active|activating|deactivating|reloading|refreshing) return 0 ;;
  esac
  return 1
}

# Backups and restores of this database exclude each other through one lock
# file (#524); the timer may fire during a restore, its backup then waits.
# flock comes with util-linux on every systemd server. Without it (macOS, Git
# Bash) there is no omnifm-backup.timer either: warn and go on.
acquire_backup_lock() { # restore: fail at once; create: wait
  local lock="$BACKUP_DIR/.backup.lock"
  if ! command -v flock >/dev/null 2>&1; then
    echo "[WARN] flock is not installed; backups and restores are not locked against each other." >&2
    return 0
  fi
  # Readable for everyone: a backup run once as root must not lock the
  # service user out (umask 077 would create the file 600). flock works on a
  # read-only descriptor.
  : >> "$lock" 2>/dev/null || true
  chmod 644 "$lock" 2>/dev/null || true
  exec 9< "$lock" || fatal "Cannot open the backup lock file $lock (owner: another user?)."
  flock -n 9 && return 0
  [[ "$1" == "create" ]] \
    || fatal "Another MongoDB backup or restore is running ($lock). Try again once it has finished."
  echo "[INFO] Waiting up to $((LOCK_WAIT_SECONDS / 60)) minutes for a running MongoDB backup or restore ..."
  flock -w "$LOCK_WAIT_SECONDS" 9 \
    || fatal "A MongoDB backup or restore still holds $lock after $((LOCK_WAIT_SECONDS / 60)) minutes."
}

restore_backup() {
  local archive="${2:-}" force="${3:-}"
  [[ -n "$archive" && "$force" == "--force" ]] \
    || fatal "Usage: $0 restore <mongodb-archive.gz> --force"
  # Lock first: no backup can start between the checks and mongorestore.
  load_config
  acquire_backup_lock restore
  ensure_omnifm_stopped
  require_backup_tools
  require_restore_tools
  verify_backup "$archive"

  echo "[INFO] Creating a safety backup of the current database before restore."
  create_backup
  mongorestore \
    --config="$TOOLS_CONFIG" \
    --archive="$archive" \
    --gzip \
    --nsInclude="${DB_NAME}.*" \
    --drop \
    --stopOnError
  echo "[OK] MongoDB database $DB_NAME restored from: $archive"
  echo "[INFO] Start OmniFM with: ./start.sh"
}

case "$MODE" in
  create|backup)
    mkdir -p "$BACKUP_DIR"
    acquire_backup_lock create
    create_backup
    ;;
  verify)
    [[ -n "${2:-}" ]] || fatal "Usage: $0 verify <mongodb-archive.gz>"
    verify_backup "$2"
    ;;
  list)
    list_backups
    ;;
  restore)
    restore_backup "$@"
    ;;
  -h|--help|help)
    cat <<'EOF'
Usage:
  bash ./scripts/backup-mongodb.sh create
  bash ./scripts/backup-mongodb.sh list
  bash ./scripts/backup-mongodb.sh verify <mongodb-archive.gz>
  bash ./scripts/backup-mongodb.sh restore <mongodb-archive.gz> --force

Restore requires stopped OmniFM processes (PID files and the systemd units),
no running nightly backup and no other backup or restore (lock file
.backup.lock in the backup directory; a backup waits up to 30 minutes for it).
It verifies the selected archive and creates a second safety backup of the
current database before replacing data.
This script deletes no backup; the nightly omnifm-backup.timer thins them out
(scripts/rotate-backups.mjs: 14 days, 8 weeks, 6 months).
EOF
    ;;
  *)
    fatal "Unknown mode: $MODE"
    ;;
esac
