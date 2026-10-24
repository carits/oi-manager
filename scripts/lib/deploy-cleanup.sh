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
    rm -rf -- "$dir"
  done < <(find "$base" -mindepth 1 -maxdepth 1 -type d -print)
}
