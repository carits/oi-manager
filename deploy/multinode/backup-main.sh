#!/usr/bin/env bash
# 新主机的本机成对备份；不连接任何其他云主机。
set -euo pipefail
umask 077
test "$(id -u)" = 0
cd /
root=/data/oi-manager/backups/automatic
install -d -m 0700 "$root"
exec 9>/run/oi-manager-new-backup.lock
flock -n 9 || exit 0
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
pair="$root/pair-$stamp"
test ! -e "$pair"
mkdir -m 0700 "$pair"
# 数据库快照和文件归档期间短暂停止本新环境的写入服务，避免两份备份互相错位。
mapfile -t writers < <(systemctl list-units --type=service --state=active --plain --no-legend \
  'oi-manager-server@*.service' 'oi-manager-worker.service' 'oi-manager-executor@*.service' | awk '{print $1}')
resume_writers() {
  if ((${#writers[@]})); then
    systemctl start "${writers[@]}"
    writers=()
  fi
}
trap resume_writers EXIT
if ((${#writers[@]})); then systemctl stop "${writers[@]}"; fi
sudo -u postgres pg_dump -Fc oi_manager_new >"$pair/database.dump"
pg_restore --list "$pair/database.dump" >"$pair/restore-list.txt"
tar -C /data/oi-manager/storage -czf "$pair/storage.tar.gz" testdata uploads
tar -C /data/oi-manager -czf "$pair/config.tar.gz" config
resume_writers
tar -tzf "$pair/storage.tar.gz" >/dev/null
tar -tzf "$pair/config.tar.gz" >/dev/null
sha256sum "$pair/database.dump" "$pair/storage.tar.gz" "$pair/config.tar.gz" >"$pair/SHA256SUMS"
sha256sum -c "$pair/SHA256SUMS" >/dev/null
audit_db="oi_manager_backup_audit_${stamp,,}"
[[ "$audit_db" =~ ^oi_manager_backup_audit_[0-9]{8}t[0-9]{6}z$ ]]
sudo -u postgres createdb -O oi "$audit_db"
sudo -u postgres pg_restore --no-owner --role=oi -d "$audit_db" <"$pair/database.dump"
sudo -u postgres psql -X -d "$audit_db" -At -v ON_ERROR_STOP=1 >"$pair/restored-counts.txt" <<'SQL'
SELECT json_build_object(
  'users', (SELECT count(*) FROM "User"),
  'problems', (SELECT count(*) FROM "Problem"),
  'submissions', (SELECT count(*) FROM "Submission")
);
SQL
table_count="$(sudo -u postgres psql -X -d "$audit_db" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")"
test "$table_count" -gt 100
sudo -u postgres psql -X -d "$audit_db" -Atc 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;' >"$pair/restored-migrations.txt"
sudo -u postgres psql -X -d "$audit_db" -At -v ON_ERROR_STOP=1 >"$pair/restored-references.jsonl" <<'SQL'
SELECT json_build_object('path', 'testdata/' || "problemId" || '/' || "storageKey", 'sha256', sha256, 'size', size) FROM "TestdataObject"
UNION ALL
SELECT json_build_object('path', 'testdata/' || "storageKey", 'sha256', sha256, 'size', size) FROM "BlobObject"
UNION ALL
SELECT json_build_object('path', 'uploads/' || "relativePath" || '/' || "fileName", 'sha256', "sha256Hash", 'size', "fileSize") FROM "File" WHERE "storageType" = 'local' AND status = 'active';
SQL
# 该验证器必须安装为 root 所有的固定适配器，缺失时阻断，不执行可变源码目录脚本。
proof_helper=/usr/local/lib/oi-manager-ops-node/verify-backup-proof.py
test -f "$proof_helper"
test "$(stat -c '%U' "$proof_helper")" = root
test -z "$(find "$proof_helper" -maxdepth 0 -perm /022 -print)"
python3 "$proof_helper" "$pair"
# audit_db 由本次步骤独立创建，验证成功后只清理此临时验证库。
sudo -u postgres dropdb "$audit_db"
printf 'database=oi_manager_new\ncreated_at=%s\nrestore_verified=true\noff_host=false\n' "$stamp" >"$pair/manifest.txt"
touch "$pair/COMPLETE"
printf '成对备份及恢复检查通过：%s\n' "$pair"
