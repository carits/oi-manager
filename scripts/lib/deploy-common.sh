#!/usr/bin/env bash
set -Eeuo pipefail
DEPLOY_ROOT="${OI_MANAGER_ROOT:-/data/oi-manager/governance}"
RELEASE_ROOT="${OI_MANAGER_RELEASE_ROOT:-/opt/oi-manager/releases}"
DEPLOY_DRY_RUN="${DEPLOY_DRY_RUN:-false}"
deploy_log() { printf '[%s] %s\n' "$(date --iso-8601=seconds)" "$*"; }
deploy_fail() { deploy_log "失败：$*" >&2; exit 1; }
deploy_require_command() { command -v "$1" >/dev/null 2>&1 || deploy_fail "缺少命令：$1"; }
deploy_sha256() { sha256sum "$1" | awk '{print $1}'; }
deploy_atomic_symlink() { local target="$1"; local link="$2"; local tmp="${link}.next.$$"; rm -f -- "$tmp"; ln -s -- "$target" "$tmp"; mv -Tf -- "$tmp" "$link"; }
deploy_safe_remove_generated() {
  local path="$1" expected="$2"; [[ -e "$path" || -L "$path" ]] || return 0
  local real; real="$(readlink -f "$path")"
  [[ "$real" == "$expected" ]] || deploy_fail "生成目录路径异常：$real"
  [[ "$real" != "/" && "$real" != "/data" && "$real" != "/opt" ]] || deploy_fail "拒绝删除宽泛目录"
  if [[ "$DEPLOY_DRY_RUN" == true ]]; then deploy_log "演练：清理 $real"; else rm -rf -- "$real"; fi
}

# 首次启用运行身份时旧 drop-in 可能不存在；回退需要恢复“原本不存在”的状态。
deploy_backup_optional_config() {
  local source="$1" backup="$2"
  if [[ -f "$source" ]]; then cp -a -- "$source" "$backup"; else : > "$backup.absent"; fi
}
deploy_restore_optional_config() {
  local target="$1" backup="$2"
  if [[ -f "$backup.absent" ]]; then
    rm -f -- "$target"
  else
    install -m 0644 "$backup" "$target"
  fi
}
