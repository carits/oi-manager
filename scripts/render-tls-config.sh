#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEMPLATE="$ROOT_DIR/deploy/nginx/oi-manager-https.conf.template"
DOMAIN=""
CERTIFICATE=""
PRIVATE_KEY=""
OUTPUT=""
ACME_ROOT="/var/www/letsencrypt"
HSTS_MAX_AGE=300
MIN_VALID_SECONDS=2592000

usage() {
  cat <<'EOF'
用法：render-tls-config.sh --domain DOMAIN --certificate PATH --private-key PATH --output PATH [options]

选项：
  --acme-root PATH             域名验证目录（默认 /var/www/letsencrypt）
  --hsts-max-age SECONDS       HSTS 秒数（默认 300，不包含子域）
  --min-valid-seconds SECONDS  证书最低剩余秒数（默认 2592000）

校验域名、证书主机名、有效期和密钥后，原子生成 Nginx 配置；本工具不安装或重载 Nginx。
EOF
}

while (($#)); do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --certificate) CERTIFICATE="${2:-}"; shift 2 ;;
    --private-key) PRIVATE_KEY="${2:-}"; shift 2 ;;
    --output) OUTPUT="${2:-}"; shift 2 ;;
    --acme-root) ACME_ROOT="${2:-}"; shift 2 ;;
    --hsts-max-age) HSTS_MAX_AGE="${2:-}"; shift 2 ;;
    --min-valid-seconds) MIN_VALID_SECONDS="${2:-}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
done

[[ "$DOMAIN" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$ ]] || {
  echo "Invalid DNS hostname: $DOMAIN" >&2
  exit 2
}
[[ "$CERTIFICATE" = /* && -r "$CERTIFICATE" ]] || { echo "Certificate must be a readable absolute path" >&2; exit 2; }
[[ "$PRIVATE_KEY" = /* && -r "$PRIVATE_KEY" ]] || { echo "Private key must be a readable absolute path" >&2; exit 2; }
[[ "$OUTPUT" = /* ]] || { echo "Output must be an absolute path" >&2; exit 2; }
[[ "$ACME_ROOT" = /* ]] || { echo "ACME root must be an absolute path" >&2; exit 2; }

[[ "$HSTS_MAX_AGE" =~ ^[0-9]{1,8}$ && "$MIN_VALID_SECONDS" =~ ^[0-9]{1,8}$ ]] || { echo "证书或 HSTS 时间参数无效" >&2; exit 2; }
openssl x509 -in "$CERTIFICATE" -noout >/dev/null
openssl pkey -in "$PRIVATE_KEY" -pubout -outform DER 2>/dev/null | openssl dgst -sha256 >"${OUTPUT}.key.digest.tmp"
openssl x509 -in "$CERTIFICATE" -pubkey -noout | openssl pkey -pubin -outform DER 2>/dev/null | openssl dgst -sha256 >"${OUTPUT}.cert.digest.tmp"
trap 'rm -f "${OUTPUT}.tmp" "${OUTPUT}.key.digest.tmp" "${OUTPUT}.cert.digest.tmp"' EXIT
cmp -s "${OUTPUT}.key.digest.tmp" "${OUTPUT}.cert.digest.tmp" || { echo "Certificate and private key do not match" >&2; exit 2; }
openssl x509 -in "$CERTIFICATE" -checkend "$MIN_VALID_SECONDS" -noout >/dev/null || { echo "证书剩余有效期不足" >&2; exit 2; }

openssl x509 -in "$CERTIFICATE" -noout -checkhost "$DOMAIN" | grep -q "does match certificate" || {
  echo "证书未覆盖目标域名" >&2
  exit 2
}

escape_sed() { printf '%s' "$1" | sed 's/[&|]/\\&/g'; }
mkdir -p "$(dirname "$OUTPUT")"
sed \
  -e "s|__DOMAIN__|$(escape_sed "$DOMAIN")|g" \
  -e "s|__CERTIFICATE__|$(escape_sed "$CERTIFICATE")|g" \
  -e "s|__PRIVATE_KEY__|$(escape_sed "$PRIVATE_KEY")|g" \
  -e "s|__ACME_ROOT__|$(escape_sed "$ACME_ROOT")|g" \
  -e "s|__HSTS_MAX_AGE__|$HSTS_MAX_AGE|g" \
  "$TEMPLATE" >"${OUTPUT}.tmp"
chmod 0644 "${OUTPUT}.tmp"
mv -f "${OUTPUT}.tmp" "$OUTPUT"
echo "Rendered TLS configuration: $OUTPUT"
