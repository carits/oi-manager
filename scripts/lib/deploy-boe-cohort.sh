#!/usr/bin/env bash
set -Eeuo pipefail

BOE_JUDGE_UNIT=oi-manager-judge.service
BOE_JUDGE_METRICS=/data/oi-manager-judge/.run/judge-metrics.json

deploy_boe_build_judge() (
  set -Eeuo pipefail
  local source="$1" commit="$2" existing stage target
  [[ "$(realpath -e -- "$source")" == "$source" && "$source" == /data/oi-manager/* && "$(stat -c '%u' "$source")" == 0 ]] \
    || deploy_fail 'Judge 源码必须位于 BOE 受信任的部署工作区' >&2
  [[ "$(git -C "$source" rev-parse --verify "$commit^{commit}")" == "$commit" ]] || deploy_fail 'Judge 源码库缺少目标提交' >&2
  for existing in "$RELEASE_ROOT"/judge-"${commit:0:12}"-*; do
    if [[ -f "$existing/release-identity.json" ]] && [[ "$(node -p 'require(process.argv[1]).commit' "$existing/release-identity.json")" == "$commit" ]]; then
      printf '%s\n' "$existing"
      exit 0
    fi
  done
  mkdir -p "$RELEASE_ROOT/.staging"
  stage="$(mktemp -d "$RELEASE_ROOT/.staging/judge-build.XXXXXXXX")"
  trap 'rm -rf -- "$stage"' EXIT
  git clone --quiet --no-hardlinks --no-checkout -- "$source" "$stage/source" >&2
  cd "$stage/source"
  git checkout --quiet --detach "$commit"
  pnpm install --frozen-lockfile --prefer-offline >&2
  pnpm build >&2
  pnpm test >&2
  node scripts/create-runtime-manifest.mjs judge dist/index.js "$stage/manifest.json" dist package.json pnpm-lock.yaml checker-includes \
    node_modules/@carits/oi-manager-judge-protocol/package.json node_modules/@carits/oi-manager-judge-protocol/dist >&2
  mkdir -m 0755 "$stage/release"
  git archive HEAD | tar -xf - -C "$stage/release"
  mv -- dist node_modules "$stage/release/"
  install -m 0444 "$stage/manifest.json" "$stage/release/release-identity.json"
  target="$RELEASE_ROOT/judge-${commit:0:12}-$STAMP"
  [[ ! -e "$target" ]] || deploy_fail 'Judge 制品目录已存在' >&2
  mv -T -- "$stage/release" "$target"
  printf '%s\n' "$target"
)

deploy_boe_precheck() {
  local judge_release="$1"
  [[ "$DEPLOY_BRANCH" == develop && "$DEPLOY_ROOT" == /data/oi-manager/develop ]] || deploy_fail 'BOE 协同发布仅允许使用 BOE develop 部署目录'
  [[ -f /etc/systemd/system/oi-manager-web@.service ]] || deploy_fail 'BOE 协同发布需要双 Web 槽位'
  [[ "$(realpath -e -- "$judge_release")" == "$judge_release" && "$judge_release" =~ ^/opt/(oi-manager|oi-manager-judge)/releases/judge-[a-f0-9]{12}-[0-9]{14}$ ]] \
    || deploy_fail '需提供 BOE 已构建的不可变 Judge 制品目录'
  systemctl is-active --quiet "$BOE_JUDGE_UNIT" || deploy_fail 'BOE Judge 当前不可用'
  local active_server port judge_pid current_release api_pid phase=current
  port="$(cat "$API_ACTIVE_UPSTREAM_FILE")"
  [[ "$port" == 3302 || "$port" == 3303 ]] || deploy_fail 'BOE API 活动端口不在允许范围'
  active_server="$(systemctl show -p WorkingDirectory --value "oi-manager-server@$port.service")"
  judge_pid="$(systemctl show -p MainPID --value "$BOE_JUDGE_UNIT")"
  BOE_JUDGE_ID="$(node "$DEPLOY_ROOT/scripts/lib/boe-release-check.mjs" judge-current "$judge_release" "$BOE_JUDGE_METRICS" "$judge_pid")"
  current_release="$(realpath -e "/proc/$judge_pid/cwd")"
  api_pid="$(systemctl show -p MainPID --value "oi-manager-server@$port.service")"
  if [[ "$current_release" != "$judge_release" ]]; then phase=replace; fi
  BOE_JUDGE_SESSION="$(node "$DEPLOY_ROOT/scripts/lib/boe-release-nodes.cjs" "$active_server" "$OI_MANAGER_SERVER_ENV" "$phase" "$BOE_JUDGE_ID")"
  if [[ "$DRY_RUN" == true ]] && [[ "$(node "$DEPLOY_ROOT/scripts/lib/boe-release-check.mjs" data-mode "$api_pid")" == legacy_local ]]; then
    deploy_log '当前仅可预览旧数据迁移，未通过独立评测发布验收'
    node "$DEPLOY_ROOT/scripts/lib/boe-home-migration.cjs" "$active_server" preview
    return
  fi
  BOE_JUDGE_STORAGE="$(node "$DEPLOY_ROOT/scripts/lib/boe-release-check.mjs" judge-storage "$judge_pid" "$api_pid")"
  export BOE_DATA_MODE
  BOE_DATA_MODE="$(node "$DEPLOY_ROOT/scripts/lib/boe-release-check.mjs" data-mode "$api_pid")"
  if [[ "$BOE_DATA_MODE" == single_home_local ]]; then
    [[ ! -L /etc/oi-manager-judge-relay.env && "$(stat -c '%u:%a' /etc/oi-manager-judge-relay.env)" == 0:600 ]] || deploy_fail '中继配置权限错误'
    cmp -s "$OI_MANAGER_SERVER_ENV" /data/oi-manager-response-refactor/apps/server/.env || deploy_fail '主站与发布配置不一致'
  fi
  deploy_log "已核对 BOE Judge 拓扑：$BOE_JUDGE_ID"
}

deploy_boe_check_pair() {
  node "$DEPLOY_ROOT/scripts/lib/boe-release-check.mjs" pair "$1" "$BOE_JUDGE_RELEASE"
}

deploy_boe_check_idle() {
  local current
  current="$(node "$DEPLOY_ROOT/scripts/lib/boe-release-check.mjs" judge-idle "$BOE_JUDGE_METRICS" "$(systemctl show -p MainPID --value "$BOE_JUDGE_UNIT")")"
  [[ "$current" == "$BOE_JUDGE_ID" ]] || deploy_fail 'BOE Judge 会话已变化，请重新发起发布'
}

deploy_boe_switch_router() {
  local release="$1" dropin=/etc/systemd/system/oi-manager-api-router.service.d
  install -d -o root -g root -m 0755 "$dropin"
  printf '[Service]\nWorkingDirectory=%s\nExecStart=\nExecStart=%s %s/scripts/api-router.mjs\n' \
    "$release" "$OI_MANAGER_NODE_BIN" "$release" > "$dropin/boe-release.conf.next"
  mv -f -- "$dropin/boe-release.conf.next" "$dropin/boe-release.conf"
  systemctl daemon-reload
  systemctl restart oi-manager-api-router.service
}

deploy_boe_switch_judge() {
  local release="$BOE_JUDGE_RELEASE" dropin="/etc/systemd/system/$BOE_JUDGE_UNIT.d"
  "$DEPLOY_ROOT/scripts/install-runtime-identity.sh" "$release" judge local "$release/release-identity.json"
  # 旧 BOE v2 drop-in 会覆盖运行入口，按本次已核验制品重设入口，业务环境文件继续由基准 unit 提供。
  printf '[Service]\nWorkingDirectory=%s\nExecStart=\nExecStart=%s %s/scripts/start-with-runtime-identity.mjs dist/index.js\nEnvironment=JUDGE_METRICS_SNAPSHOT_PATH=%s\n' \
    "$release" "$OI_MANAGER_NODE_BIN" "$release" "$BOE_JUDGE_METRICS" > "$dropin/zz-boe-release.conf.next"
  if [[ "$BOE_DATA_MODE" == single_home_local ]]; then
    printf 'InaccessiblePaths=/data/oi-manager-response-refactor/apps/server/testdata\n' >> "$dropin/zz-boe-release.conf.next"
  fi
  mv -f -- "$dropin/zz-boe-release.conf.next" "$dropin/zz-boe-release.conf"
  systemctl daemon-reload
  systemctl restart "$BOE_JUDGE_UNIT"
}

deploy_boe_verify_cohort() {
  local release="$1" api="$2" web="$3" stamp="$4"
  local units=("oi-manager-server@$api.service" "oi-manager-web@$web.service" oi-manager-worker.service oi-manager-executor@1.service oi-manager-api-router.service oi-manager-judge-data-relay.service "$BOE_JUDGE_UNIT")
  local pids=() unit pid running
  running="$(systemctl list-units --plain --no-legend --type=service --state=running 'oi-manager-server*.service' 'oi-manager-web*.service' 'oi-manager-worker*.service' 'oi-manager-executor*.service' 'oi-manager-judge*.service')" || return 1
  while read -r unit _; do
    [[ -z "$unit" || " ${units[*]} " == *" $unit "* ]] || return 1
  done <<< "$running"
  for unit in "${units[@]}"; do
    pid="$(systemctl show -p MainPID --value "$unit")"
    [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
    pids+=("$pid")
  done
  [[ "$(node "$DEPLOY_ROOT/scripts/lib/boe-release-check.mjs" judge-storage "$pid" "${pids[0]}" "${pids[5]}" "${pids[2]}" "${pids[3]}")" == "$BOE_JUDGE_STORAGE" ]] || return 1
  node "$DEPLOY_ROOT/scripts/lib/boe-release-nodes.cjs" "$release/apps/server" "$OI_MANAGER_SERVER_ENV" reconnected "$BOE_JUDGE_ID" "$BOE_JUDGE_SESSION" >/dev/null || return 1
  node "$DEPLOY_ROOT/scripts/lib/boe-release-check.mjs" cohort "$release" "$BOE_JUDGE_RELEASE" "$BOE_JUDGE_METRICS" "$BOE_JUDGE_ID" "$api" "$web" "$stamp" "${pids[@]}"
}

deploy_boe_save_switch_state() {
  BOE_SWITCH_STATE="$(mktemp -d /run/oi-manager-boe-switch.XXXXXXXX)"
  BOE_SWITCH_UNITS=(oi-manager-server@3302.service oi-manager-server@3303.service oi-manager-web@3000.service oi-manager-web@3001.service oi-manager-worker.service oi-manager-executor@1.service oi-manager-api-router.service oi-manager-judge-data-relay.service "$BOE_JUDGE_UNIT")
  BOE_SWITCH_PATHS=("$API_ACTIVE_UPSTREAM_FILE" "$(deploy_resolve_web_active_file)" "$(deploy_resolve_nginx_web_upstream_file)" /opt/oi-manager/slots/{api-3302,api-3303,api-3304,web,web-3000,web-3001,scheduler,executor-0,api-router})
  local unit i
  for unit in "${BOE_SWITCH_UNITS[@]}"; do
    BOE_SWITCH_PATHS+=("/etc/systemd/system/$unit.d/runtime-identity.conf")
    if systemctl is-active --quiet "$unit"; then touch "$BOE_SWITCH_STATE/$unit.active"; fi
  done
  BOE_SWITCH_PATHS+=(/etc/systemd/system/oi-manager-api-router.service.d/boe-release.conf "/etc/systemd/system/$BOE_JUDGE_UNIT.d/zz-boe-release.conf" /etc/systemd/system/oi-manager-judge-data-relay.service /etc/systemd/system/oi-manager-ops-{runtime-snapshot,agent-sync}.service.d/release.conf)
  for i in "${!BOE_SWITCH_PATHS[@]}"; do
    if [[ -e "${BOE_SWITCH_PATHS[i]}" || -L "${BOE_SWITCH_PATHS[i]}" ]]; then cp -aT -- "${BOE_SWITCH_PATHS[i]}" "$BOE_SWITCH_STATE/$i"; fi
  done
  trap deploy_boe_finish_switch EXIT
}

deploy_boe_finish_switch() {
  local status=$?
  trap - EXIT
  set +e
  if [[ "${BOE_SWITCH_COMMITTED:-false}" != true ]]; then
    deploy_log 'BOE 发布未通过，正在恢复切换前的启动配置和流量指针；保留本轮制品'
    local unit i target restore_failed=0
    for unit in "${BOE_SWITCH_UNITS[@]}"; do
      if [[ ! -f "$BOE_SWITCH_STATE/$unit.active" ]] && systemctl is-active --quiet "$unit"; then systemctl stop "$unit" || restore_failed=1; fi
    done
    for i in "${!BOE_SWITCH_PATHS[@]}"; do
      target="${BOE_SWITCH_PATHS[i]}"
      if [[ -e "$BOE_SWITCH_STATE/$i" || -L "$BOE_SWITCH_STATE/$i" ]]; then
        cp -aT -- "$BOE_SWITCH_STATE/$i" "$target.restore.$$" && mv -Tf -- "$target.restore.$$" "$target" || restore_failed=1
      else
        rm -f -- "$target" || restore_failed=1
      fi
    done
    systemctl daemon-reload || restore_failed=1
    for unit in "${BOE_SWITCH_UNITS[@]}"; do
      if [[ -f "$BOE_SWITCH_STATE/$unit.active" ]]; then systemctl restart "$unit" || restore_failed=1; fi
    done
    if nginx -t; then systemctl reload nginx || restore_failed=1; else restore_failed=1; fi
    if [[ "$restore_failed" == 1 ]]; then
      deploy_log "恢复未完成，启动配置仍在 $BOE_SWITCH_STATE"
      exit 1
    fi
  fi
  rm -rf -- "$BOE_SWITCH_STATE"
  exit "$status"
}

# 一次性离线准备。只在运维停写后单独执行，不修改服务配置或启动主站。
deploy_boe_prepare_data() (
  set -Eeuo pipefail
  local digest="$1" port active_server active_units relay_env=/etc/oi-manager-judge-relay.env
  [[ "$(hostname)" == instance-d5wdnzx2 && "$OI_MANAGER_SERVER_ENV" == /data/oi-manager/config/server.env ]] || deploy_fail '仅允许在 BOE 原配置下执行'
  cmp -s "$OI_MANAGER_SERVER_ENV" /data/oi-manager-response-refactor/apps/server/.env || deploy_fail '发布配置与业务配置不一致'
  port="$(cat "$API_ACTIVE_UPSTREAM_FILE")"
  [[ "$port" == 3302 || "$port" == 3303 ]] || deploy_fail '活动槽无效'
  active_server="$(systemctl show -p WorkingDirectory --value "oi-manager-server@$port.service")"
  active_units="$(systemctl list-units --plain --no-legend --state=running,activating 'oi-manager-server*.service' 'oi-manager-worker*.service' 'oi-manager-executor*.service' 'oi-manager-judge*.service')"
  [[ -z "$active_units" ]] || deploy_fail '请先停写并停止主站、后台、Judge 和原中继'
  [[ ! -L "$relay_env" && "$(stat -c '%u:%a' "$relay_env")" == 0:600 ]] || deploy_fail '中继需要独立受保护的配置'
  [[ "$(realpath -e /data/oi-judge/data)" == /data/oi-judge/data ]] || deploy_fail 'Judge 目标目录无效'
  node "$DEPLOY_ROOT/scripts/lib/boe-home-migration.cjs" "$active_server" preview "$digest"
  umask 077
  deploy_prisma_backup
  systemd-run --unit=oi-manager-boe-import-relay --collect --property=Type=exec \
    --property="User=$RUNTIME_USER" --property="Group=$RUNTIME_GROUP" --property="EnvironmentFile=$relay_env" \
    --property=ProtectSystem=strict --property=ReadWritePaths=/data/oi-judge/data --property=NoNewPrivileges=true \
    "$OI_MANAGER_NODE_BIN" "$DEPLOY_ROOT/deploy/judge-data-relay.mjs"
  trap 'systemctl stop oi-manager-boe-import-relay.service' EXIT
  systemctl is-active --quiet oi-manager-boe-import-relay.service || deploy_fail '独立中继未正常启动'
  node "$DEPLOY_ROOT/scripts/lib/boe-home-migration.cjs" "$active_server" prepare "$digest" "$DEPLOY_BACKUP_FILE"
)
