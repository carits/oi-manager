#!/usr/bin/env bash
# 仅配置已初始化的新主机，使用固定 IP 和独立 Certbot 运行时。
set -euo pipefail
source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
test "$(id -u)" = 0
cd /
certbot=/opt/oi-manager/runtime/certbot/bin/certbot
test -x "$certbot"
test -s /etc/nginx/sites-available/oi-manager
test -s /data/oi-manager/config/server.env
install -d -m 0755 /var/www/oi-manager-acme/.well-known/acme-challenge

# 初次安装的 Nginx 模板已放行 HTTP-01，签发不停止 Web/API 或 Judge。
"$certbot" certonly --webroot --webroot-path /var/www/oi-manager-acme \
  --ip-address 121.43.231.173 --cert-name oi-manager-ip \
  --preferred-profile shortlived --non-interactive --agree-tos --register-unsafely-without-email \
  --keep-until-expiring
test -s /etc/letsencrypt/live/oi-manager-ip/fullchain.pem
test -s /etc/letsencrypt/live/oi-manager-ip/privkey.pem

backup="/data/oi-manager/backups/nginx-before-public-ip-$(date -u +%Y%m%dT%H%M%SZ).conf"
test ! -e "$backup"
install -m 0600 /etc/nginx/sites-available/oi-manager "$backup"
install -m 0644 "$source_dir/nginx-main.conf" /etc/nginx/sites-available/oi-manager
if ! nginx -t; then
  install -m 0644 "$backup" /etc/nginx/sites-available/oi-manager
  exit 1
fi
if ! systemctl reload nginx; then
  install -m 0644 "$backup" /etc/nginx/sites-available/oi-manager
  nginx -t && systemctl reload nginx
  exit 1
fi

install -d -m 0755 /etc/letsencrypt/renewal-hooks/deploy
install -m 0750 "$source_dir/reload-nginx-after-ip-cert.sh" /etc/letsencrypt/renewal-hooks/deploy/oi-manager-nginx
for unit in oi-manager-ip-cert-renew.service oi-manager-ip-cert-renew.timer; do
  install -m 0644 "$source_dir/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl enable --now oi-manager-ip-cert-renew.timer
curl --fail --silent --resolve 121.43.231.173:443:127.0.0.1 https://121.43.231.173/api/health
