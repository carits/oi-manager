#!/usr/bin/env bash
set -Eeuo pipefail
deploy_cleanup_old_artifacts() {
  local active="$1" base
  base="$(realpath -m "$RELEASE_ROOT")"
  [[ "$active" == "$base"/* ]] || deploy_fail "活动发布不在白名单内"
  if [[ "$DEPLOY_DRY_RUN" == true ]]; then find "$base" -mindepth 1 -maxdepth 1 -type d ! -path "$active" -print; return; fi
  while IFS= read -r dir; do
    [[ "$dir" == "$base/.staging" || "$dir" == "$active" ]] && continue
    [[ "$dir" == "$base"/* ]] || deploy_fail "清理路径越界"
    if find /opt/oi-manager/slots -maxdepth 1 -type l -exec readlink -f {} + | grep -Fxq "$dir"; then
      deploy_fail "发布仍被运行槽位引用：$dir"
    fi
    # systemd drop-ins are part of the live pointer. A stale drop-in must
    # block cleanup even when the service is currently stopped; otherwise the
    # next restart can point at a deleted release and fail before ExecStart.
    if grep -R -F -q -- "$dir" /etc/systemd/system/oi-manager*.service /etc/systemd/system/oi-manager*.service.d 2>/dev/null; then
      deploy_fail "发布仍被 systemd 配置引用：$dir"
    fi
    # Protect a process that still has the release as its working directory.
    while IFS= read -r pid; do
      [[ -n "$pid" ]] || continue
      local cwd
      cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
      if [[ "$cwd" == "$dir" || "$cwd" == "$dir"/* ]]; then
        deploy_fail "发布仍被运行进程引用：$dir (pid=$pid)"
      fi
    done < <(pgrep -f '/opt/oi-manager|/data/oi-manager' 2>/dev/null || true)
    rm -rf -- "$dir"
  done < <(find "$base" -mindepth 1 -maxdepth 1 -type d -print)
}
