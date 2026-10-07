#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [[ "${INCIDENT_VERIFY_FIXTURE:-0}" != 1 ]]; then
  exec node "$ROOT_DIR/scripts/tests/run-main-operations-fixture.mjs" "$0"
fi
TEST_ROOT="$(mktemp -d)"
trap 'rm -rf -- "$TEST_ROOT"' EXIT INT TERM
mkdir -p "$TEST_ROOT/spool"
touch "$TEST_ROOT/spool/incident-20200101T000000Z-old.tar.gz" "$TEST_ROOT/spool/incident-20200101T000000Z-old.tar.gz.sha256"
touch -d '100 days ago' "$TEST_ROOT/spool/incident-20200101T000000Z-old.tar.gz" "$TEST_ROOT/spool/incident-20200101T000000Z-old.tar.gz.sha256"

INCIDENT_EVIDENCE_DIR="$TEST_ROOT/spool" \
INCIDENT_EVIDENCE_LOCK_FILE="$TEST_ROOT/incident.lock" \
INCIDENT_SINCE_HOURS=1 \
INCIDENT_REASON='verification capture' \
  "$ROOT_DIR/scripts/capture-incident-evidence.sh"

[[ ! -e "$TEST_ROOT/spool/incident-20200101T000000Z-old.tar.gz" ]]
[[ ! -e "$TEST_ROOT/spool/incident-20200101T000000Z-old.tar.gz.sha256" ]]

archive="$(find "$TEST_ROOT/spool" -maxdepth 1 -type f -name 'incident-*.tar.gz' -print -quit)"
[[ -n "$archive" && -s "$archive" ]]
(cd "$(dirname "$archive")" && sha256sum -c "$(basename "$archive").sha256")
[[ "$(stat -c '%a' "$archive")" == 600 ]]

tar -tzf "$archive" > "$TEST_ROOT/list.txt"
for required in \
  ./manifest.txt \
  ./evidence.sha256 \
  ./application/readiness.json \
  ./application/projection.json \
  ./application/operational-state.json \
  ./application/api-metrics.json \
  ./application/judge-cluster.json \
  ./backups/restore-verification.json \
  ./backups/asset-inventory.txt \
  ./backups/asset-restore-verification.json \
  ./security/runtime-audit.json \
  ./security/network-exposure.json \
  ./security/security-baseline.json \
  ./security/runtime-limits.json \
  ./application/slo.json \
  ./services/oi-manager-worker.service.state \
  ./services/oi-manager-executor@1.service.state \
  ./docker/oi-postgres.state; do
  grep -Fxq "$required" "$TEST_ROOT/list.txt"
done

if grep -E '(oi-manager-judge|oi-judge|judge-metrics)' "$TEST_ROOT/list.txt"; then
  echo 'Main evidence contains Judge-local diagnostics' >&2
  exit 1
fi

if grep -Ei '(^|/)(\.env|.*cookie.*|.*secret.*|.*token.*|id_rsa|id_ed25519)(/|$)' "$TEST_ROOT/list.txt"; then
  echo 'Incident evidence archive contains a forbidden secret-bearing path' >&2
  exit 1
fi

mkdir -p "$TEST_ROOT/extracted"
tar -xzf "$archive" -C "$TEST_ROOT/extracted"
(cd "$TEST_ROOT/extracted" && sha256sum -c evidence.sha256 >/dev/null)
node - "$TEST_ROOT/extracted/application/judge-cluster.json" <<'NODE'
const fs = require('node:fs')
const snapshot = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw new Error('Logical cluster snapshot must be a JSON object')
NODE

echo 'Incident evidence verification passed: required diagnostics, checksums and secret-path exclusion'
