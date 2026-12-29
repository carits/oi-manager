#!/usr/bin/env bash
set -euo pipefail

API_ONLY=false
if [[ $# -eq 1 && "$1" == --api-only ]]; then
  API_ONLY=true
elif [[ $# -ne 0 ]]; then
  echo "用法: $0 [--api-only]" >&2
  exit 2
fi

ROOT_DIR="${OI_MANAGER_ROOT:-/data/oi-manager/governance}"
ACTIVE_FILE="${API_ACTIVE_UPSTREAM_FILE:-/data/oi-manager/config/api-active-upstream}"
AUDIT_FILE="$ROOT_DIR/.run/api-active-upstream"
LOCK_FILE="${API_PROMOTION_LOCK:-/run/lock/oi-manager-api-promote.lock}"

mkdir -p "$(dirname "$LOCK_FILE")" "$ROOT_DIR/.run"
exec 9>"$LOCK_FILE"
flock -n 9 || { echo "已有 API 发布正在进行" >&2; exit 1; }

CURRENT="$(tr -d '[:space:]' < "$ACTIVE_FILE" 2>/dev/null || true)"
[[ "$CURRENT" == "3302" || "$CURRENT" == "3303" ]] || CURRENT=3302
if [[ "$CURRENT" == "3302" ]]; then CANDIDATE=3303; else CANDIDATE=3302; fi

systemctl restart "oi-manager-server@${CANDIDATE}.service"

READY=""
for _ in {1..60}; do
  READY="$(curl --fail --silent --max-time 3 "http://127.0.0.1:${CANDIDATE}/api/readiness" 2>/dev/null || true)"
  if node -e 'const d=JSON.parse(process.argv[1]); if(d.status!=="ready"||d.runtime?.identityStatus!=="loaded"||d.runtime?.commit==null) process.exit(1)' "$READY" 2>/dev/null; then
    break
  fi
  sleep 1
done

node -e 'const d=JSON.parse(process.argv[1]); if(d.status!=="ready"||d.runtime?.identityStatus!=="loaded"||d.runtime?.commit==null) process.exit(1)' "$READY" || {
  echo "候选 API 未通过 readiness/运行身份检查，保持原槽 $CURRENT" >&2
  systemctl stop "oi-manager-server@${CANDIDATE}.service" || true
  exit 1
}

printf '%s\n' "$CANDIDATE" > "$ACTIVE_FILE.next"
chown oi-manager:oi-manager "$ACTIVE_FILE.next" 2>/dev/null || true
chmod 0644 "$ACTIVE_FILE.next"
mv -f "$ACTIVE_FILE.next" "$ACTIVE_FILE"

printf '%s\n' "$CANDIDATE" > "$AUDIT_FILE.next"
mv -f "$AUDIT_FILE.next" "$AUDIT_FILE"

ROUTER_READY="$(curl --fail --silent --max-time 5 http://127.0.0.1:3002/api/readiness 2>/dev/null || true)"
if ! node -e 'const d=JSON.parse(process.argv[1]), candidate=JSON.parse(process.argv[2]); if(d.status!=="ready"||d.runtime?.identityStatus!=="loaded"||d.runtime?.commit!==candidate.runtime.commit||d.runtime?.releaseId!==candidate.runtime.releaseId) process.exit(1)' "$ROUTER_READY" "$READY" 2>/dev/null; then
  printf '%s\n' "$CURRENT" > "$ACTIVE_FILE.next"
  mv -f "$ACTIVE_FILE.next" "$ACTIVE_FILE"
  printf '%s\n' "$CURRENT" > "$AUDIT_FILE.next"
  mv -f "$AUDIT_FILE.next" "$AUDIT_FILE"
  echo "Router 切流后 readiness 失败，已恢复 $CURRENT" >&2
  systemctl stop "oi-manager-server@${CANDIDATE}.service" || true
  exit 1
fi

if systemctl is-active --quiet "oi-manager-server@${CURRENT}.service"; then
  systemctl kill --signal=SIGUSR2 "oi-manager-server@${CURRENT}.service"
  for _ in {1..45}; do
    systemctl is-active --quiet "oi-manager-server@${CURRENT}.service" || break
    sleep 1
  done
  if systemctl is-active --quiet "oi-manager-server@${CURRENT}.service"; then
    systemctl stop "oi-manager-server@${CURRENT}.service"
  fi
fi
systemctl disable "oi-manager-server@${CURRENT}.service" 2>/dev/null || true

if [[ "$API_ONLY" == false ]] && systemctl cat oi-manager-worker.service >/dev/null 2>&1; then
  systemctl restart oi-manager-worker.service
  systemctl is-active --quiet oi-manager-worker.service
fi
if [[ "$API_ONLY" == false ]] && systemctl cat oi-manager-executor@.service >/dev/null 2>&1; then
  systemctl restart oi-manager-executor@1.service
  systemctl is-active --quiet oi-manager-executor@1.service
fi

FINAL_READY="$(curl --fail --silent --max-time 5 http://127.0.0.1:3002/api/readiness 2>/dev/null || true)"
node -e 'const d=JSON.parse(process.argv[1]); if(d.status!=="ready"||d.runtime?.identityStatus!=="loaded") process.exit(1)' "$FINAL_READY"

echo "API promoted atomically: ${CURRENT} -> ${CANDIDATE}"
