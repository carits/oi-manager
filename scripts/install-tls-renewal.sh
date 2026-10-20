#!/usr/bin/env bash
set -Eeuo pipefail
if [[ "$(id -u)" -ne 0 ]]; then
  echo "请使用 root 或 sudo 运行此脚本。" >&2
  exit 1
fi
command -v certbot >/dev/null 2>&1 || {
  echo "未检测到 certbot。请先安装发行版 certbot，再运行本脚本。" >&2
  exit 1
}
ACME_ROOT="${ACME_ROOT:-/var/www/letsencrypt}"
HOOK="/etc/letsencrypt/renewal-hooks/deploy/oi-manager-nginx-reload.sh"
install -d -o root -g root -m 0755 "${ACME_ROOT}/.well-known/acme-challenge"
install -d -o root -g root -m 0755 "$(dirname "${HOOK}")"
cat > "${HOOK}" <<'HOOK'
#!/bin/sh
set -eu
/usr/sbin/nginx -t
/bin/systemctl reload nginx
HOOK
chown root:root "${HOOK}"
chmod 0755 "${HOOK}"
RENEWAL_TIMER=""
for candidate in certbot.timer certbot-renew.timer; do
  if systemctl cat "$candidate" >/dev/null 2>&1; then RENEWAL_TIMER="$candidate"; break; fi
done
[[ -n "$RENEWAL_TIMER" ]] || { echo "未发现发行版证书续期定时器" >&2; exit 1; }
systemctl enable --now "$RENEWAL_TIMER"
systemctl is-enabled --quiet "$RENEWAL_TIMER"
systemctl is-active --quiet "$RENEWAL_TIMER"
echo "证书续期定时器已启用，部署钩子已安装：${HOOK}"
certbot certificates
