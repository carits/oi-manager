#!/usr/bin/env bash
set -Eeuo pipefail
# 制品必须可由受限服务账号读取；备份与凭据另行显式限制权限。
umask 022
ROOT_DIR="${OI_MANAGER_ROOT:-/data/oi-manager/governance}"
RUNTIME_NODE_DIR="${OI_MANAGER_NODE_DIR:-/opt/oi-manager-ops/runtime/node-v24.21.0-linux-x64/bin}"
# BOE uses the systemd service account and runtime tree; discover them when the
# caller does not provide an override so the single production entry point is
# sufficient on a fresh host.
if [[ -z "${RUNTIME_USER:-}" ]]; then
  RUNTIME_USER="$(systemctl show -p User --value oi-manager-web.service 2>/dev/null || true)"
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
source "$ROOT_DIR/scripts/lib/deploy-prisma.sh"
source "$ROOT_DIR/scripts/lib/deploy-artifacts.sh"
source "$ROOT_DIR/scripts/lib/deploy-health.sh"
source "$ROOT_DIR/scripts/lib/deploy-cleanup.sh"
[[ "$(id -u)" == 0 ]] || deploy_fail "生产发布必须使用 root"
[[ "$ROOT_DIR" == /data/oi-manager/* ]] || deploy_fail "拒绝使用非生产目录"
for command in git pnpm node curl rsync systemctl flock; do deploy_require_command "$command"; done
if [[ -n "${OI_MANAGER_DB_CONTAINER:-}" ]]; then
  deploy_require_command docker
  [[ "$OI_MANAGER_DB_CONTAINER" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || deploy_fail "非法数据库容器名称"
  [[ "$(docker inspect -f '{{.State.Running}}' "$OI_MANAGER_DB_CONTAINER")" == true ]] || deploy_fail "数据库容器未运行"
else
  for command in pg_dump pg_restore psql; do deploy_require_command "$command"; done
fi
DRY_RUN=false
CLEANUP=false
for arg in "$@"; do
  case "$arg" in --dry-run) DRY_RUN=true;; --cleanup) CLEANUP=true;; *) deploy_fail "未知参数：$arg";; esac
done
export DEPLOY_DRY_RUN="$DRY_RUN"
LOCK_FILE=/run/lock/oi-manager-production-deploy.lock
mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || deploy_fail "已有发布正在执行"
cd "$ROOT_DIR"
[[ "$(git branch --show-current)" == main ]] || deploy_fail "当前分支不是 main"
[[ -z "$(git status --porcelain --untracked-files=normal)" ]] || deploy_fail "工作区不干净"
COMMIT="$(git rev-parse HEAD)"
SHORT_COMMIT="$(printf '%.12s' "$COMMIT")"
STAMP="$(date +%Y%m%d%H%M%S)"
RELEASE="/opt/oi-manager/releases/main-$SHORT_COMMIT-$STAMP"
mkdir -p /opt/oi-manager/releases/.staging
deploy_log "发布开始：commit=$COMMIT dry-run=$DRY_RUN"
if [[ "$DRY_RUN" != true ]]; then
  # 新候选工作树需要先安装依赖，再调用 Prisma CLI。
  pnpm install --frozen-lockfile --prefer-offline
fi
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
API_ACTIVE_FILE="${API_ACTIVE_UPSTREAM_FILE:-/data/oi-manager/config/api-active-upstream}"
if [[ "$DRY_RUN" != true ]]; then
  CURRENT="$(tr -d '[:space:]' < "$API_ACTIVE_FILE" 2>/dev/null || true)"
  [[ "$CURRENT" == 3302 || "$CURRENT" == 3303 ]] || deploy_fail "API 活动槽位无效；拒绝在未确认拓扑时发布"
  systemctl is-active --quiet "oi-manager-server@$CURRENT.service" || deploy_fail "活动 API 槽位未运行；请先恢复服务或使用 --dry-run"
  deploy_require_ready "http://127.0.0.1:$CURRENT/api/readiness" || deploy_fail "活动 API 未 ready；拒绝在未确认拓扑时发布"
  systemctl is-active --quiet oi-manager-api-router.service || deploy_fail "API Router 未运行；拒绝在未确认拓扑时发布"
  deploy_require_ready http://127.0.0.1:3002/api/readiness || deploy_fail "API Router 未 ready；拒绝在未确认拓扑时发布"
fi
deploy_prisma_backup
# 先构建再执行已验证的迁移，避免构建失败时旧服务面对已移除字段。
deploy_build_artifacts
deploy_prisma_migrate
deploy_stage_release "$RELEASE"
if [[ "$DRY_RUN" != true ]]; then
  SERVER_INPUTS=(apps/server/dist packages/contracts/dist packages/shared/dist packages/judge-protocol/dist apps/server/prisma/schema.prisma pnpm-lock.yaml)
  for component in api worker executor; do
    case "$component" in api) entry=apps/server/dist/index.js;; worker) entry=apps/server/dist/background-worker.js;; executor) entry=apps/server/dist/background-executor.js;; esac
    node scripts/create-runtime-manifest.mjs "$component" "$entry" "$RELEASE/apps/server/release-identity-$component.json" "${SERVER_INPUTS[@]}"
  done
  deploy_atomic_symlink "$ROOT_DIR/apps/web/.next-candidate" "$ROOT_DIR/apps/web/.next-current"
  node scripts/create-runtime-manifest.mjs web apps/web/node_modules/next/dist/bin/next "$RELEASE/apps/web/release-identity-web.json" apps/web/.next-current apps/web/next.config.js pnpm-lock.yaml
  # Fail before changing any slot or systemd unit when this commit already has
  # a different artifact manifest. This prevents a partial deployment where
  # API/worker are switched but Web identity installation aborts later.
  for component in api worker executor web; do
    trusted="/etc/oi-manager/releases/$COMMIT/$component.json"
    candidate="$RELEASE/apps/server/release-identity-$component.json"
    [[ "$component" == web ]] && candidate="$RELEASE/apps/web/release-identity-web.json"
    if [[ -f "$trusted" ]] && ! cmp -s "$trusted" "$candidate"; then
      deploy_fail "该提交已有不同的 $component 制品清单；拒绝在切流后失败"
    fi
  done
fi
if [[ "$DRY_RUN" == true ]]; then
  deploy_cleanup_old_artifacts "$RELEASE"
  deploy_log "演练完成：未迁移、未重启、未切流、未删除"
  exit 0
fi
CURRENT="$(tr -d '[:space:]' < "$API_ACTIVE_FILE" 2>/dev/null || true)"
[[ "$CURRENT" == 3302 || "$CURRENT" == 3303 ]] || deploy_fail "API 活动槽位无效"
if [[ "$CURRENT" == 3302 ]]; then CANDIDATE=3303; else CANDIDATE=3302; fi
API_SLOT="/opt/oi-manager/slots/api-$CANDIDATE"
mkdir -p /opt/oi-manager/slots
CONFIG_BACKUP="/var/lib/oi-manager-runtime/deployments/$STAMP-config"
mkdir -p "$CONFIG_BACKUP"
deploy_backup_optional_config /etc/systemd/system/oi-manager-web.service.d/runtime-identity.conf "$CONFIG_BACKUP/web-runtime.conf"
OLD_API_TARGET="$(readlink -f "$API_SLOT" 2>/dev/null || true)"
OLD_ROUTER_TARGET="$(readlink -f /opt/oi-manager/slots/api-router 2>/dev/null || true)"
rollback_api_cutover() {
  printf '%s\n' "$CURRENT" > "$API_ACTIVE_FILE.next"
  mv -f "$API_ACTIVE_FILE.next" "$API_ACTIVE_FILE"
  [[ -n "$OLD_API_TARGET" ]] && deploy_atomic_symlink "$OLD_API_TARGET" "$API_SLOT"
  [[ -n "$OLD_ROUTER_TARGET" ]] && deploy_atomic_symlink "$OLD_ROUTER_TARGET" /opt/oi-manager/slots/api-router
  systemctl stop "oi-manager-server@$CANDIDATE.service" 2>/dev/null || true
  systemctl restart oi-manager-api-router.service 2>/dev/null || true
}
deploy_atomic_symlink "$RELEASE/apps/server" "$API_SLOT"
"$ROOT_DIR/scripts/install-runtime-identity.sh" "$RELEASE" api "$CANDIDATE" "$RELEASE/apps/server/release-identity-api.json"
systemctl restart "oi-manager-server@$CANDIDATE.service"
deploy_wait_readiness "http://127.0.0.1:$CANDIDATE/api/readiness" "$COMMIT" || {
  [[ -n "$OLD_API_TARGET" ]] && deploy_atomic_symlink "$OLD_API_TARGET" "$API_SLOT"
  systemctl stop "oi-manager-server@$CANDIDATE.service" || true
  deploy_fail "候选 API readiness 失败"
}
printf '%s\n' "$CANDIDATE" > "$API_ACTIVE_FILE.next"
mv -f "$API_ACTIVE_FILE.next" "$API_ACTIVE_FILE"
deploy_wait_readiness http://127.0.0.1:3002/api/readiness "$COMMIT" || {
  rollback_api_cutover
  deploy_fail "Router 切换后 readiness 失败"
}
deploy_atomic_symlink "$RELEASE/apps/server" /opt/oi-manager/slots/api-3304
deploy_atomic_symlink "$RELEASE" /opt/oi-manager/slots/api-router
systemctl restart oi-manager-api-router.service
if ! deploy_wait_readiness http://127.0.0.1:3002/api/readiness "$COMMIT"; then
  rollback_api_cutover
  deploy_fail "Router 重启后 readiness 失败"
fi
deploy_atomic_symlink "$RELEASE/apps/server" /opt/oi-manager/slots/scheduler
deploy_atomic_symlink "$RELEASE/apps/server" /opt/oi-manager/slots/executor-0
"$ROOT_DIR/scripts/install-runtime-identity.sh" "$RELEASE" worker singleton "$RELEASE/apps/server/release-identity-worker.json"
"$ROOT_DIR/scripts/install-runtime-identity.sh" "$RELEASE" executor 1 "$RELEASE/apps/server/release-identity-executor.json"
systemctl restart oi-manager-worker.service
systemctl restart oi-manager-executor@1.service
OLD_WEB_TARGET="$(readlink -f /opt/oi-manager/slots/web 2>/dev/null || true)"
deploy_atomic_symlink "$RELEASE/apps/web" /opt/oi-manager/slots/web
systemctl daemon-reload
"$ROOT_DIR/scripts/install-runtime-identity.sh" "$RELEASE" web 3000 "$RELEASE/apps/web/release-identity-web.json"
CANARY_UNIT="oi-manager-deploy-web-canary-$STAMP"
systemd-run --quiet --collect --unit="$CANARY_UNIT" --uid="${RUNTIME_USER:-oi-manager}" --gid="${RUNTIME_GROUP:-${RUNTIME_USER:-oi-manager}}" \
  --property="WorkingDirectory=$RELEASE/apps/web" --property=MemoryMax=768M \
  --setenv=NODE_ENV=production --setenv=APP_ENV=development --setenv=CSP_MODE=off --setenv=NEXT_DIST_DIR=.next-current \
  "${OI_MANAGER_NODE_BIN:-$RUNTIME_NODE_DIR/node}" "$RELEASE/apps/web/node_modules/next/dist/bin/next" start -H 127.0.0.1 -p 3200
if ! deploy_web_health http://127.0.0.1:3200 || ! deploy_readiness http://127.0.0.1:3200/api/readiness "$COMMIT"; then
  systemctl stop "$CANARY_UNIT" || true
  deploy_restore_optional_config /etc/systemd/system/oi-manager-web.service.d/runtime-identity.conf "$CONFIG_BACKUP/web-runtime.conf"
  systemctl daemon-reload
  [[ -n "$OLD_WEB_TARGET" ]] && deploy_atomic_symlink "$OLD_WEB_TARGET" /opt/oi-manager/slots/web
  rollback_api_cutover
  deploy_fail "Web 金丝雀检查失败，保持原 Web"
fi
systemctl stop "$CANARY_UNIT"
systemctl restart oi-manager-web.service
deploy_web_health http://127.0.0.1:3000 || {
  deploy_restore_optional_config /etc/systemd/system/oi-manager-web.service.d/runtime-identity.conf "$CONFIG_BACKUP/web-runtime.conf"
  systemctl daemon-reload
  [[ -n "$OLD_WEB_TARGET" ]] && deploy_atomic_symlink "$OLD_WEB_TARGET" /opt/oi-manager/slots/web
  systemctl restart oi-manager-web.service || true
  rollback_api_cutover
  deploy_fail "Web 健康检查失败"
}
if ! deploy_readiness http://127.0.0.1:3002/api/readiness "$COMMIT" \
  || ! systemctl is-active --quiet oi-manager-worker.service \
  || ! systemctl is-active --quiet oi-manager-executor@1.service \
  || ! systemctl is-active --quiet oi-manager-web.service; then
  rollback_api_cutover
  deploy_fail "发布后完整运行检查失败，已恢复旧 API/Router"
fi
# Do not drain the old API until the new API, Router, Worker, Executor and Web
# have all passed their checks. A failed candidate therefore leaves the old
# serving path intact and can be rolled back without a mixed deployment.
systemctl kill --signal=SIGUSR2 "oi-manager-server@$CURRENT.service" 2>/dev/null || true
sleep 2
systemctl stop "oi-manager-server@$CURRENT.service" 2>/dev/null || true
systemctl reset-failed "oi-manager-server@$CURRENT.service" 2>/dev/null || true
deploy_atomic_symlink "$RELEASE/apps/server" "/opt/oi-manager/slots/api-$CURRENT"
"$ROOT_DIR/scripts/install-runtime-identity.sh" "$RELEASE" api "$CURRENT" "$RELEASE/apps/server/release-identity-api.json"
mkdir -p /var/lib/oi-manager-runtime/deployments
# 已安装的监控导出器同步到本次正式制品，避免继续执行旧目录脚本。
if systemctl cat oi-manager-ops-runtime-snapshot.service >/dev/null 2>&1; then
  SNAPSHOT_DROPIN=/etc/systemd/system/oi-manager-ops-runtime-snapshot.service.d
  install -d -o root -g root -m 0755 "$SNAPSHOT_DROPIN"
  printf '[Service]\nWorkingDirectory=%s\nExecStart=\nExecStart=%s %s/scripts/export-ops-runtime-snapshot.mjs %s /var/lib/oi-manager-node/ops-snapshots/runtime.json\n' \
    "$RELEASE" "${OI_MANAGER_NODE_BIN:-$RUNTIME_NODE_DIR/node}" "$RELEASE" "$API_ACTIVE_FILE" > "$SNAPSHOT_DROPIN/release.conf"
  systemctl daemon-reload
  systemctl restart oi-manager-ops-runtime-snapshot.service
fi

printf '{"schemaVersion":1,"status":"succeeded","commit":"%s","release":"%s","apiActive":"%s","webBuildId":"%s","backup":"%s","completedAt":"%s"}\n' "$COMMIT" "$RELEASE" "$CANDIDATE" "$(cat "$RELEASE/apps/web/.next-current/BUILD_ID")" "$DEPLOY_BACKUP_FILE" "$(date --iso-8601=seconds)" > "/var/lib/oi-manager-runtime/deployments/$STAMP.json"
if [[ "$CLEANUP" == true ]]; then deploy_cleanup_old_artifacts "$RELEASE"; else deploy_log "发布成功；旧产物暂未清理，请验收后使用 --cleanup"; fi
deploy_log "发布完成：$RELEASE"
