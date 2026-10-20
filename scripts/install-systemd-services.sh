#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="${OI_MANAGER_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
ROOT_DIR="$(realpath -e "$ROOT_DIR")"
[[ "$ROOT_DIR" =~ ^/(data|opt|srv)/[A-Za-z0-9/_-]+$ ]] || { echo "部署目录必须位于 /data、/opt 或 /srv 的独立项目目录" >&2; exit 1; }
export OI_MANAGER_ROOT="$ROOT_DIR"
UNIT_DIR="$ROOT_DIR/deploy/systemd"
DOMAIN="${OI_MANAGER_DOMAIN:-}"
while (($#)); do
  case "$1" in
    --domain) DOMAIN="${2:?请提供域名}"; shift 2 ;;
    *) echo "未知参数：$1" >&2; exit 2 ;;
  esac
done

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run as root (for example: sudo $0)." >&2
  exit 1
fi

# 在修改任何服务前校验域名，避免无效参数留下半安装状态。
if [[ -n "$DOMAIN" ]]; then
  DOMAIN="$(node --input-type=module -e 'const { normalizeDomain } = await import(process.argv[1]); console.log(normalizeDomain(process.argv[2]))' "$ROOT_DIR/scripts/configure-domain.mjs" "$DOMAIN")"
fi

UNIT_TMP="$(mktemp)"
trap 'rm -f "$UNIT_TMP"' EXIT
for unit in oi-manager-server.service oi-manager-server@.service oi-manager-api-router.service oi-manager-worker.service oi-manager-executor@.service oi-manager-web.service; do
  test -f "$UNIT_DIR/$unit" || { echo "Missing unit: $UNIT_DIR/$unit" >&2; exit 1; }
  sed "s|/data/oi-manager-response-refactor|$ROOT_DIR|g" "$UNIT_DIR/$unit" > "$UNIT_TMP"
  install -o root -g root -m 0644 "$UNIT_TMP" "/etc/systemd/system/$unit"
done

systemctl daemon-reload
systemctl enable oi-manager-api-router.service oi-manager-worker.service oi-manager-executor@1.service oi-manager-web.service

mkdir -p "$ROOT_DIR/.run"
ACTIVE_FILE="$ROOT_DIR/.run/api-active-upstream"
ACTIVE="$(cat "$ACTIVE_FILE" 2>/dev/null || true)"

if [[ "$ACTIVE" == "3302" || "$ACTIVE" == "3303" ]] && systemctl is-active --quiet oi-manager-api-router.service; then
  # Repeated installs must preserve the live slot. Restart the stable router so
  # its unit limits take effect, then let the normal blue/green promotion start
  # the opposite slot with the new template and drain the current one.
  systemctl restart oi-manager-api-router.service
  bash "$ROOT_DIR/scripts/promote-api.sh"
  ACTIVE="$(cat "$ACTIVE_FILE")"
else
  # First installation or repair from an invalid pointer starts the initial
  # blue slot before the stable router is exposed.
  ACTIVE=3302
  printf '%s\n' "$ACTIVE" > "$ACTIVE_FILE.next"
  chown ecs-user:ecs-user "$ACTIVE_FILE.next"
  mv -f "$ACTIVE_FILE.next" "$ACTIVE_FILE"
  systemctl restart "oi-manager-server@${ACTIVE}.service"
  systemctl enable "oi-manager-server@${ACTIVE}.service"
  for _ in {1..30}; do
    if curl --fail --silent "http://127.0.0.1:${ACTIVE}/api/readiness" >/dev/null; then break; fi
    sleep 1
  done
  curl --fail --silent "http://127.0.0.1:${ACTIVE}/api/readiness" >/dev/null
  systemctl restart oi-manager-api-router.service
  systemctl restart oi-manager-worker.service
  systemctl restart oi-manager-executor@1.service
fi

systemctl disable --now oi-manager-server.service 2>/dev/null || true
systemctl restart oi-manager-web.service
bash "$ROOT_DIR/scripts/install-operation-timers.sh"

if [[ -n "$DOMAIN" ]]; then
  node "$ROOT_DIR/scripts/configure-domain.mjs" --domain "$DOMAIN"
elif [[ -f /etc/oi-manager/domain.json ]]; then
  node "$ROOT_DIR/scripts/configure-domain.mjs"
fi

echo "Installed OI Manager systemd services; active API slot: ${ACTIVE}."
systemctl --no-pager --full status oi-manager-api-router.service "oi-manager-server@${ACTIVE}.service" oi-manager-worker.service oi-manager-executor@1.service oi-manager-web.service
