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
source "$ROOT_DIR/scripts/lib/deploy-prisma.sh"
source "$ROOT_DIR/scripts/lib/deploy-artifacts.sh"
source "$ROOT_DIR/scripts/lib/deploy-health.sh"
source "$ROOT_DIR/scripts/lib/deploy-cleanup.sh"
source "$ROOT_DIR/scripts/lib/deploy-switch.sh"
source "$ROOT_DIR/scripts/lib/deploy-boe-cohort.sh"

deploy_install_judge_data_relay() {
  local source_unit="$ROOT_DIR/deploy/oi-manager-judge-data-relay.service"
  local target_unit=/etc/systemd/system/oi-manager-judge-data-relay.service
  local temporary_unit="${target_unit}.next.$$"
  local relay_root="${1:-}"
  [[ -f "$source_unit" ]] || deploy_fail "Judge 数据中继 unit 不存在：$source_unit"
  [[ -n "${OI_MANAGER_SERVER_ENV:-}" && -f "$OI_MANAGER_SERVER_ENV" ]] || deploy_fail "Judge 数据中继环境文件不存在：${OI_MANAGER_SERVER_ENV:-未配置}"
  while IFS= read -r line || [[ -n "$line" ]]; do
    case "$line" in
      User=*) printf 'User=%s\n' "$RUNTIME_USER" ;;
      Group=*) printf 'Group=%s\n' "$RUNTIME_GROUP" ;;
      EnvironmentFile=*)
        if [[ "$BOE_COORDINATED" == true && "${BOE_DATA_MODE:-}" == single_home_local ]]; then
          printf 'EnvironmentFile=/etc/oi-manager-judge-relay.env\nInaccessiblePaths=/data/oi-manager-response-refactor/apps/server/testdata\n'
        else
          printf 'EnvironmentFile=%s\n' "$OI_MANAGER_SERVER_ENV"
        fi ;;
      ExecStart=*)
        if [[ -n "$relay_root" ]]; then
          printf 'WorkingDirectory=%s\nExecStart=%s %s/deploy/judge-data-relay.mjs\n' "$relay_root" "$OI_MANAGER_NODE_BIN" "$relay_root"
        else
          printf 'ExecStart=%s /opt/oi-manager/judge-data-relay/server.mjs\n' "$OI_MANAGER_NODE_BIN"
        fi ;;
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
FAST_DEPLOY="${OI_MANAGER_FAST_DEPLOY:-true}"
RESTART_JUDGE="${OI_MANAGER_RESTART_JUDGE:-false}"
SYNC_COMMIT=""
EXPECT_COMMIT=""
BOE_COORDINATED=false
BOE_JUDGE_RELEASE=""
BOE_JUDGE_SOURCE=""
BOE_JUDGE_COMMIT=""
BOE_PREPARE_DATA=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift;;
    --cleanup) CLEANUP=true; shift;;
    --fast) FAST_DEPLOY=true; shift;;
    --full) FAST_DEPLOY=false; shift;;
    --restart-judge) RESTART_JUDGE=true; shift;;
    --boe-coordinated) BOE_COORDINATED=true; shift;;
    --boe-prepare-data|--boe-judge-release|--boe-judge-source|--boe-judge-commit|--expect-commit)
      [[ $# -ge 2 && -n "$2" ]] || deploy_fail "$1 需要值"
      case "$1" in
        --boe-prepare-data) BOE_PREPARE_DATA="$2";;
        --boe-judge-release) BOE_JUDGE_RELEASE="$2";;
        --boe-judge-source) BOE_JUDGE_SOURCE="$2";;
        --boe-judge-commit) BOE_JUDGE_COMMIT="$2";;
        --expect-commit) EXPECT_COMMIT="$2";;
      esac
      shift 2;;
    --sync-commit)
      [[ $# -ge 2 && -n "$2" ]] || deploy_fail "--sync-commit 需要指定目标 Commit"
      SYNC_COMMIT="$2"
      shift 2
      ;;
    --sync-commit=*)
      SYNC_COMMIT="${1#*=}"
      [[ -n "$SYNC_COMMIT" ]] || deploy_fail "--sync-commit 需要指定目标 Commit"
      shift
      ;;
    *) deploy_fail "未知参数：$1";;
  esac
done

if [[ -n "$BOE_PREPARE_DATA" ]]; then
  [[ "$BOE_COORDINATED" == true && "$DRY_RUN" != true && "$BOE_PREPARE_DATA" =~ ^[a-f0-9]{64}$ && -z "$SYNC_COMMIT" ]] || deploy_fail 'BOE 数据准备参数无效'
fi
export DEPLOY_DRY_RUN="$DRY_RUN"
export DEPLOY_FAST="$FAST_DEPLOY"
export DEPLOY_RESTART_JUDGE="$RESTART_JUDGE"
export DEPLOY_BOE_COORDINATED="$BOE_COORDINATED"

LOCK_FILE=/run/lock/oi-manager-production-deploy.lock
mkdir -p "$(dirname "$LOCK_FILE")"
exec 9>"$LOCK_FILE"
flock -n 9 || deploy_fail "已有发布或恢复正在执行"

cd "$ROOT_DIR"
DEPLOY_BRANCH="${OI_MANAGER_DEPLOY_BRANCH:-main}"
if [[ "$ROOT_DIR" == /data/oi-manager/develop && "$DEPLOY_BRANCH" == develop && "$BOE_COORDINATED" != true ]]; then
  deploy_fail 'BOE develop 须使用 scripts/deploy-boe.ps1 协同发布入口'
fi

# 在部署锁保护下同步目标提交，避免 CI 并发更新工作树干扰正在进行的发布。
if [[ -n "$SYNC_COMMIT" ]]; then
  [[ "$SYNC_COMMIT" =~ ^[0-9a-f]{7,40}$ ]] || deploy_fail "非法目标提交号：$SYNC_COMMIT"
  if [[ "$DRY_RUN" != true ]]; then
    git fetch origin "$DEPLOY_BRANCH"
  fi
fi

# 正式发布只允许沿当前 API 的提交历史向前走。恢复旧版本使用独立恢复入口。
# 在改动工作树、执行迁移或安装中继前就拦截漏合入的线上修复。
if [[ "$DEPLOY_BRANCH" == main ]]; then
  TARGET_COMMIT="$(git rev-parse --verify "${SYNC_COMMIT:-HEAD}^{commit}")"
  curl --fail --silent --show-error --max-time 5 http://127.0.0.1:3002/api/readiness \
    | node "$ROOT_DIR/scripts/check-production-api-lineage.cjs" "$TARGET_COMMIT" \
    || deploy_fail "正式 API 版本保护检查失败，未进入部署。若需回退请使用 pnpm deploy:restore"
fi

if [[ -n "$SYNC_COMMIT" ]]; then
  if [[ "$DRY_RUN" == true ]]; then
    deploy_log "演练：在部署锁内同步分支 $DEPLOY_BRANCH 到 $SYNC_COMMIT"
  else
    deploy_log "在部署锁内同步代码：$DEPLOY_BRANCH -> $SYNC_COMMIT"
    git checkout "$DEPLOY_BRANCH"
    git reset --hard "$SYNC_COMMIT"
  fi
fi

CURRENT_BRANCH="$(git branch --show-current)"
[[ "$CURRENT_BRANCH" == "$DEPLOY_BRANCH" ]] || deploy_fail "当前分支不是 $DEPLOY_BRANCH"
[[ -z "$(git status --porcelain --untracked-files=normal)" ]] || deploy_fail "工作区不干净"
COMMIT="$(git rev-parse HEAD)"
[[ -z "$EXPECT_COMMIT" || "$COMMIT" == "$EXPECT_COMMIT" ]] || deploy_fail '部署树提交已变动，请按目标提交重试'
SHORT_COMMIT="$(printf '%.12s' "$COMMIT")"
STAMP="$(date +%Y%m%d%H%M%S)"
export STAMP COMMIT
RELEASE="/opt/oi-manager/releases/$DEPLOY_BRANCH-$SHORT_COMMIT-$STAMP"
if [[ "$BOE_COORDINATED" == true ]]; then
  deploy_log "BOE 发布开始：commit=$COMMIT dry-run=$DRY_RUN fast=$FAST_DEPLOY，验收成功后清理无引用旧程序"
else
  deploy_log "发布开始：commit=$COMMIT dry-run=$DRY_RUN fast=$FAST_DEPLOY keep_releases=${OI_MANAGER_KEEP_RELEASES:-3}"
fi

if [[ "$DRY_RUN" != true && "$BOE_COORDINATED" != true ]]; then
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

if [[ "$BOE_COORDINATED" == true ]]; then
  [[ "$DEPLOY_BRANCH" == develop && "$ROOT_DIR" == /data/oi-manager/develop ]] || deploy_fail '协同发布仅在 BOE develop 允许'
  if [[ -n "$BOE_PREPARE_DATA" ]]; then
    deploy_boe_prepare_data "$BOE_PREPARE_DATA"
    exit 0
  fi
  if [[ -z "$BOE_JUDGE_RELEASE" && -z "$BOE_JUDGE_SOURCE" && -f /var/lib/oi-manager-runtime/deployments/boe-current.json ]]; then
    BOE_JUDGE_RELEASE="$(node -p 'require("/var/lib/oi-manager-runtime/deployments/boe-current.json").judge')"
  fi
  if [[ "$DRY_RUN" == true ]]; then
    deploy_log "BOE 演练：应用 $COMMIT，Judge ${BOE_JUDGE_RELEASE:-${BOE_JUDGE_COMMIT:-尚未固定}}"
    if [[ -n "$BOE_JUDGE_RELEASE" ]]; then deploy_boe_precheck "$BOE_JUDGE_RELEASE"; fi
    node "$ROOT_DIR/scripts/lib/boe-release-cleanup.mjs" plan
    exit 0
  fi
  if [[ -n "$BOE_JUDGE_SOURCE" ]]; then
    [[ -z "$BOE_JUDGE_RELEASE" && "$BOE_JUDGE_COMMIT" =~ ^[a-f0-9]{40}$ ]] || deploy_fail '必须单独指定 Judge 源码及完整提交，或指定已构建制品'
    BOE_JUDGE_RELEASE="$(deploy_boe_build_judge "$BOE_JUDGE_SOURCE" "$BOE_JUDGE_COMMIT")"
  fi
  [[ -n "$BOE_JUDGE_RELEASE" ]] || deploy_fail '首次发布需要 BOE Judge 制品，或源码与确定提交'
  deploy_boe_precheck "$BOE_JUDGE_RELEASE"
  pnpm install --frozen-lockfile --prefer-offline
  export DEPLOY_PNPM_INSTALLED=true
fi

if [[ "$BOE_COORDINATED" == true ]]; then
  export DEPLOY_BACKUP_FILE="skipped-boe"
  deploy_log "BOE 不执行数据库备份，保留原始数据与摘要核验"
elif [[ "$FAST_DEPLOY" == true ]]; then
  export DEPLOY_BACKUP_FILE="skipped-fast"
  deploy_log "快速发布模式：跳过全库备份与全库历史数据巡检"
else
  deploy_prisma_backup
fi

# 若同一提交已存在全部 4 份可信清单完全一致的完整制品（含跨分支快进合并后的相同提交），直接复用并跳过重复构建。
REUSED_RELEASE=""
if [[ "$DRY_RUN" != true ]]; then
  for existing in /opt/oi-manager/releases/*-"$SHORT_COMMIT"-*; do
    [[ ! -d "$existing" ]] && continue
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
    if [[ "$valid_existing" == true ]] && deploy_verify_release_integrity "$existing" "$COMMIT" 2>/dev/null; then
      REUSED_RELEASE="$existing"
      break
    fi
  done
fi

# 先构建再执行向前兼容的数据库迁移，避免构建失败时污染数据库状态；命中同提交可信制品时跳过重复构建。
if [[ -z "$REUSED_RELEASE" ]]; then
  deploy_build_artifacts
fi
if [[ "$BOE_COORDINATED" == true ]]; then
  deploy_boe_check_pair "${REUSED_RELEASE:-$ROOT_DIR}"
elif [[ "$DRY_RUN" != true ]]; then
  node "$ROOT_DIR/scripts/lib/boe-release-nodes.cjs" "${REUSED_RELEASE:-$ROOT_DIR}/apps/server" "$OI_MANAGER_SERVER_ENV" fleet
fi
deploy_prisma_migrate
if [[ "$FAST_DEPLOY" != true ]]; then deploy_check_testdata; fi
if [[ -n "$REUSED_RELEASE" ]]; then
  deploy_log "复用同一提交已验证完整制品：$REUSED_RELEASE"
  RELEASE="$REUSED_RELEASE"
  export DEPLOY_RELEASE="$RELEASE"
else
  deploy_stage_release "$RELEASE"
  if [[ "$DRY_RUN" != true ]]; then
    for component in api worker executor web; do
      trusted="/etc/oi-manager/releases/$COMMIT/$component.json"
      candidate="$RELEASE/apps/server/release-identity-$component.json"
      [[ "$component" == web ]] && candidate="$RELEASE/apps/web/release-identity-web.json"
      if [[ -f "$trusted" ]] && ! cmp -s "$trusted" "$candidate"; then
        rm -rf -- "$RELEASE"
        deploy_fail "该提交已有不同的 $component 制品清单；已拒绝并清理不一致制品"
      fi
    done
  fi
fi

if [[ "$DRY_RUN" != true && "$BOE_COORDINATED" != true ]]; then
  if [[ -f "$ROOT_DIR/deploy/judge-data-relay.mjs" && -f "$ROOT_DIR/deploy/oi-manager-judge-data-relay.service" ]]; then
    install -d -o "$RUNTIME_USER" -g "$RUNTIME_GROUP" -m 0750 /opt/oi-manager/judge-data-relay /data/oi-judge/data
    install -o "$RUNTIME_USER" -g "$RUNTIME_GROUP" -m 0750 "$ROOT_DIR/deploy/judge-data-relay.mjs" /opt/oi-manager/judge-data-relay/server.mjs
    deploy_install_judge_data_relay
    systemctl daemon-reload
    systemctl enable --now oi-manager-judge-data-relay.service
    systemctl is-active --quiet oi-manager-judge-data-relay.service || deploy_fail "Judge 数据中继未运行"
  fi
fi

if [[ "$DRY_RUN" == true ]]; then
  deploy_cleanup_old_artifacts "$RELEASE"
  deploy_log "演练完成：未迁移、未重启、未切流、未删除"
  exit 0
fi

# 蓝绿平滑发布：双候选（API + Web）并行启动并验收 → 原子切流 → 排空旧槽 → 交接 Worker/Executor → 最终验收。
if [[ "$BOE_COORDINATED" == true ]]; then
  deploy_boe_check_pair "$RELEASE"
  deploy_boe_save_switch_state
fi
deploy_activate_release_blue_green "$RELEASE" "$COMMIT" false

mkdir -p /var/lib/oi-manager-runtime/deployments
if [[ "$BOE_COORDINATED" == true ]]; then
  deploy_wait_readiness http://127.0.0.1/api/readiness "$COMMIT" || deploy_fail 'BOE 对外 API 未提供本次应用'
  deploy_wait_web_readiness http://127.0.0.1 "$COMMIT" || deploy_fail 'BOE 对外 Web 未提供本次应用'
  cohort=""
  # 旧连接的占用保护可持续 60 秒，另留时间给新连接逐题核对库存。
  for attempt in $(seq 1 60); do
    if cohort="$(deploy_boe_verify_cohort "$RELEASE" "$DEPLOY_ACTIVATED_API_PORT" "$DEPLOY_ACTIVATED_WEB_PORT" "$STAMP" 2>/dev/null)"; then break; fi
    sleep 2
  done
  if [[ -z "$cohort" ]]; then
    deploy_boe_verify_cohort "$RELEASE" "$DEPLOY_ACTIVATED_API_PORT" "$DEPLOY_ACTIVATED_WEB_PORT" "$STAMP" >/dev/null || true
    deploy_fail '进程版本或 Judge 重连未通过 BOE 全组件验收'
  fi
  printf '%s\n' "$cohort" > "/var/lib/oi-manager-runtime/deployments/$STAMP-boe.json.next.$$"
  mv -f -- "/var/lib/oi-manager-runtime/deployments/$STAMP-boe.json.next.$$" "/var/lib/oi-manager-runtime/deployments/$STAMP-boe.json"
else
  # 预留旧会话的 60 秒保护期及 Judge 后续重连和心跳时间。
  judge_since="$(date +%s%3N)"
  for attempt in $(seq 1 60); do
    if node "$ROOT_DIR/scripts/lib/boe-release-nodes.cjs" "$RELEASE/apps/server" "$OI_MANAGER_SERVER_ENV" fleet "$judge_since"; then break; fi
    if [[ "$attempt" == 60 ]]; then deploy_fail '已切流，但 Judge 注册能力未通过验收，请检查各评测机'; fi
    sleep 2
  done
fi
printf '{"schemaVersion":2,"action":"deploy","status":"succeeded","commit":"%s","release":"%s","apiActive":"%s","webActive":"%s","webMode":"%s","webBuildId":"%s","backup":"%s","completedAt":"%s"}\n' \
  "$COMMIT" "$RELEASE" "$DEPLOY_ACTIVATED_API_PORT" "$DEPLOY_ACTIVATED_WEB_PORT" "$DEPLOY_WEB_MODE" \
  "$(cat "$RELEASE/apps/web/.next-current/BUILD_ID")" "$DEPLOY_BACKUP_FILE" "$(date --iso-8601=seconds)" \
  > "/var/lib/oi-manager-runtime/deployments/$STAMP.json"

if [[ "$BOE_COORDINATED" == true ]]; then
  ln -sfn "$STAMP-boe.json" "/var/lib/oi-manager-runtime/deployments/.boe-current.next.$$"
  mv -Tf -- "/var/lib/oi-manager-runtime/deployments/.boe-current.next.$$" /var/lib/oi-manager-runtime/deployments/boe-current.json
  BOE_SWITCH_COMMITTED=true
  node "$ROOT_DIR/scripts/lib/boe-release-cleanup.mjs" apply "$RELEASE" "$BOE_JUDGE_RELEASE"
elif [[ "$CLEANUP" == true ]]; then
  deploy_cleanup_old_artifacts "$RELEASE"
else
  deploy_log "发布成功；如需清理超期旧制品（默认保留最近 ${OI_MANAGER_KEEP_RELEASES:-3} 个稳定版本），可加 --cleanup"
fi
deploy_log "发布完成：$RELEASE（API=$DEPLOY_ACTIVATED_API_PORT, Web=$DEPLOY_ACTIVATED_WEB_PORT [$DEPLOY_WEB_MODE]）"
