#!/usr/bin/env bash
set -euo pipefail

# 生产应用以 ecs-user 运行；发布、恢复和手工导入通常由 root 执行。
# 这里只处理应用明确使用的目录，避免对整个运行目录做宽泛 chown。
if [[ -n "${OI_MANAGER_ROOT:-}" ]]; then
  ROOT_DIR="$OI_MANAGER_ROOT"
elif [[ -d /data/oi-manager-response-refactor ]]; then
  ROOT_DIR=/data/oi-manager-response-refactor
else
  ROOT_DIR=/data/oi-manager
fi
SERVICE_USER="${OI_MANAGER_SERVICE_USER:-ecs-user}"
SERVICE_GROUP="${OI_MANAGER_SERVICE_GROUP:-ecs-user}"
TESTDATA_DIR="${TESTDATA_DIR:-${ROOT_DIR}/storage/testdata}"
UPLOADS_DIR="${UPLOADS_DIR:-${ROOT_DIR}/storage/uploads}"
STAGING_DIR="${TESTDATA_DIR}/.staging"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run as root (for example: sudo $0)." >&2
  exit 1
fi

getent passwd "$SERVICE_USER" >/dev/null || { echo "Unknown service user: $SERVICE_USER" >&2; exit 1; }
getent group "$SERVICE_GROUP" >/dev/null || { echo "Unknown service group: $SERVICE_GROUP" >&2; exit 1; }

for directory in "$TESTDATA_DIR" "$STAGING_DIR" "$UPLOADS_DIR"; do
  mkdir -p -- "$directory"
  chown "$SERVICE_USER:$SERVICE_GROUP" -- "$directory"
  chmod u+rwx,g+rwx,o-rwx -- "$directory"
done

echo "Prepared writable storage: testdata=$TESTDATA_DIR uploads=$UPLOADS_DIR"
