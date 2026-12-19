#!/usr/bin/env bash
set -Eeuo pipefail
deploy_pg() {
  if [[ -n "${OI_MANAGER_DB_CONTAINER:-}" ]]; then
    docker exec -i "$OI_MANAGER_DB_CONTAINER" "$@"
  else
    "$@"
  fi
}
deploy_prisma_backup() {
  local env_file="${OI_MANAGER_SERVER_ENV:-/data/oi-manager/config/server.env}" backup_dir="${OI_MANAGER_BACKUP_DIR:-/data/backups/oi-manager/automatic}"
  [[ -f "$env_file" ]] || deploy_fail "找不到数据库配置：$env_file"
  local db_url; db_url="$(source "$env_file"; printf '%s' "${DATABASE_URL:-}")"
  [[ -n "$db_url" ]] || deploy_fail "DATABASE_URL 未配置"
  local pg_url="${db_url%%\?*}"
  mkdir -p "$backup_dir"; chmod 700 "$backup_dir"
  local stamp backup tmp manifest; stamp="$(date +%Y%m%d_%H%M%S)"; backup="$backup_dir/oi_manager_$stamp.dump"; tmp="$backup.tmp.$$"; manifest="$backup.manifest.json"
  export DEPLOY_BACKUP_FILE="$backup"
  if [[ "$DEPLOY_DRY_RUN" == true ]]; then deploy_log "演练：生成并验证 PostgreSQL 备份 $backup"; return; fi
  # Some production images ship libpq client tools without pg_isready.
  # Use the same DATABASE_URL through psql as a semantic readiness probe;
  # do not turn a missing convenience binary into a false deployment outage.
  if command -v pg_isready >/dev/null 2>&1; then
    deploy_pg pg_isready -d "$pg_url" >/dev/null || deploy_fail "PostgreSQL 不可用"
  else
    deploy_pg psql "$pg_url" -v ON_ERROR_STOP=1 -tAc 'select 1' >/dev/null || deploy_fail "PostgreSQL 不可用"
  fi
  # 使用标准流，容器不需要挂载或复制宿主机备份目录。
  deploy_pg pg_dump --dbname="$pg_url" --format=custom > "$tmp"
  [[ -s "$tmp" ]] || deploy_fail "数据库备份为空"
  deploy_pg pg_restore --list < "$tmp" >/dev/null || deploy_fail "数据库备份无法读取"
  local sha size tables migrations; sha="$(deploy_sha256 "$tmp")"; size="$(stat -c '%s' "$tmp")"
  tables="$(deploy_pg psql "$pg_url" -tAc "select count(*) from pg_tables where schemaname='public'")"; migrations="$(deploy_pg psql "$pg_url" -tAc 'select count(*) from public._prisma_migrations')"
  mv -f -- "$tmp" "$backup"
  printf '{"schemaVersion":1,"createdAt":"%s","backup":"%s","sha256":"%s","size":%s,"tables":%s,"migrations":%s}\n' "$(date --iso-8601=seconds)" "$(basename "$backup")" "$sha" "$size" "$tables" "$migrations" > "$manifest"
  chmod 600 "$backup" "$manifest"; deploy_log "数据库备份已验证：$backup sha256=$sha"
}
deploy_prisma_migrate() {
  local schema="$DEPLOY_ROOT/apps/server/prisma/schema.prisma"; [[ -f "$schema" ]] || deploy_fail "找不到 Prisma Schema"
  if [[ "$DEPLOY_DRY_RUN" == true ]]; then deploy_log "演练：prisma migrate status、migrate deploy、generate"; return; fi
  (
    set -a; source "${OI_MANAGER_SERVER_ENV:-/data/oi-manager/config/server.env}"; set +a; cd "$DEPLOY_ROOT"
    local status_output status_code
    set +e
    status_output="$(pnpm --filter server exec prisma migrate status --schema "$schema" 2>&1)"
    status_code=$?
    set -e
    printf '%s\n' "$status_output"
    if (( status_code != 0 )) && ! grep -Eq 'Following migrations? have not yet been applied' <<<"$status_output"; then
      deploy_fail "Prisma 迁移状态检查失败"
    fi
    if [[ "${DEPLOY_FAST:-false}" == true && "$status_code" -eq 0 ]]; then
      deploy_log "快速发布：无待执行数据库迁移，跳过重复 migrate deploy 与 prisma generate"
      return 0
    fi
    pnpm --filter server exec prisma migrate deploy --schema "$schema"
    pnpm --filter server exec prisma generate --schema "$schema"
  )
}

deploy_check_testdata() {
  if [[ "$DEPLOY_DRY_RUN" == true ]]; then
    deploy_log "演练：只读检查测试数据完整性（不执行历史修复）"
    return
  fi
  (
    set -a; source "${OI_MANAGER_SERVER_ENV:-/data/oi-manager/config/server.env}"; set +a
    cd "$DEPLOY_ROOT/apps/server"
    # The checker only validates database invariants. It must not inspect the
    # API host directory in fixed-Judge mode or mutate any row during release.
    pnpm exec tsx scripts/reconcile-testdata.ts --strict
  )
}
