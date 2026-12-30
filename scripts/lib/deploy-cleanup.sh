#!/usr/bin/env bash
set -Eeuo pipefail

# 保留当前活动版本 + 最近 N 个历史稳定 Release（默认 3 个），其余未被引用的旧制品才允许清理。
deploy_cleanup_old_artifacts() {
  local active="$1"
  local keep_count="${OI_MANAGER_KEEP_RELEASES:-3}"
  local deployments_dir="${OI_MANAGER_DEPLOYMENTS_DIR:-/var/lib/oi-manager-runtime/deployments}"
  local slots_dir="${OI_MANAGER_SLOTS_DIR:-/opt/oi-manager/slots}"
  local systemd_dir="${OI_MANAGER_SYSTEMD_DIR:-/etc/systemd/system}"
  local base
  base="$(realpath -m "$RELEASE_ROOT")"
  [[ "$active" == "$base"/* ]] || deploy_fail "活动发布不在白名单内"
  [[ "$keep_count" =~ ^[1-9][0-9]*$ ]] || deploy_fail "非法的历史版本保留数量：$keep_count"

  local -A keep_map=()
  keep_map["$active"]=1

  # 1. 优先从部署历史记录中挑选最近 keep_count 个成功稳定的 Release。
  local kept_history=0
  if [[ -d "$deployments_dir" ]]; then
    while IFS= read -r rel; do
      [[ -n "$rel" && -d "$rel" ]] || continue
      [[ "$rel" == "$base"/* && "$rel" != "$base/.staging" ]] || continue
      if [[ -z "${keep_map[$rel]:-}" ]]; then
        keep_map["$rel"]=1
        kept_history=$((kept_history + 1))
        [[ "$kept_history" -ge "$keep_count" ]] && break
      fi
    done < <(node - "$deployments_dir" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
const files = fs.readdirSync(dir).filter(name => /^\d{14}\.json$/.test(name)).sort().reverse();
const seen = new Set();
for (const file of files) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    if (data.status !== 'succeeded' || typeof data.release !== 'string' || !data.release) continue;
    if (seen.has(data.release)) continue;
    seen.add(data.release);
    process.stdout.write(data.release + '\n');
  } catch {}
}
NODE
    )
  fi

  # 2. 若历史记录不足 keep_count 条，按目录名倒序补充保留最新的有效 Release。
  if [[ "$kept_history" -lt "$keep_count" ]]; then
    while IFS= read -r dir; do
      [[ "$dir" == "$base/.staging" || "${dir##*/}" == judge-* || -n "${keep_map[$dir]:-}" ]] && continue
      keep_map["$dir"]=1
      kept_history=$((kept_history + 1))
      [[ "$kept_history" -ge "$keep_count" ]] && break
    done < <(find "$base" -mindepth 1 -maxdepth 1 -type d -print | sort -r)
  fi

  if [[ "$DEPLOY_DRY_RUN" == true ]]; then
    while IFS= read -r dir; do
      [[ "$dir" == "$base/.staging" || "${dir##*/}" == judge-* || -n "${keep_map[$dir]:-}" ]] && continue
      printf '%s\n' "$dir"
    done < <(find "$base" -mindepth 1 -maxdepth 1 -type d -print | sort)
    return 0
  fi

  # 清理超过 60 分钟的残留 .staging 失败目录。
  if [[ -d "$base/.staging" ]]; then
    find "$base/.staging" -mindepth 1 -maxdepth 1 -type d -mmin +60 -exec rm -rf -- {} + 2>/dev/null || true
  fi

  while IFS= read -r dir; do
    [[ "$dir" == "$base/.staging" || "${dir##*/}" == judge-* || -n "${keep_map[$dir]:-}" ]] && continue
    [[ "$dir" == "$base"/* ]] || deploy_fail "清理路径越界"
    if [[ -d "$slots_dir" ]] && find "$slots_dir" -maxdepth 1 -type l -exec readlink -f {} + 2>/dev/null | grep -Fxq "$dir"; then
      deploy_log "跳过清理：发布仍被运行槽位引用：$dir"
      continue
    fi
    if [[ -d "$systemd_dir" ]] && grep -R -F -q -- "$dir" "$systemd_dir"/oi-manager*.service "$systemd_dir"/oi-manager*.service.d 2>/dev/null; then
      deploy_log "跳过清理：发布仍被 systemd 配置引用：$dir"
      continue
    fi
    local in_use=false
    while IFS= read -r pid; do
      [[ -n "$pid" ]] || continue
      local cwd
      cwd="$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)"
      if [[ "$cwd" == "$dir" || "$cwd" == "$dir"/* ]]; then
        deploy_log "跳过清理：发布仍被运行进程引用：$dir (pid=$pid)"
        in_use=true
        break
      fi
    done < <(pgrep -f '/opt/oi-manager|/data/oi-manager' 2>/dev/null || true)
    [[ "$in_use" == true ]] && continue
    rm -rf -- "$dir"
    deploy_log "已清理过期旧制品：$dir"
  done < <(find "$base" -mindepth 1 -maxdepth 1 -type d -print | sort)
}
