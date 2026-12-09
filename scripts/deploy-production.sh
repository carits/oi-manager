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

deploy_install_judge_data_relay() {
  local source_unit="$ROOT_DIR/deploy/oi-manager-judge-data-relay.service"
  local target_unit=/etc/systemd/system/oi-manager-judge-data-relay.service
  local temporary_unit="${target_unit}.next.$$"
  [[ -f "$source_unit" ]] || deploy_fail "Judge 数据中继 unit 不存在：$source_unit"
  [[ -n "${OI_MANAGER_SERVER_ENV:-}" && -f "$OI_MANAGER_SERVER_ENV" ]] || deploy_fail "Judge 数据中继环境文件不存在：${OI_MANAGER_SERVER_ENV:-未配置}"
  while IFS= read -r line || [[ -n "$line" ]]; do
    case "$line" in
      User=*) printf 'User=%s\n' "$RUNTIME_USER" ;;
      Group=*) printf 'Group=%s\n' "$RUNTIME_GROUP" ;;
      EnvironmentFile=*) printf 'EnvironmentFile=%s\n' "$OI_MANAGER_SERVER_ENV" ;;
      ExecStart=*) printf 'ExecStart=%s /opt/oi-manager/judge-data-relay/server.mjs\n' "$OI_MANAGER_NODE_BIN" ;;
      *) printf '%s\n' "$line" ;;
    esac
  done < "$source_unit" > "$temporary_unit"
  install -o root -g root -m 0644 "$temporary_unit" "$target_unit"
  rm -f "$temporary_unit"
}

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
FAST_DEPLOY="${OI_MANAGER_FAST_DEPLOY:-false}"
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true;;
    --cleanup) CLEANUP=true;;
    --fast) FAST_DEPLOY=true;;
    *) deploy_fail "未知参数：$arg";;
  esac
done
export DEPLOY_DRY_RUN="$DRY_RUN"
export DEPLOY_FAST="$FAST_DEPLOY"
LOCK_FILE=/run/lock/oi-manager-production-deploy.lock
mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || deploy_fail "已有发布正在执行"
cd "$ROOT_DIR"
DEPLOY_BRANCH="${OI_MANAGER_DEPLOY_BRANCH:-main}"
CURRENT_BRANCH="$(git branch --show-current)"
[[ "$CURRENT_BRANCH" == "$DEPLOY_BRANCH" ]] || deploy_fail "当前分支不是 $DEPLOY_BRANCH"
[[ -z "$(git status --porcelain --untracked-files=normal)" ]] || deploy_fail "工作区不干净"
COMMIT="$(git rev-parse HEAD)"
SHORT_COMMIT="$(printf '%.12s' "$COMMIT")"
STAMP="$(date +%Y%m%d%H%M%S)"
RELEASE="/opt/oi-manager/releases/$DEPLOY_BRANCH-$SHORT_COMMIT-$STAMP"
mkdir -p /opt/oi-manager/releases/.staging
deploy_log "发布开始：commit=$COMMIT dry-run=$DRY_RUN fast=$FAST_DEPLOY"
if [[ "$DRY_RUN" != true ]]; then
  # 新候选工作树需要先安装依赖，再调用 Prisma CLI。
  pnpm install --frozen-lockfile --prefer-offline
  export DEPLOY_PNPM_INSTALLED=true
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
if [[ "$FAST_DEPLOY" == true ]]; then
  export DEPLOY_BACKUP_FILE="skipped-fast"
  deploy_log "快速发布模式：跳过全库备份与全库历史数据巡检"
else
  deploy_prisma_backup
fi
# 先构建再执行已验证的迁移，避免构建失败时旧服务面对已移除字段。
deploy_build_artifacts
deploy_prisma_migrate
# 历史测试数据也必须满足新版数字编号契约；修复完成并通过完整性检查后
# 才允许把候选制品切入流量。
# 数据迁移与历史修复不属于软件发布。发布阶段只执行只读一致性检查，
# 避免切流前修改全库数据、扫描主机目录或与并行 Judge 拉取相互竞争。
if [[ "$FAST_DEPLOY" != true ]]; then
  deploy_check_testdata
fi
deploy_stage_release "$RELEASE"
if [[ "$DRY_RUN" != true ]]; then
  if [[ -f "$ROOT_DIR/deploy/judge-data-relay.mjs" && -f "$ROOT_DIR/deploy/oi-manager-judge-data-relay.service" ]]; then
    install -d -o "$RUNTIME_USER" -g "$RUNTIME_GROUP" -m 0750 /opt/oi-manager/judge-data-relay /data/oi-judge/data
    install -o "$RUNTIME_USER" -g "$RUNTIME_GROUP" -m 0750 "$ROOT_DIR/deploy/judge-data-relay.mjs" /opt/oi-manager/judge-data-relay/server.mjs
    deploy_install_judge_data_relay
    systemctl daemon-reload
    systemctl enable --now oi-manager-judge-data-relay.service
    systemctl is-active --quiet oi-manager-judge-data-relay.service || deploy_fail "Judge 数据中继未运行"
  fi
  SERVER_INPUTS=(apps/server/dist packages/contracts/dist packages/shared/dist packages/judge-protocol/dist apps/server/prisma/schema.prisma pnpm-lock.yaml)
  for component in api worker executor; do
    case "$component" in api) entry=apps/server/dist/index.js;; worker) entry=apps/server/dist/background-worker.js;; executor) entry=apps/server/dist/background-executor.js;; esac
    node scripts/create-runtime-manifest.mjs "$component" "$entry" "$RELEASE/apps/server/release-identity-$component.json" "${SERVER_INPUTS[@]}"
  done
  deploy_atomic_symlink "$ROOT_DIR/apps/web/.next-candidate" "$ROOT_DIR/apps/web/.next-current"
  node scripts/create-runtime-manifest.mjs web apps/web/node_modules/next/dist/bin/next "$RELEASE/apps/web/release-identity-web.json" apps/web/.next-current apps/web/next.config.js pnpm-lock.yaml
  # Fail before changing any slot or systemd unit when this commit already has
  # a different artifact manifest. Next.js emits a few build-time random values
  # and can assign equivalent client chunks in a different order on a rebuild.
  # If a complete release for this commit already matches every trusted manifest,
  # reuse that verified release instead of mixing a new nondeterministic Web
  # build with the previously trusted API/worker artifacts.
  REUSED_RELEASE=""
  for existing in /opt/oi-manager/releases/$DEPLOY_BRANCH-$SHORT_COMMIT-*; do
    [[ "$existing" == "$RELEASE" || ! -d "$existing" ]] && continue
    valid_existing=true
    for component in api worker executor web; do
      trusted="/etc/oi-manager/releases/$COMMIT/$component.json"
      candidate="$existing/apps/server/release-identity-$component.json"
      [[ "$component" == web ]] && candidate="$existing/apps/web/release-identity-web.json"
      if [[ ! -f "$trusted" || ! -f "$candidate" ]] || ! cmp -s "$trusted" "$candidate"; then
        valid_existing=false
        break
      fi
    done
    if [[ "$valid_existing" == true && -f "$existing/apps/server/dist/index.js" && -f "$existing/apps/web/.next-current/BUILD_ID" ]]; then
      REUSED_RELEASE="$existing"
      break
    fi
  done
  if [[ -n "$REUSED_RELEASE" ]]; then
    deploy_log "复用同一提交已验证制品：$REUSED_RELEASE"
    RELEASE="$REUSED_RELEASE"
    export DEPLOY_RELEASE="$RELEASE"
  else
    for component in api worker executor web; do
      trusted="/etc/oi-manager/releases/$COMMIT/$component.json"
      candidate="$RELEASE/apps/server/release-identity-$component.json"
      [[ "$component" == web ]] && candidate="$RELEASE/apps/web/release-identity-web.json"
      if [[ -f "$trusted" ]] && ! cmp -s "$trusted" "$candidate"; then
        deploy_fail "该提交已有不同的 $component 制品清单；拒绝在切流后失败"
      fi
    done
  fi
fi
if [[ "$DRY_RUN" == true ]]; then
  deploy_cleanup_old_artifacts "$RELEASE"
  deploy_log "演练完成：未迁移、未重启、未切流、未删除"
  exit 0
fi
API_ACTIVE_FILE="${API_ACTIVE_UPSTREAM_FILE:-/data/oi-manager/config/api-active-upstream}"
CURRENT="$(tr -d '[:space:]' < "$API_ACTIVE_FILE" 2>/dev/null || true)"
[[ "$CURRENT" == 3302 || "$CURRENT" == 3303 ]] || deploy_fail "API 活动槽位无效"
if [[ "$CURRENT" == 3302 ]]; then CANDIDATE=3303; else CANDIDATE=3302; fi
API_SLOT="/opt/oi-manager/slots/api-$CANDIDATE"
mkdir -p /opt/oi-manager/slots
CONFIG_BACKUP="/var/lib/oi-manager-runtime/deployments/$STAMP-config"
mkdir -p "$CONFIG_BACKUP"
deploy_backup_optional_config /etc/systemd/system/oi-manager-web.service.d/runtime-identity.conf "$CONFIG_BACKUP/web-runtime.conf"
OLD_API_TARGET="$(readlink -f "$API_SLOT" 2>/dev/null || true)"
deploy_atomic_symlink "$RELEASE/apps/server" "$API_SLOT"
"$ROOT_DIR/scripts/install-runtime-identity.sh" "$RELEASE" api "$CANDIDATE" "$RELEASE/apps/server/release-identity-api.json"
systemctl restart "oi-manager-server@$CANDIDATE.service"
deploy_wait_readiness "http://127.0.0.1:$CANDIDATE/api/readiness" "$COMMIT" || {
  [[ -n "$OLD_API_TARGET" ]] && deploy_atomic_symlink "$OLD_API_TARGET" "$API_SLOT"
  systemctl stop "oi-manager-server@$CANDIDATE.service" || true
  deploy_fail "候选 API readiness 失败"
}
if ! deploy_business_smoke "$RELEASE/apps/server" "$OI_MANAGER_SERVER_ENV"; then
  [[ -n "$OLD_API_TARGET" ]] && deploy_atomic_symlink "$OLD_API_TARGET" "$API_SLOT"
  systemctl stop "oi-manager-server@$CANDIDATE.service" || true
  deploy_fail "候选 API 业务探针失败，拒绝切流"
fi
printf '%s\n' "$CANDIDATE" > "$API_ACTIVE_FILE.next"
mv -f "$API_ACTIVE_FILE.next" "$API_ACTIVE_FILE"
deploy_wait_readiness http://127.0.0.1:3002/api/readiness "$COMMIT" || {
  printf '%s\n' "$CURRENT" > "$API_ACTIVE_FILE.next"
  mv -f "$API_ACTIVE_FILE.next" "$API_ACTIVE_FILE"
  [[ -n "$OLD_API_TARGET" ]] && deploy_atomic_symlink "$OLD_API_TARGET" "$API_SLOT"
  systemctl stop "oi-manager-server@$CANDIDATE.service" || true
  deploy_fail "Router 切换后 readiness 失败"
}
systemctl kill --signal=SIGUSR2 "oi-manager-server@$CURRENT.service" 2>/dev/null || true
sleep 2
systemctl stop "oi-manager-server@$CURRENT.service" 2>/dev/null || true
# The inactive blue/green slot is intentionally drained during a successful
# cutover. systemd records SIGUSR2 as a failed result even though the service
# performed a clean graceful shutdown; clear that stale state so monitoring
# does not report a healthy deployment as a failed API slot.
systemctl reset-failed "oi-manager-server@$CURRENT.service" 2>/dev/null || true
deploy_atomic_symlink "$RELEASE/apps/server" "/opt/oi-manager/slots/api-$CURRENT"
# Keep the drained blue/green slot's systemd pointer aligned too. It is not
# restarted here, but cleanup must never remove a release still referenced by
# its drop-in because a later restart would otherwise resurrect a dead path.
"$ROOT_DIR/scripts/install-runtime-identity.sh" "$RELEASE" api "$CURRENT" "$RELEASE/apps/server/release-identity-api.json"
deploy_atomic_symlink "$RELEASE/apps/server" /opt/oi-manager/slots/api-3304
deploy_atomic_symlink "$RELEASE" /opt/oi-manager/slots/api-router
systemctl restart oi-manager-api-router.service
deploy_wait_readiness http://127.0.0.1:3002/api/readiness "$COMMIT" || deploy_fail "Router 重启后 readiness 失败"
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
  deploy_fail "Web 金丝雀检查失败，保持原 Web"
fi
systemctl stop "$CANARY_UNIT"
systemctl restart oi-manager-web.service
deploy_web_health http://127.0.0.1:3000 || {
  deploy_restore_optional_config /etc/systemd/system/oi-manager-web.service.d/runtime-identity.conf "$CONFIG_BACKUP/web-runtime.conf"
  systemctl daemon-reload
  [[ -n "$OLD_WEB_TARGET" ]] && deploy_atomic_symlink "$OLD_WEB_TARGET" /opt/oi-manager/slots/web
  systemctl restart oi-manager-web.service || true
  deploy_fail "Web 健康检查失败"
}
deploy_readiness http://127.0.0.1:3002/api/readiness "$COMMIT"
systemctl is-active --quiet oi-manager-worker.service
systemctl is-active --quiet oi-manager-executor@1.service
systemctl is-active --quiet oi-manager-web.service
if systemctl is-active --quiet oi-manager-judge.service 2>/dev/null || systemctl is-enabled --quiet oi-manager-judge.service 2>/dev/null; then
  systemctl restart oi-manager-judge.service
  deploy_log "已重启本地评测机 oi-manager-judge.service 以接入新切流 API"
fi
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
# 已安装的运维配置同步器同步到本次正式制品，避免继续执行旧目录脚本。
if systemctl cat oi-manager-ops-agent-sync.service >/dev/null 2>&1; then
  OPS_SYNC_DROPIN=/etc/systemd/system/oi-manager-ops-agent-sync.service.d
  install -d -o root -g root -m 0755 "$OPS_SYNC_DROPIN"
  printf '[Service]\nExecStart=\nExecStart=%s %s/scripts/sync-ops-agent-config.mjs\n' \
    "${OI_MANAGER_NODE_BIN:-$RUNTIME_NODE_DIR/node}" "$RELEASE" > "$OPS_SYNC_DROPIN/release.conf"
  systemctl daemon-reload
  systemctl restart oi-manager-ops-agent-sync.timer || deploy_fail "运维配置同步器 Timer 重启失败"
  systemctl start oi-manager-ops-agent-sync.service || deploy_fail "运维配置同步器首次同步失败"
  systemctl is-active --quiet oi-manager-ops-agent-sync.timer || deploy_fail "运维配置同步器 Timer 未运行"
fi

printf '{"schemaVersion":1,"status":"succeeded","commit":"%s","release":"%s","apiActive":"%s","webBuildId":"%s","backup":"%s","completedAt":"%s"}\n' "$COMMIT" "$RELEASE" "$CANDIDATE" "$(cat "$RELEASE/apps/web/.next-current/BUILD_ID")" "$DEPLOY_BACKUP_FILE" "$(date --iso-8601=seconds)" > "/var/lib/oi-manager-runtime/deployments/$STAMP.json"
if [[ "$CLEANUP" == true ]]; then deploy_cleanup_old_artifacts "$RELEASE"; else deploy_log "发布成功；旧产物暂未清理，请验收后使用 --cleanup"; fi
deploy_log "发布完成：$RELEASE"
