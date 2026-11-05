#!/usr/bin/env bash
set -Eeuo pipefail
deploy_readiness() {
  local url="$1" expected="$2" body
  body="$(curl --fail --silent --max-time 5 "$url")" || return 1
  node -e 'const d=JSON.parse(process.argv[1]); if(d.status!=="ready"||d.runtime?.identityStatus!=="loaded"||d.runtime?.commit!==process.argv[2]) process.exit(1)' "$body" "$expected"
}
deploy_require_ready() {
  local url="$1" body
  body="$(curl --fail --silent --max-time 5 "$url")" || return 1
  node -e 'const d=JSON.parse(process.argv[1]); if(d.status!=="ready"||d.runtime?.identityStatus!=="loaded") process.exit(1)' "$body"
}
deploy_wait_readiness() {
  local url="$1" expected="$2"
  for _ in $(seq 1 60); do deploy_readiness "$url" "$expected" && return 0; sleep 1; done
  return 1
}
deploy_web_health() { local base="$1"; for _ in $(seq 1 30); do curl --fail --silent --max-time 8 "$base/login" >/dev/null && return 0; sleep 1; done; return 1; }
