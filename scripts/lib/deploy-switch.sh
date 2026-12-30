#!/usr/bin/env bash
set -Eeuo pipefail

deploy_resolve_web_active_file() {
  if [[ -n "${WEB_ACTIVE_UPSTREAM_FILE:-}" ]]; then
    printf '%s\n' "$WEB_ACTIVE_UPSTREAM_FILE"
    return 0
  fi
  printf '%s\n' "/data/oi-manager/config/web-active-upstream"
}

deploy_resolve_nginx_web_upstream_file() {
  printf '%s\n' "${OI_MANAGER_NGINX_WEB_UPSTREAM:-/etc/nginx/conf.d/oi-manager-web-upstream.conf}"
}

deploy_web_dual_slot_enabled() {
  local upstream_file
  upstream_file="$(deploy_resolve_nginx_web_upstream_file)"
  [[ -f /etc/systemd/system/oi-manager-web@.service && -f "$upstream_file" ]]
}

deploy_switch_nginx_web_upstream() {
  local port="$1"
  local upstream_file active_file backup_file tmp_file
  [[ "$port" == 3000 || "$port" == 3001 ]] || deploy_fail "非法的 Web 槽位端口：$port"
  upstream_file="$(deploy_resolve_nginx_web_upstream_file)"
  active_file="$(deploy_resolve_web_active_file)"
  backup_file="${upstream_file}.bak.$$"
  tmp_file="${upstream_file}.next.$$"

  cp -a -- "$upstream_file" "$backup_file"
  printf 'upstream oi_manager_web {\n    server 127.0.0.1:%s;\n    keepalive 32;\n}\n' "$port" > "$tmp_file"
  chmod 0644 "$tmp_file"
  mv -f -- "$tmp_file" "$upstream_file"
  if ! nginx -t >/dev/null 2>&1; then
    mv -f -- "$backup_file" "$upstream_file"
    deploy_fail "Nginx 配置校验失败，已恢复原 Web 上游配置"
  fi
  if ! systemctl reload nginx; then
    mv -f -- "$backup_file" "$upstream_file"
    nginx -t >/dev/null 2>&1 && systemctl reload nginx || true
    deploy_fail "Nginx 平滑重载失败，已恢复原 Web 上游配置"
  fi
  rm -f -- "$backup_file"
  mkdir -p "$(dirname "$active_file")"
  printf '%s\n' "$port" > "$active_file.next.$$"
  mv -f -- "$active_file.next.$$" "$active_file"
}

# 将一个已校验完整的 Release 通过蓝绿双候选校验后平滑切流，并交接 Worker/Executor。
# 输出全局变量：DEPLOY_ACTIVATED_API_PORT、DEPLOY_ACTIVATED_WEB_PORT、DEPLOY_WEB_MODE
deploy_activate_release_blue_green() {
  local release="$1"
  local target_commit="$2"
  local require_confirm="${3:-false}"
  local stamp="${STAMP:-$(date +%Y%m%d%H%M%S)}"

  local api_active_file="${API_ACTIVE_UPSTREAM_FILE:-/data/oi-manager/config/api-active-upstream}"
  local api_current api_candidate api_slot old_api_target
  api_current="$(tr -d '[:space:]' < "$api_active_file" 2>/dev/null || true)"
  [[ "$api_current" == 3302 || "$api_current" == 3303 ]] || deploy_fail "API 活动槽位无效：$api_current"
  if [[ "$api_current" == 3302 ]]; then api_candidate=3303; else api_candidate=3302; fi
  api_slot="/opt/oi-manager/slots/api-$api_candidate"
  mkdir -p /opt/oi-manager/slots

  local config_backup="/var/lib/oi-manager-runtime/deployments/$stamp-config"
  if [[ "${DEPLOY_BOE_COORDINATED:-false}" == true ]]; then config_backup="$BOE_SWITCH_STATE/candidates"; fi
  mkdir -p "$config_backup"
  old_api_target="$(readlink -f "$api_slot" 2>/dev/null || true)"
  deploy_backup_optional_config "/etc/systemd/system/oi-manager-server@$api_candidate.service.d/runtime-identity.conf" "$config_backup/api-$api_candidate-runtime.conf"

  local web_dual=false web_current=3000 web_candidate=3000 web_slot="" old_web_target="" canary_unit=""
  if deploy_web_dual_slot_enabled; then
    web_dual=true
    local web_active_file
    web_active_file="$(deploy_resolve_web_active_file)"
    web_current="$(tr -d '[:space:]' < "$web_active_file" 2>/dev/null || true)"
    if [[ "$web_current" != 3000 && "$web_current" != 3001 ]]; then
      if systemctl is-active --quiet oi-manager-web@3001.service && ! systemctl is-active --quiet oi-manager-web@3000.service; then
        web_current=3001
      else
        web_current=3000
      fi
    fi
    if [[ "$web_current" == 3000 ]]; then web_candidate=3001; else web_candidate=3000; fi
    web_slot="/opt/oi-manager/slots/web-$web_candidate"
    old_web_target="$(readlink -f "$web_slot" 2>/dev/null || true)"
    deploy_backup_optional_config "/etc/systemd/system/oi-manager-web@$web_candidate.service.d/runtime-identity.conf" "$config_backup/web-$web_candidate-runtime.conf"
  else
    old_web_target="$(readlink -f /opt/oi-manager/slots/web 2>/dev/null || true)"
    deploy_backup_optional_config /etc/systemd/system/oi-manager-web.service.d/runtime-identity.conf "$config_backup/web-runtime.conf"
  fi

  cleanup_candidates() {
    systemctl stop "oi-manager-server@$api_candidate.service" 2>/dev/null || true
    systemctl reset-failed "oi-manager-server@$api_candidate.service" 2>/dev/null || true
    deploy_restore_optional_config "/etc/systemd/system/oi-manager-server@$api_candidate.service.d/runtime-identity.conf" "$config_backup/api-$api_candidate-runtime.conf"
    [[ -n "$old_api_target" ]] && deploy_atomic_symlink "$old_api_target" "$api_slot"
    if [[ "$web_dual" == true ]]; then
      systemctl stop "oi-manager-web@$web_candidate.service" 2>/dev/null || true
      systemctl reset-failed "oi-manager-web@$web_candidate.service" 2>/dev/null || true
      deploy_restore_optional_config "/etc/systemd/system/oi-manager-web@$web_candidate.service.d/runtime-identity.conf" "$config_backup/web-$web_candidate-runtime.conf"
      [[ -n "$old_web_target" ]] && deploy_atomic_symlink "$old_web_target" "$web_slot"
    elif [[ -n "$canary_unit" ]]; then
      systemctl stop "$canary_unit" 2>/dev/null || true
    fi
    systemctl daemon-reload || true
  }

  # 第一阶段：同时拉起非活动 API 候选槽与 Web 候选槽，不触碰线上流量。
  deploy_log "启动候选 API 槽位：$api_candidate（当前线上槽位：$api_current）"
  deploy_atomic_symlink "$release/apps/server" "$api_slot"
  "$ROOT_DIR/scripts/install-runtime-identity.sh" "$release" api "$api_candidate" "$release/apps/server/release-identity-api.json"
  systemctl restart "oi-manager-server@$api_candidate.service"

  if [[ "$web_dual" == true ]]; then
    deploy_log "启动候选 Web 槽位：$web_candidate（当前线上槽位：$web_current）"
    deploy_atomic_symlink "$release/apps/web" "$web_slot"
    "$ROOT_DIR/scripts/install-runtime-identity.sh" "$release" web "$web_candidate" "$release/apps/web/release-identity-web.json"
    systemctl restart "oi-manager-web@$web_candidate.service"
  else
    canary_unit="oi-manager-deploy-web-canary-$stamp"
    deploy_log "单槽位兼容模式：启动 Web 金丝雀（端口 3200）"
    systemd-run --quiet --collect --unit="$canary_unit" --uid="${RUNTIME_USER:-oi-manager}" --gid="${RUNTIME_GROUP:-${RUNTIME_USER:-oi-manager}}" \
      --property="WorkingDirectory=$release/apps/web" --property=MemoryMax=768M \
      --setenv=NODE_ENV=production --setenv=APP_ENV=development --setenv=CSP_MODE=off --setenv=NEXT_DIST_DIR=.next-current \
      "${OI_MANAGER_NODE_BIN:-$RUNTIME_NODE_DIR/node}" "$release/apps/web/node_modules/next/dist/bin/next" start -H 127.0.0.1 -p 3200
  fi

  # 第二阶段：双候选全部验收通过后才允许切流；任一失败则保持线上完全不变。
  if ! deploy_wait_readiness "http://127.0.0.1:$api_candidate/api/readiness" "$target_commit"; then
    cleanup_candidates
    deploy_fail "候选 API（$api_candidate）readiness 失败，已停止切换并保留线上服务"
  fi
  if ! deploy_business_smoke "$release/apps/server" "$OI_MANAGER_SERVER_ENV"; then
    cleanup_candidates
    deploy_fail "候选 API（$api_candidate）业务探针失败，已停止切换并保留线上服务"
  fi
  if [[ "$web_dual" == true ]]; then
    if ! deploy_wait_web_readiness "http://127.0.0.1:$web_candidate" "$target_commit"; then
      cleanup_candidates
      deploy_fail "候选 Web（$web_candidate）健康或运行身份检查失败，已停止切换并保留线上服务"
    fi
  else
    if ! deploy_web_health http://127.0.0.1:3200; then
      cleanup_candidates
      deploy_fail "Web 金丝雀（3200）健康检查失败，已停止切换并保留线上服务"
    fi
  fi

  # 紧急恢复模式：切流前需要管理员人工确认（除非显式传入 --yes）。
  if [[ "$require_confirm" == true ]]; then
    printf '\n候选版本已全部通过健康检查：\n  Release : %s\n  Commit  : %s\n  API 槽位: %s -> %s\n  Web 槽位: %s -> %s\n\n' \
      "$release" "$target_commit" "$api_current" "$api_candidate" "$web_current" "$web_candidate"
    local answer=""
    read -r -p "确认立即切换线上流量至该历史版本？[y/N] " answer
    if [[ "$answer" != "y" && "$answer" != "Y" ]]; then
      cleanup_candidates
      deploy_log "管理员取消切流，已停止候选实例，线上服务保持不变"
      exit 0
    fi
  fi

  # 第三阶段：原子切流（API Router 指针 + Nginx Web 平滑 reload）。
  if [[ "${DEPLOY_BOE_COORDINATED:-false}" == true ]]; then deploy_boe_check_idle; fi
  printf '%s\n' "$api_candidate" > "$api_active_file.next.$$"
  mv -f -- "$api_active_file.next.$$" "$api_active_file"
  if ! deploy_wait_readiness http://127.0.0.1:3002/api/readiness "$target_commit"; then
    printf '%s\n' "$api_current" > "$api_active_file.next.$$"
    mv -f -- "$api_active_file.next.$$" "$api_active_file"
    cleanup_candidates
    deploy_fail "API Router 切换后 readiness 失败，已恢复原 API 指针"
  fi

  if [[ "$web_dual" == true ]]; then
    deploy_switch_nginx_web_upstream "$web_candidate"
    deploy_atomic_symlink "$release/apps/web" /opt/oi-manager/slots/web
    deploy_web_version_ready "http://127.0.0.1:$web_candidate" "$target_commit" || deploy_fail "切换后 Web（$web_candidate）运行身份校验失败"
  else
    systemctl stop "$canary_unit" 2>/dev/null || true
    deploy_atomic_symlink "$release/apps/web" /opt/oi-manager/slots/web
    "$ROOT_DIR/scripts/install-runtime-identity.sh" "$release" web 3000 "$release/apps/web/release-identity-web.json"
    systemctl restart oi-manager-web.service
    deploy_web_health http://127.0.0.1:3000 || deploy_fail "单槽位 Web（3000）重启后健康检查失败"
  fi

  # 第四阶段：优雅排空旧槽位，并对齐非活动槽位指针（不保留悬空引用）。
  systemctl kill --signal=SIGUSR2 "oi-manager-server@$api_current.service" 2>/dev/null || true
  sleep 2
  systemctl stop "oi-manager-server@$api_current.service" 2>/dev/null || true
  systemctl reset-failed "oi-manager-server@$api_current.service" 2>/dev/null || true
  deploy_atomic_symlink "$release/apps/server" "/opt/oi-manager/slots/api-$api_current"
  "$ROOT_DIR/scripts/install-runtime-identity.sh" "$release" api "$api_current" "$release/apps/server/release-identity-api.json"
  deploy_atomic_symlink "$release/apps/server" /opt/oi-manager/slots/api-3304

  if [[ "$web_dual" == true ]]; then
    systemctl stop "oi-manager-web@$web_current.service" 2>/dev/null || true
    systemctl reset-failed "oi-manager-web@$web_current.service" 2>/dev/null || true
    deploy_atomic_symlink "$release/apps/web" "/opt/oi-manager/slots/web-$web_current"
    "$ROOT_DIR/scripts/install-runtime-identity.sh" "$release" web "$web_current" "$release/apps/web/release-identity-web.json"
  fi

  # 仅当 api-router.mjs 变更或 Router 未运行时重启 API Router，避免无谓断开 Judge 长连接。
  local prev_router_sha="" next_router_sha=""
  if [[ -f /opt/oi-manager/slots/api-router/scripts/api-router.mjs ]]; then
    prev_router_sha="$(deploy_sha256 /opt/oi-manager/slots/api-router/scripts/api-router.mjs)"
  fi
  if [[ -f "$release/scripts/api-router.mjs" ]]; then
    next_router_sha="$(deploy_sha256 "$release/scripts/api-router.mjs")"
  fi
  deploy_atomic_symlink "$release" /opt/oi-manager/slots/api-router
  if [[ "${DEPLOY_BOE_COORDINATED:-false}" == true ]]; then
    deploy_boe_switch_router "$release"
    deploy_wait_readiness http://127.0.0.1:3002/api/readiness "$target_commit" || deploy_fail 'BOE Router 重启后未提供本次 API'
  elif ! systemctl is-active --quiet oi-manager-api-router.service || [[ "$prev_router_sha" != "$next_router_sha" ]]; then
    deploy_log "API Router 脚本已变更或未运行，执行重启"
    systemctl restart oi-manager-api-router.service
    deploy_wait_readiness http://127.0.0.1:3002/api/readiness "$target_commit" || deploy_fail "Router 重启后 readiness 失败"
  fi

  # 第五阶段：利用 Leader Lock 与任务租约交接 Worker 与 Executor。
  deploy_atomic_symlink "$release/apps/server" /opt/oi-manager/slots/scheduler
  deploy_atomic_symlink "$release/apps/server" /opt/oi-manager/slots/executor-0
  "$ROOT_DIR/scripts/install-runtime-identity.sh" "$release" worker singleton "$release/apps/server/release-identity-worker.json"
  "$ROOT_DIR/scripts/install-runtime-identity.sh" "$release" executor 1 "$release/apps/server/release-identity-executor.json"
  systemctl restart oi-manager-worker.service
  systemctl restart oi-manager-executor@1.service

  # Judge 独立运行，仅在显式请求时重启；若主应用切槽后出现重连未完成注册的异常态，自动自愈重启。
  if [[ "${DEPLOY_BOE_COORDINATED:-false}" == true ]]; then
    deploy_install_judge_data_relay "$release"
    systemctl daemon-reload
    systemctl restart oi-manager-judge-data-relay.service
    deploy_boe_switch_judge
  elif systemctl is-active --quiet oi-manager-judge.service 2>/dev/null || systemctl is-enabled --quiet oi-manager-judge.service 2>/dev/null; then
    if [[ "${DEPLOY_RESTART_JUDGE:-false}" == true ]]; then
      systemctl restart oi-manager-judge.service
      deploy_log "已按 --restart-judge 参数重启本地评测机 oi-manager-judge.service"
    fi
    sleep 3
    for attempt in 1 2 3; do
      local judge_tail
      judge_tail="$(journalctl -u oi-manager-judge.service --since "25 seconds ago" --no-pager 2>/dev/null || true)"
      if grep -q 'Registration confirmed' <<<"$judge_tail" || ! grep -q 'Disconnected from backend' <<<"$judge_tail"; then
        break
      fi
      deploy_log "检测到 Judge 切槽后尚未完成重新注册，执行第 ${attempt} 次自愈重启"
      systemctl restart oi-manager-judge.service
      sleep 4
    done
  fi

  # 同步监控导出器与运维配置同步器到目标 Release。
  if systemctl cat oi-manager-ops-runtime-snapshot.service >/dev/null 2>&1; then
    local snapshot_dropin=/etc/systemd/system/oi-manager-ops-runtime-snapshot.service.d
    install -d -o root -g root -m 0755 "$snapshot_dropin"
    printf '[Service]\nWorkingDirectory=%s\nExecStart=\nExecStart=%s %s/scripts/export-ops-runtime-snapshot.mjs %s /var/lib/oi-manager-node/ops-snapshots/runtime.json\n' \
      "$release" "${OI_MANAGER_NODE_BIN:-$RUNTIME_NODE_DIR/node}" "$release" "$api_active_file" > "$snapshot_dropin/release.conf"
    systemctl daemon-reload
    systemctl restart oi-manager-ops-runtime-snapshot.service
  fi
  if systemctl cat oi-manager-ops-agent-sync.service >/dev/null 2>&1; then
    local ops_sync_dropin=/etc/systemd/system/oi-manager-ops-agent-sync.service.d
    install -d -o root -g root -m 0755 "$ops_sync_dropin"
    printf '[Service]\nExecStart=\nExecStart=%s %s/scripts/sync-ops-agent-config.mjs\n' \
      "${OI_MANAGER_NODE_BIN:-$RUNTIME_NODE_DIR/node}" "$release" > "$ops_sync_dropin/release.conf"
    systemctl daemon-reload
    systemctl restart oi-manager-ops-agent-sync.timer || deploy_fail "运维配置同步器 Timer 重启失败"
    systemctl start oi-manager-ops-agent-sync.service || deploy_fail "运维配置同步器首次同步失败"
    systemctl is-active --quiet oi-manager-ops-agent-sync.timer || deploy_fail "运维配置同步器 Timer 未运行"
  fi

  # 第六阶段：全链路最终健康验收。
  deploy_readiness http://127.0.0.1:3002/api/readiness "$target_commit" || deploy_fail "最终 API readiness 验收失败"
  systemctl is-active --quiet oi-manager-worker.service || deploy_fail "最终 Worker 状态验收失败"
  systemctl is-active --quiet oi-manager-executor@1.service || deploy_fail "最终 Executor 状态验收失败"
  if [[ "$web_dual" == true ]]; then
    systemctl is-active --quiet "oi-manager-web@$web_candidate.service" || deploy_fail "最终 Web（$web_candidate）状态验收失败"
    deploy_web_version_ready "http://127.0.0.1:$web_candidate" "$target_commit" || deploy_fail "最终 Web（$web_candidate）版本验收失败"
    export DEPLOY_ACTIVATED_WEB_PORT="$web_candidate"
    export DEPLOY_WEB_MODE="dual-slot"
  else
    systemctl is-active --quiet oi-manager-web.service || deploy_fail "最终 Web 状态验收失败"
    export DEPLOY_ACTIVATED_WEB_PORT="3000"
    export DEPLOY_WEB_MODE="single-slot"
  fi
  export DEPLOY_ACTIVATED_API_PORT="$api_candidate"
}
