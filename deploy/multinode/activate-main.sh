#!/usr/bin/env bash
# 仅用于本次新主机；配置与正式数据始终位于发布目录之外。
set -euo pipefail
test "$(id -u)" = 0
source_root=/data/oi-manager/source
release_id="${OI_RELEASE_ID:?必须指定已经验收的发布标识}"
[[ "$release_id" =~ ^[a-zA-Z0-9_-]+$ ]]
release=/data/oi-manager/releases/$release_id
test ! -e "$release"
test -s "$source_root/apps/server/dist/index.js"
test -s "$source_root/apps/web/.next-current/BUILD_ID"
install -d -m 0750 -o oi-manager -g oi-manager "$release"
tar -C "$source_root" --exclude=.git --exclude=.run --exclude=test-results --exclude=.env --exclude=.env.production -cf - . | tar -C "$release" -xf -
chown -R oi-manager:oi-manager "$release"
ln -s "$release" /data/oi-manager/current
printf '3302\n' >/data/oi-manager/config/api-active-upstream
chown oi-manager:oi-manager /data/oi-manager/config/api-active-upstream
for unit in oi-manager-server@.service oi-manager-api-router.service oi-manager-worker.service oi-manager-executor@.service oi-manager-web.service; do
  install -m 0644 "$source_root/deploy/multinode/$unit" "/etc/systemd/system/$unit"
done
if [[ ! -f /data/oi-manager/config/initial-admin.env ]]; then
  python3 - <<'PY'
import secrets, os
path='/data/oi-manager/config/initial-admin.env'
fd=os.open(path, os.O_CREAT|os.O_EXCL|os.O_WRONLY, 0o600)
with os.fdopen(fd,'w') as f:
    f.write('OI_INITIAL_ADMIN_USERNAME=admin\nOI_INITIAL_ADMIN_PASSWORD='+secrets.token_urlsafe(32)+'\n')
PY
  chown oi-manager:oi-manager /data/oi-manager/config/initial-admin.env
fi
export PATH=/opt/oi-manager/runtime/pnpm-package/node_modules/.bin:/opt/oi-manager/runtime/node/bin:$PATH
set -a
. /data/oi-manager/config/server.env
. /data/oi-manager/config/initial-admin.env
set +a
(cd "$source_root/apps/server" && pnpm exec tsx scripts/bootstrap-production-admin.ts --apply)
install -d -m 0700 /data/oi-manager/config/tls
openssl req -x509 -newkey rsa:3072 -sha256 -days 365 -nodes -keyout /data/oi-manager/config/tls/ip.key -out /data/oi-manager/config/tls/ip.crt -subj /CN=121.43.231.173 -addext subjectAltName=IP:121.43.231.173 2>/dev/null
chmod 0600 /data/oi-manager/config/tls/ip.key
install -d -m 0755 /var/www/oi-manager-acme/.well-known/acme-challenge
if [[ -s /etc/letsencrypt/live/oi-manager-ip/fullchain.pem ]]; then
  install -m 0644 "$source_root/deploy/multinode/nginx-main.conf" /etc/nginx/sites-available/oi-manager
else
  # 新机仅在签发前使用临时自签证书；随后必须完成公开 IP 证书配置。
  sed -e 's|/etc/letsencrypt/live/oi-manager-ip/fullchain.pem|/data/oi-manager/config/tls/ip.crt|' \
      -e 's|/etc/letsencrypt/live/oi-manager-ip/privkey.pem|/data/oi-manager/config/tls/ip.key|' \
      "$source_root/deploy/multinode/nginx-main.conf" >/etc/nginx/sites-available/oi-manager
  chmod 0644 /etc/nginx/sites-available/oi-manager
fi
if [[ -L /etc/nginx/sites-enabled/default ]]; then mv /etc/nginx/sites-enabled/default /data/oi-manager/backups/nginx-default-link; fi
ln -s /etc/nginx/sites-available/oi-manager /etc/nginx/sites-enabled/oi-manager
nginx -t
systemctl daemon-reload
systemctl enable --now oi-manager-server@3302 oi-manager-api-router oi-manager-worker oi-manager-executor@1 oi-manager-web
systemctl reload nginx
systemctl is-active oi-manager-server@3302 oi-manager-api-router oi-manager-worker oi-manager-executor@1 oi-manager-web
