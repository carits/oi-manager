#!/usr/bin/env bash
# 由 Certbot 在签发或续期成功后调用，只处理本新环境的证书。
set -euo pipefail
[[ "${RENEWED_LINEAGE:-}" = /etc/letsencrypt/live/oi-manager-ip ]] || exit 0
/usr/sbin/nginx -t
/bin/systemctl reload nginx
