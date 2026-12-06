import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import vm from 'node:vm';
const root = path.resolve(import.meta.dirname, '../..');
function bash(script, env = {}) {
  return spawnSync('bash', ['-c', script], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
}

test('数据库命令使用显式容器且保持参数边界', () => {
  const result = bash(`
    source scripts/lib/deploy-prisma.sh
    docker() { printf '%s\\n' "$@"; }
    OI_MANAGER_DB_CONTAINER=boe-postgres
    deploy_pg pg_dump '--dbname=postgresql://example/db?application_name=a b' --format=custom
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'), ['exec', '-i', 'boe-postgres', 'pg_dump', '--dbname=postgresql://example/db?application_name=a b', '--format=custom']);
});

test('主机数据库模式不依赖 Docker', () => {
  const result = bash(`
    source scripts/lib/deploy-prisma.sh
    unset OI_MANAGER_DB_CONTAINER
    pg_isready() { printf '%s\\n' "$@"; }
    deploy_pg pg_isready -d example
  `);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '-d\nexample\n');
});

test('带引号的数据库配置能够生成并校验宿主机备份', () => {
  const temporary = mkdtempSync(path.join(tmpdir(), 'oi-deploy-boe-test-'));
  try {
    const envFile = path.join(temporary, 'server.env');
    writeFileSync(envFile, 'DATABASE_URL="postgresql://test:test@localhost:5432/test?schema=public"\n');
    const result = bash(`
      set -e
      source scripts/lib/deploy-common.sh
      source scripts/lib/deploy-prisma.sh
      docker() {
        case "$4" in
          pg_isready) [[ "$6" == postgresql://test:test@localhost:5432/test ]] || return 91;;
          pg_dump|psql) [[ "$5" == *postgresql://test:test@localhost:5432/test* ]] || return 91;;
        esac
        case "$4" in
          pg_isready) return 0;;
          pg_dump) printf 'PGDMP-fixture';;
          pg_restore) [[ "$(cat)" == PGDMP-fixture ]];;
          psql) printf '1\\n';;
          *) return 92;;
        esac
      }
      deploy_prisma_backup
      printf 'BACKUP=%s\\n' "$DEPLOY_BACKUP_FILE"
    `, { OI_MANAGER_ROOT: root, OI_MANAGER_DB_CONTAINER: 'test-postgres', OI_MANAGER_SERVER_ENV: envFile, OI_MANAGER_BACKUP_DIR: temporary, DEPLOY_DRY_RUN: 'false' });
    assert.equal(result.status, 0, result.stderr);
    const backup = result.stdout.match(/^BACKUP=(.+)$/m)?.[1];
    assert.ok(backup);
    assert.equal(readFileSync(backup, 'utf8'), 'PGDMP-fixture');
    const manifest = JSON.parse(readFileSync(backup + '.manifest.json', 'utf8'));
    assert.equal(manifest.size, 13);
    assert.match(manifest.sha256, /^[a-f0-9]{64}$/);
    assert.equal(result.stdout.includes('test:test'), false);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('监控快照接受正式制品目录并拒绝越界目录', () => {
  const source = readFileSync(path.join(root, 'scripts/export-ops-runtime-snapshot.mjs'), 'utf8').replace(/^import .+$/gm, '');
  const metrics = { schemaVersion: 2, generatedAt: new Date().toISOString(), window: { startedAt: new Date(Date.now() - 1000).toISOString() }, endpoints: [{ count: 2, status5xx: 0, p95Ms: 3 }], runtimeEvents: { series: [] } };
  for (const directory of ['/opt/oi-manager/releases/main-d57dfdff8458-20261025111909/apps/server', '/data/oi-manager-organization-root-entry/apps/server']) {
    let written;
    let metricsPath;
    vm.runInNewContext(source, {
      process: { argv: ['node', 'snapshot', '/active', '/tmp/runtime.json'], pid: 1 },
      path,
      execFileSync: () => directory,
      fs: {
        readFileSync: file => { if (file === '/active') return '3303'; metricsPath = file; return JSON.stringify(metrics); },
        writeFileSync: (_file, content) => { written = JSON.parse(content); },
        renameSync: () => {},
      },
      console: { log: () => {} },
    });
    assert.equal(written.quality, 'available');
    assert.equal(written.data.requestCount, 2);
    assert.equal(metricsPath, path.join(directory, '../../.run/metrics-3303.json'));
  }
  for (const directory of ['/tmp/apps/server', '/opt/oi-manager/releases/../etc/apps/server', '/data/oi-manager-../../apps/server']) {
    assert.throws(() => vm.runInNewContext(source, {
      process: { argv: ['node', 'snapshot', '/active', '/tmp/runtime.json'] },
      path,
      execFileSync: () => directory,
      fs: { readFileSync: () => '3303' },
    }), /活动 API 工作目录无效/);
  }
});

test('身份安装按组件使用清单入口而不是强制启动 API', () => {
  const source = readFileSync(path.join(root, 'scripts/install-runtime-identity.sh'), 'utf8');
  assert.ok(source.includes('worker|executor) WORK_DIR="$ROOT/apps/server"'));
  assert.ok(source.includes('web) WORK_DIR="$ROOT/apps/web"'));
  assert.ok(source.includes('$ENTRY $START_ARGS'));
  assert.equal(source.includes('PORT=%i'), false);
});

test('Judge 数据中继 unit 按发布环境渲染运行身份和 Node 路径', () => {
  const source = readFileSync(path.join(root, 'scripts/deploy-production.sh'), 'utf8');
  assert.match(source, /deploy_install_judge_data_relay\(\)/);
  assert.match(source, /User=%s\\n.*RUNTIME_USER/);
  assert.match(source, /Group=%s\\n.*RUNTIME_GROUP/);
  assert.match(source, /EnvironmentFile=%s\\n.*OI_MANAGER_SERVER_ENV/);
  assert.match(source, /ExecStart=%s \/opt\/oi-manager\/judge-data-relay\/server\.mjs/);
});
