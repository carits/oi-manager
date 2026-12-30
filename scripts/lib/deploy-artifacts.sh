#!/usr/bin/env bash
set -Eeuo pipefail
deploy_reset_prisma_client() {
  local client
  client="$(node - "$DEPLOY_ROOT" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const pkg = fs.realpathSync(require.resolve('@prisma/client/package.json', { paths: [path.join(process.argv[2], 'apps/server')] }));
process.stdout.write(path.join(path.dirname(path.dirname(path.dirname(pkg))), '.prisma/client'));
NODE
)"
  [[ "$client" == "$DEPLOY_ROOT/node_modules/.pnpm/"*"/node_modules/.prisma/client" ]] || deploy_fail "Prisma 生成目录不在当前工作树白名单内"
  deploy_safe_remove_generated "$client" "$client"
}

deploy_copy_node_modules() {
  local src="$1" dst="$2"
  if [[ "${DEPLOY_FAST:-false}" == true ]]; then
    if cp -al "$src" "$dst" 2>/dev/null; then
      return 0
    fi
    rm -rf "$dst"
  fi
  cp -a "$src" "$dst"
}

deploy_active_web_next_dir() {
  local active_file="${WEB_ACTIVE_UPSTREAM_FILE:-/data/oi-manager/config/web-active-upstream}"
  local active_port=""
  if [[ -f "$active_file" ]]; then
    active_port="$(tr -d '[:space:]' < "$active_file" 2>/dev/null || true)"
  fi
  if [[ "$active_port" == 3000 || "$active_port" == 3001 ]] && [[ -f "/opt/oi-manager/slots/web-$active_port/.next-current/BUILD_ID" ]]; then
    printf '%s\n' "/opt/oi-manager/slots/web-$active_port/.next-current"
    return 0
  fi
  if [[ -f "/opt/oi-manager/slots/web/.next-current/BUILD_ID" ]]; then
    printf '%s\n' "/opt/oi-manager/slots/web/.next-current"
    return 0
  fi
  return 1
}

deploy_can_reuse_web_build() {
  [[ "${DEPLOY_FAST:-false}" == true ]] || return 1
  local active_next
  active_next="$(deploy_active_web_next_dir)" || return 1
  [[ -f "$active_next/BUILD_ID" && -n "${COMMIT:-}" ]] || return 1
  local prev_commit
  prev_commit="$(tr -d '[:space:]' < "$active_next/BUILD_ID" 2>/dev/null || true)"
  [[ "$prev_commit" =~ ^[0-9a-f]{40}$ ]] || return 1
  git -C "$DEPLOY_ROOT" cat-file -e "$prev_commit^{commit}" 2>/dev/null || return 1
  git -C "$DEPLOY_ROOT" diff --quiet "$prev_commit" "$COMMIT" -- \
    apps/web packages/contracts packages/shared packages/judge-protocol pnpm-lock.yaml package.json 2>/dev/null
}

deploy_can_reuse_server_build() {
  [[ "${DEPLOY_FAST:-false}" == true ]] || return 1
  local marker="$DEPLOY_ROOT/apps/server/dist/.build-commit"
  [[ -f "$marker" && -f "$DEPLOY_ROOT/apps/server/dist/index.js" && -n "${COMMIT:-}" ]] || return 1
  [[ -f "$DEPLOY_ROOT/packages/contracts/dist/index.js" && -f "$DEPLOY_ROOT/packages/shared/dist/index.js" && -f "$DEPLOY_ROOT/packages/judge-protocol/dist/index.js" ]] || return 1
  local prev_commit
  prev_commit="$(tr -d '[:space:]' < "$marker" 2>/dev/null || true)"
  [[ "$prev_commit" =~ ^[0-9a-f]{40}$ ]] || return 1
  git -C "$DEPLOY_ROOT" cat-file -e "$prev_commit^{commit}" 2>/dev/null || return 1
  git -C "$DEPLOY_ROOT" diff --quiet "$prev_commit" "$COMMIT" -- \
    apps/server packages/contracts packages/shared packages/judge-protocol pnpm-lock.yaml package.json 2>/dev/null
}

deploy_build_artifacts() {
  local web="$DEPLOY_ROOT/apps/web"
  if [[ "$DEPLOY_DRY_RUN" == true ]]; then deploy_log "演练：清理生成目录并构建全部组件"; return; fi

  local saved_next_cache=""
  if [[ "${DEPLOY_FAST:-false}" == true && -d "$web/.next-candidate/cache" ]]; then
    saved_next_cache="$DEPLOY_ROOT/.next-build-cache-tmp"
    rm -rf "$saved_next_cache"
    mv "$web/.next-candidate/cache" "$saved_next_cache"
  fi

  deploy_safe_remove_generated "$web/.next-candidate" "$web/.next-candidate"
  deploy_safe_remove_generated "$web/.next" "$web/.next"
  cd "$DEPLOY_ROOT"
  if [[ "${DEPLOY_PNPM_INSTALLED:-false}" != true ]]; then
    pnpm install --frozen-lockfile --prefer-offline
  fi
  if deploy_can_reuse_server_build; then
    deploy_log "快速发布：后端与共享包无变更，复用已构建 Server 制品"
  else
    deploy_safe_remove_generated "$DEPLOY_ROOT/apps/server/dist" "$DEPLOY_ROOT/apps/server/dist"
    deploy_safe_remove_generated "$DEPLOY_ROOT/packages/contracts/dist" "$DEPLOY_ROOT/packages/contracts/dist"
    deploy_safe_remove_generated "$DEPLOY_ROOT/packages/shared/dist" "$DEPLOY_ROOT/packages/shared/dist"
    deploy_safe_remove_generated "$DEPLOY_ROOT/packages/judge-protocol/dist" "$DEPLOY_ROOT/packages/judge-protocol/dist"
    pnpm workspace:check
    pnpm --filter @carits/oi-manager-judge-protocol build
    pnpm --filter @oi-manager/contracts build
    pnpm --filter @oi-manager/shared build
    deploy_reset_prisma_client
    pnpm --filter server exec prisma generate --schema prisma/schema.prisma
    # 上方已完成 workspace:check、contracts、shared 与 prisma generate，直接编译 server，避免 prebuild 重复执行。
    pnpm --filter server exec tsc
    printf '%s\n' "$COMMIT" > "$DEPLOY_ROOT/apps/server/dist/.build-commit"
  fi

  if deploy_can_reuse_web_build; then
    local active_next
    active_next="$(deploy_active_web_next_dir)"
    deploy_log "快速发布：前端与共享契约无变更，复用已构建 Web 制品"
    deploy_copy_node_modules "$active_next" "$web/.next-candidate"
    rm -rf "$saved_next_cache"
  else
    if [[ -n "$saved_next_cache" && -d "$saved_next_cache" ]]; then
      mkdir -p "$web/.next-candidate"
      mv "$saved_next_cache" "$web/.next-candidate/cache"
    fi
    APP_ENV=development CSP_MODE=off NODE_ENV=production NEXT_DIST_DIR=.next-candidate NEXT_BUILD_ID="$COMMIT" pnpm --filter web build
  fi
  [[ -f "$web/.next-candidate/BUILD_ID" ]] || deploy_fail "Web BUILD_ID 缺失"
  [[ -f "$DEPLOY_ROOT/apps/server/dist/index.js" ]] || deploy_fail "Server dist/index.js 缺失"
}

# 校验一个 Release 目录（staging 或正式目录）的必要产物与 4 份运行清单完整性。
deploy_verify_release_integrity() {
  local target_dir="$1"
  local expected_commit="${2:-}"
  [[ -d "$target_dir" ]] || deploy_fail "Release 目录不存在：$target_dir"
  [[ -f "$target_dir/apps/server/dist/index.js" ]] || deploy_fail "Release 缺少 Server 入口：$target_dir/apps/server/dist/index.js"
  [[ -f "$target_dir/apps/server/dist/background-worker.js" ]] || deploy_fail "Release 缺少 Worker 入口"
  [[ -f "$target_dir/apps/server/dist/background-executor.js" ]] || deploy_fail "Release 缺少 Executor 入口"
  [[ -f "$target_dir/apps/web/.next-current/BUILD_ID" ]] || deploy_fail "Release 缺少 Web BUILD_ID"
  [[ -f "$target_dir/apps/web/node_modules/next/dist/bin/next" ]] || deploy_fail "Release 缺少 Next 运行入口"
  [[ -f "$target_dir/scripts/lib/runtime-identity.mjs" ]] || deploy_fail "Release 缺少运行身份校验库"

  node --input-type=module - "$target_dir" "$expected_commit" <<'NODE'
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [releaseDir, expectedCommit] = process.argv.slice(2);
const { validateManifest } = await import(pathToFileURL(path.join(releaseDir, 'scripts/lib/runtime-identity.mjs')));
const checks = [
  ['api', 'apps/server/dist/index.js', 'apps/server/release-identity-api.json'],
  ['worker', 'apps/server/dist/background-worker.js', 'apps/server/release-identity-worker.json'],
  ['executor', 'apps/server/dist/background-executor.js', 'apps/server/release-identity-executor.json'],
  ['web', 'apps/web/node_modules/next/dist/bin/next', 'apps/web/release-identity-web.json'],
];

let firstCommit = null;
for (const [component, entry, relManifest] of checks) {
  const manifestPath = path.join(releaseDir, relManifest);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  validateManifest(manifest, releaseDir, component, entry);
  if (firstCommit === null) firstCommit = manifest.commit;
  if (manifest.commit !== firstCommit) {
    throw new Error(`Release 内组件 ${component} 提交号不一致：${manifest.commit} !== ${firstCommit}`);
  }
  if (expectedCommit && manifest.commit !== expectedCommit) {
    throw new Error(`Release 内组件 ${component} 提交号不匹配期望值：${manifest.commit} !== ${expectedCommit}`);
  }
}
NODE
}

deploy_stage_release() {
  local release="$1"
  if [[ "$DEPLOY_DRY_RUN" == true ]]; then deploy_log "演练：在 .staging 构造并原子晋升发布目录 $release"; export DEPLOY_RELEASE="$release"; return; fi

  local release_parent staging_root staging_dir
  release_parent="$(dirname "$release")"
  staging_root="$release_parent/.staging"
  mkdir -p "$staging_root"
  staging_dir="$staging_root/$(basename "$release").$$"
  rm -rf -- "$staging_dir"
  mkdir -p "$staging_dir"

  local cleanup_staging=true
  trap 'if [[ "${cleanup_staging:-false}" == true && -n "${staging_dir:-}" ]]; then rm -rf -- "$staging_dir"; fi' ERR

  if [[ "${DEPLOY_BOE_COORDINATED:-false}" == true ]]; then
    git -C "$DEPLOY_ROOT" archive "$COMMIT" | tar -xf - -C "$staging_dir"
  else
    rsync -a --delete --exclude='.git' --exclude='node_modules' --exclude='.next' --exclude='.next-*' --exclude='apps/server/dist' --exclude='packages/*/dist' "$DEPLOY_ROOT/" "$staging_dir/"
  fi
  mkdir -p "$staging_dir/apps/server" "$staging_dir/apps/web" "$staging_dir/packages/contracts" "$staging_dir/packages/shared" "$staging_dir/packages/judge-protocol"
  rsync -a "$DEPLOY_ROOT/apps/server/dist/" "$staging_dir/apps/server/dist/"
  rsync -a "$DEPLOY_ROOT/packages/contracts/dist/" "$staging_dir/packages/contracts/dist/"
  rsync -a "$DEPLOY_ROOT/packages/shared/dist/" "$staging_dir/packages/shared/dist/"
  rsync -a "$DEPLOY_ROOT/packages/judge-protocol/dist/" "$staging_dir/packages/judge-protocol/dist/"
  if [[ "${DEPLOY_FAST:-false}" == true ]]; then
    deploy_copy_node_modules "$DEPLOY_ROOT/apps/web/.next-candidate" "$staging_dir/apps/web/.next-current"
  else
    rsync -a "$DEPLOY_ROOT/apps/web/.next-candidate/" "$staging_dir/apps/web/.next-current/"
  fi
  # 制品携带本次安装的依赖和 Prisma Client，不依赖工作树中的可变链接。
  deploy_copy_node_modules "$DEPLOY_ROOT/node_modules" "$staging_dir/node_modules"
  deploy_copy_node_modules "$DEPLOY_ROOT/apps/server/node_modules" "$staging_dir/apps/server/node_modules"
  deploy_copy_node_modules "$DEPLOY_ROOT/apps/web/node_modules" "$staging_dir/apps/web/node_modules"
  for package in contracts shared judge-protocol; do
    deploy_copy_node_modules "$DEPLOY_ROOT/packages/$package/node_modules" "$staging_dir/packages/$package/node_modules"
  done

  if [[ "${DEPLOY_GENERATE_MANIFESTS:-true}" == true ]]; then
    local server_inputs=(apps/server/dist packages/contracts/dist packages/shared/dist packages/judge-protocol/dist packages/judge-protocol/package.json apps/server/prisma/schema.prisma pnpm-lock.yaml scripts/api-router.mjs deploy/judge-data-relay.mjs)
    local component entry
    for component in api worker executor; do
      case "$component" in
        api) entry=apps/server/dist/index.js;;
        worker) entry=apps/server/dist/background-worker.js;;
        executor) entry=apps/server/dist/background-executor.js;;
      esac
      node "$DEPLOY_ROOT/scripts/create-runtime-manifest.mjs" "$component" "$entry" "$staging_dir/apps/server/release-identity-$component.json" "${server_inputs[@]}"
    done
    deploy_atomic_symlink "$DEPLOY_ROOT/apps/web/.next-candidate" "$DEPLOY_ROOT/apps/web/.next-current"
    node "$DEPLOY_ROOT/scripts/create-runtime-manifest.mjs" web apps/web/node_modules/next/dist/bin/next "$staging_dir/apps/web/release-identity-web.json" apps/web/.next-current apps/web/next.config.js pnpm-lock.yaml
    deploy_verify_release_integrity "$staging_dir" "${COMMIT:-}"
  fi

  # 同文件系统原子改名，确保正式 Release 目录不会出现半成品。
  mv -T -- "$staging_dir" "$release"
  cleanup_staging=false
  trap - ERR
  export DEPLOY_RELEASE="$release"
}
