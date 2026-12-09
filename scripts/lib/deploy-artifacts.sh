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

deploy_can_reuse_web_build() {
  [[ "${DEPLOY_FAST:-false}" == true ]] || return 1
  local active_next="/opt/oi-manager/slots/web/.next-current"
  [[ -f "$active_next/BUILD_ID" && -n "${COMMIT:-}" ]] || return 1
  local prev_commit
  prev_commit="$(tr -d '[:space:]' < "$active_next/BUILD_ID" 2>/dev/null || true)"
  [[ "$prev_commit" =~ ^[0-9a-f]{40}$ ]] || return 1
  git -C "$DEPLOY_ROOT" cat-file -e "$prev_commit^{commit}" 2>/dev/null || return 1
  git -C "$DEPLOY_ROOT" diff --quiet "$prev_commit" "$COMMIT" -- \
    apps/web packages/contracts packages/shared packages/judge-protocol pnpm-lock.yaml package.json 2>/dev/null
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
  deploy_safe_remove_generated "$DEPLOY_ROOT/apps/server/dist" "$DEPLOY_ROOT/apps/server/dist"
  deploy_safe_remove_generated "$DEPLOY_ROOT/packages/contracts/dist" "$DEPLOY_ROOT/packages/contracts/dist"
  deploy_safe_remove_generated "$DEPLOY_ROOT/packages/shared/dist" "$DEPLOY_ROOT/packages/shared/dist"
  deploy_safe_remove_generated "$DEPLOY_ROOT/packages/judge-protocol/dist" "$DEPLOY_ROOT/packages/judge-protocol/dist"
  cd "$DEPLOY_ROOT"
  if [[ "${DEPLOY_PNPM_INSTALLED:-false}" != true ]]; then
    pnpm install --frozen-lockfile --prefer-offline
  fi
  pnpm workspace:check
  pnpm --filter @carits/oi-manager-judge-protocol build
  pnpm --filter @oi-manager/contracts build
  pnpm --filter @oi-manager/shared build
  deploy_reset_prisma_client
  pnpm --filter server exec prisma generate --schema prisma/schema.prisma
  # 上方已完成 workspace:check、contracts、shared 与 prisma generate，直接编译 server，避免 prebuild 重复执行。
  pnpm --filter server exec tsc

  if deploy_can_reuse_web_build; then
    local active_next="/opt/oi-manager/slots/web/.next-current"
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
deploy_stage_release() {
  local release="$1"
  if [[ "$DEPLOY_DRY_RUN" == true ]]; then deploy_log "演练：创建发布目录 $release"; export DEPLOY_RELEASE="$release"; return; fi
  mkdir -p "$release"
  rsync -a --delete --exclude='.git' --exclude='node_modules' --exclude='.next' --exclude='.next-*' --exclude='apps/server/dist' --exclude='packages/*/dist' "$DEPLOY_ROOT/" "$release/"
  mkdir -p "$release/apps/server" "$release/apps/web" "$release/packages/contracts" "$release/packages/shared" "$release/packages/judge-protocol"
  rsync -a "$DEPLOY_ROOT/apps/server/dist/" "$release/apps/server/dist/"
  rsync -a "$DEPLOY_ROOT/packages/contracts/dist/" "$release/packages/contracts/dist/"
  rsync -a "$DEPLOY_ROOT/packages/shared/dist/" "$release/packages/shared/dist/"
  rsync -a "$DEPLOY_ROOT/packages/judge-protocol/dist/" "$release/packages/judge-protocol/dist/"
  if [[ "${DEPLOY_FAST:-false}" == true ]]; then
    deploy_copy_node_modules "$DEPLOY_ROOT/apps/web/.next-candidate" "$release/apps/web/.next-current"
  else
    rsync -a "$DEPLOY_ROOT/apps/web/.next-candidate/" "$release/apps/web/.next-current/"
  fi
  # 制品携带本次安装的依赖和 Prisma Client，不依赖工作树中的可变链接。
  deploy_copy_node_modules "$DEPLOY_ROOT/node_modules" "$release/node_modules"
  deploy_copy_node_modules "$DEPLOY_ROOT/apps/server/node_modules" "$release/apps/server/node_modules"
  deploy_copy_node_modules "$DEPLOY_ROOT/apps/web/node_modules" "$release/apps/web/node_modules"
  for package in contracts shared judge-protocol; do
    deploy_copy_node_modules "$DEPLOY_ROOT/packages/$package/node_modules" "$release/packages/$package/node_modules"
  done
  export DEPLOY_RELEASE="$release"
}
