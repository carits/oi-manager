#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${1:-/etc/oi-manager/ops-reporting-sync.env}"

if [[ "$(id -u)" -ne 0 ]]; then
  echo '必须以 root 安装运维配置同步器' >&2
  exit 1
fi
if [[ ! -f "$ENV_FILE" ]]; then
  echo "缺少同步器环境文件：$ENV_FILE" >&2
  exit 1
fi
if [[ ! -s /etc/oi-manager-ops-sync/sync.token ]]; then
  echo '缺少权限 600 的 /etc/oi-manager-ops-sync/sync.token' >&2
  exit 1
fi

install -d -o root -g root -m 0755 /etc/systemd/system /etc/oi-manager /var/lib/oi-manager-ops-sync
install -o root -g root -m 0644 "$ROOT_DIR/deploy/systemd/oi-manager-ops-agent-sync.service" /etc/systemd/system/oi-manager-ops-agent-sync.service
install -o root -g root -m 0644 "$ROOT_DIR/deploy/systemd/oi-manager-ops-agent-sync.timer" /etc/systemd/system/oi-manager-ops-agent-sync.timer
install -d -o root -g root -m 0755 /etc/systemd/system/oi-manager-ops-agent-sync.service.d
printf '[Service]\nExecStart=\nExecStart=%s %s/scripts/sync-ops-agent-config.mjs\n' \
  "${OI_MANAGER_NODE_BIN:-/usr/bin/node}" "$ROOT_DIR" \
  > /etc/systemd/system/oi-manager-ops-agent-sync.service.d/release.conf
chown root:root "$ENV_FILE"
chmod 600 "$ENV_FILE"
chmod 600 /etc/oi-manager-ops-sync/sync.token
systemctl daemon-reload
systemctl enable --now oi-manager-ops-agent-sync.timer
systemctl start oi-manager-ops-agent-sync.service
