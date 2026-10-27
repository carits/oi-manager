#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

ROOT_DIR="${OI_MANAGER_ROOT:-/data/oi-manager-response-refactor}"
ENV_FILE="${PROBLEM_FILES_AUDIT_ENV_FILE:-$ROOT_DIR/apps/server/.env}"
STORAGE_ROOT="${PROBLEM_FILES_AUDIT_STORAGE_ROOT:-$ROOT_DIR/apps/server/uploads}"
REPORT_DIR="${PROBLEM_FILES_AUDIT_REPORT_DIR:-/data/backups/oi-manager/problem-files}"
ALERT_COMMAND="${PROBLEM_FILES_AUDIT_ALERT_COMMAND:-}"

[[ "$ENV_FILE" = /* && -f "$ENV_FILE" ]] || {
  echo "Problem file audit environment file is missing: $ENV_FILE" >&2
  exit 2
}
[[ "$STORAGE_ROOT" = /* && -d "$STORAGE_ROOT" ]] || {
  echo "Problem file audit storage root is missing: $STORAGE_ROOT" >&2
  exit 2
}
mkdir -p "$REPORT_DIR"
chmod 700 "$REPORT_DIR"
report="$REPORT_DIR/audit-$(date -u +%Y%m%dT%H%M%SZ).json"

set +e
node "$ROOT_DIR/scripts/audit-problem-files.mjs" "$ENV_FILE" "$report" "$STORAGE_ROOT"
status=$?
set -e

if [[ "$status" -eq 2 && -n "$ALERT_COMMAND" ]]; then
  MONITOR_STATUS=critical \
  MONITOR_MESSAGE="Problem attachment integrity audit found missing physical files; report=$report" \
  "$ALERT_COMMAND"
fi

exit "$status"

