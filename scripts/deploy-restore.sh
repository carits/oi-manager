#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

# 人工紧急恢复脚本：不做自动回滚，仅由管理员显式触发，将流量平滑切换回已保留的历史稳定 Release。
ROOT_DIR="${OI_MANAGER_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
RUNTIME_NODE_DIR="${OI_MANAGER_NODE_DIR:-/opt/oi-manager-ops/runtime/node-v24.21.0-linux-x64/bin}"
if [[ -z "${RUNTIME_USER:-}" ]]; then
  RUNTIME_USER="$(systemctl show -p User --value oi-manager-web@3000.service 2>/dev/null || true)"
  [[ -z "$RUNTIME_USER" ]] && RUNTIME_USER="$(systemctl show -p User --value oi-manager-web.service 2>/dev/null || true)"
  RUNTIME_USER="${RUNTIME_USER:-ecs-user}"
fi
if [[ -z "${RUNTIME_GROUP:-}" ]]; then
  RUNTIME_GROUP="$(id -gn "$RUNTIME_USER" 2>/dev/null || true)"
  RUNTIME_GROUP="${RUNTIME_GROUP:-$RUNTIME_USER}"
fi
export RUNTIME_USER RUNTIME_GROUP

if [[ -n "${OI_MANAGER_NODE_BIN:-}" ]]; then
  [[ -x "$OI_MANAGER_NODE_BIN" ]] || { echo "配置的 Node 路径不可执行：$OI_MANAGER_NODE_BIN" >&2; exit 1; }
else
  if [[ -x "$RUNTIME_NODE_DIR/node" ]]; then
    OI_MANAGER_NODE_BIN="$RUNTIME_NODE_DIR/node"
  else
    OI_MANAGER_NODE_BIN="$(command -v node || true)"
  fi
  [[ -n "$OI_MANAGER_NODE_BIN" && -x "$OI_MANAGER_NODE_BIN" ]] || { echo "找不到可执行的 Node" >&2; exit 1; }
  export OI_MANAGER_NODE_BIN
fi
export PATH="$(dirname "$OI_MANAGER_NODE_BIN"):$PATH"
export OI_MANAGER_ROOT="$ROOT_DIR"

source "$ROOT_DIR/scripts/lib/deploy-common.sh"
source "$ROOT_DIR/scripts/lib/deploy-artifacts.sh"
source "$ROOT_DIR/scripts/lib/deploy-health.sh"
source "$ROOT_DIR/scripts/lib/deploy-switch.sh"

usage() {
  cat <<'EOF'
用法：
  sudo pnpm deploy:restore -- --list
  sudo pnpm deploy:restore -- --release <Commit|Release目录名|previous> [--yes] [--restart-judge]

说明：
  --list               列出当前保留且可恢复的历史稳定 Release
  --release <目标>     指定要恢复的历史 Release（支持完整目录名、Commit 前缀/全量 SHA、或 previous）
  --yes                跳过交互确认，直接切流（用于紧急非交互 SSH）
  --restart-judge      恢复完成后同时重启本地 Judge 服务（默认不重启）
EOF
}

ACTION=""
TARGET_SPEC=""
AUTO_YES=false
RESTART_JUDGE=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --list) ACTION="list"; shift;;
    --release)
      [[ $# -ge 2 && -n "$2" ]] || deploy_fail "--release 需要指定历史版本 Commit 或目录名"
      ACTION="restore"
      TARGET_SPEC="$2"
      shift 2
      ;;
    --release=*)
      ACTION="restore"
      TARGET_SPEC="${1#*=}"
      [[ -n "$TARGET_SPEC" ]] || deploy_fail "--release 需要指定历史版本 Commit 或目录名"
      shift
      ;;
    --yes|-y) AUTO_YES=true; shift;;
    --restart-judge) RESTART_JUDGE=true; shift;;
    --help|-h) usage; exit 0;;
    *) deploy_fail "未知参数：$1（使用 --help 查看用法）";;
  esac
done

[[ -n "$ACTION" ]] || { usage; exit 1; }

RELEASE_BASE="$(realpath -m "$RELEASE_ROOT")"
DEPLOYMENTS_DIR="${OI_MANAGER_DEPLOYMENTS_DIR:-/var/lib/oi-manager-runtime/deployments}"

current_active_release() {
  local api_file="${API_ACTIVE_UPSTREAM_FILE:-/data/oi-manager/config/api-active-upstream}"
  local port=""
  [[ -f "$api_file" ]] && port="$(tr -d '[:space:]' < "$api_file" 2>/dev/null || true)"
  if [[ "$port" == 3302 || "$port" == 3303 ]] && [[ -L "/opt/oi-manager/slots/api-$port" ]]; then
    local server_dir
    server_dir="$(readlink -f "/opt/oi-manager/slots/api-$port" 2>/dev/null || true)"
    [[ -n "$server_dir" ]] && dirname "$(dirname "$server_dir")"
    return 0
  fi
  return 0
}

list_releases() {
  local active_rel
  active_rel="$(current_active_release)"
  node - "$RELEASE_BASE" "$DEPLOYMENTS_DIR" "$active_rel" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [base, deploymentsDir, activeRel] = process.argv.slice(2);
if (!fs.existsSync(base)) {
  console.log('尚无保留的 Release 目录。');
  process.exit(0);
}
const historyMap = new Map();
if (fs.existsSync(deploymentsDir)) {
  const files = fs.readdirSync(deploymentsDir).filter(name => /^\d{14}\.json$/.test(name)).sort().reverse();
  for (const file of files) {
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(deploymentsDir, file), 'utf8'));
      if (rec.status === 'succeeded' && typeof rec.release === 'string' && !historyMap.has(rec.release)) {
        historyMap.set(rec.release, rec);
      }
    } catch {}
  }
}
const dirs = fs.readdirSync(base, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== '.staging')
  .map(entry => path.join(base, entry.name))
  .sort()
  .reverse();

if (dirs.length === 0) {
  console.log('尚无保留的 Release 目录。');
  process.exit(0);
}
console.log('可恢复的 Release 列表（由新到旧）：');
for (const dir of dirs) {
  let commit = 'unknown';
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'apps/server/release-identity-api.json'), 'utf8'));
    commit = manifest.commit || commit;
  } catch {}
  const rec = historyMap.get(dir);
  const tag = dir === activeRel ? '[当前线上]' : rec ? '[稳定历史]' : '[已构建]';
  const when = rec?.completedAt || '时间未知';
  console.log(`  ${tag} ${path.basename(dir)}  commit=${commit.slice(0, 12)}  completedAt=${when}`);
}
NODE
}

if [[ "$ACTION" == "list" ]]; then
  list_releases
  exit 0
fi

[[ "$(id -u)" == 0 ]] || deploy_fail "紧急恢复必须使用 root（例如：sudo pnpm deploy:restore -- --release <commit>）"
for command in node curl systemctl flock; do deploy_require_command "$command"; done

if [[ -z "${OI_MANAGER_SERVER_ENV:-}" ]]; then
  if [[ -f /data/oi-manager/config/server.env ]]; then
    OI_MANAGER_SERVER_ENV=/data/oi-manager/config/server.env
  elif [[ -f /data/oi-manager-response-refactor/apps/server/.env ]]; then
    OI_MANAGER_SERVER_ENV=/data/oi-manager-response-refactor/apps/server/.env
  fi
fi
export OI_MANAGER_SERVER_ENV

if [[ -z "${API_ACTIVE_UPSTREAM_FILE:-}" ]]; then
  if [[ -f /data/oi-manager/config/api-active-upstream ]]; then
    API_ACTIVE_UPSTREAM_FILE=/data/oi-manager/config/api-active-upstream
  elif [[ -f /data/oi-manager-response-refactor/.run/api-active-upstream ]]; then
    API_ACTIVE_UPSTREAM_FILE=/data/oi-manager-response-refactor/.run/api-active-upstream
  fi
fi
export API_ACTIVE_UPSTREAM_FILE
export DEPLOY_RESTART_JUDGE="$RESTART_JUDGE"

LOCK_FILE=/run/lock/oi-manager-production-deploy.lock
mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || deploy_fail "已有发布或恢复正在执行"

ACTIVE_RELEASE="$(current_active_release)"
TARGET_RELEASE="$(node - "$RELEASE_BASE" "$DEPLOYMENTS_DIR" "$ACTIVE_RELEASE" "$TARGET_SPEC" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [base, deploymentsDir, activeRel, spec] = process.argv.slice(2);
const dirs = fs.readdirSync(base, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== '.staging')
  .map(entry => path.join(base, entry.name))
  .sort()
  .reverse();

if (spec === 'previous') {
  if (fs.existsSync(deploymentsDir)) {
    const files = fs.readdirSync(deploymentsDir).filter(name => /^\d{14}\.json$/.test(name)).sort().reverse();
    for (const file of files) {
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(deploymentsDir, file), 'utf8'));
        if (rec.status === 'succeeded' && typeof rec.release === 'string' && rec.release !== activeRel && fs.existsSync(rec.release)) {
          process.stdout.write(rec.release);
          process.exit(0);
        }
      } catch {}
    }
  }
  const fallback = dirs.find(dir => dir !== activeRel);
  if (fallback) {
    process.stdout.write(fallback);
    process.exit(0);
  }
  process.exit(2);
}

for (const dir of dirs) {
  const name = path.basename(dir);
  if (dir === spec || name === spec) {
    process.stdout.write(dir);
    process.exit(0);
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'apps/server/release-identity-api.json'), 'utf8'));
    if (typeof manifest.commit === 'string' && manifest.commit.startsWith(spec)) {
      process.stdout.write(dir);
      process.exit(0);
    }
  } catch {}
}
process.exit(2);
NODE
)" || deploy_fail "未找到匹配的历史 Release：$TARGET_SPEC（可先运行 --list 查看可恢复版本）"

TARGET_RELEASE="$(realpath -m "$TARGET_RELEASE")"
[[ "$TARGET_RELEASE" == "$RELEASE_BASE"/* && "$TARGET_RELEASE" != "$RELEASE_BASE/.staging" ]] || deploy_fail "目标 Release 路径越界：$TARGET_RELEASE"

deploy_log "开始校验目标历史 Release 完整性：$TARGET_RELEASE"
deploy_verify_release_integrity "$TARGET_RELEASE"

TARGET_COMMIT="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).commit' "$TARGET_RELEASE/apps/server/release-identity-api.json")"
for component in api worker executor web; do
  trusted="/etc/oi-manager/releases/$TARGET_COMMIT/$component.json"
  candidate="$TARGET_RELEASE/apps/server/release-identity-$component.json"
  [[ "$component" == web ]] && candidate="$TARGET_RELEASE/apps/web/release-identity-web.json"
  if [[ -f "$trusted" ]] && ! cmp -s "$trusted" "$candidate"; then
    deploy_fail "历史 Release 的 $component 清单与可信记录不一致，拒绝恢复"
  fi
done

STAMP="$(date +%Y%m%d%H%M%S)"
export STAMP
REQUIRE_CONFIRM=true
[[ "$AUTO_YES" == true ]] && REQUIRE_CONFIRM=false

deploy_log "目标历史 Release 完整性校验通过：commit=$TARGET_COMMIT release=$TARGET_RELEASE"
deploy_activate_release_blue_green "$TARGET_RELEASE" "$TARGET_COMMIT" "$REQUIRE_CONFIRM"

mkdir -p "$DEPLOYMENTS_DIR"
printf '{"schemaVersion":2,"action":"restore","status":"succeeded","commit":"%s","release":"%s","restoredFrom":"%s","apiActive":"%s","webActive":"%s","webMode":"%s","webBuildId":"%s","completedAt":"%s"}\n' \
  "$TARGET_COMMIT" "$TARGET_RELEASE" "$ACTIVE_RELEASE" "$DEPLOY_ACTIVATED_API_PORT" "$DEPLOY_ACTIVATED_WEB_PORT" "$DEPLOY_WEB_MODE" \
  "$(cat "$TARGET_RELEASE/apps/web/.next-current/BUILD_ID")" "$(date --iso-8601=seconds)" \
  > "$DEPLOYMENTS_DIR/$STAMP.json"

deploy_log "紧急恢复完成：$TARGET_RELEASE（commit=$TARGET_COMMIT, API=$DEPLOY_ACTIVATED_API_PORT, Web=$DEPLOY_ACTIVATED_WEB_PORT [$DEPLOY_WEB_MODE]）"
