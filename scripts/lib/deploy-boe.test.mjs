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

test('Release 清理默认保留当前活动版本与最近 3 个稳定 Release', () => {
  const temporary = mkdtempSync(path.join(tmpdir(), 'oi-deploy-cleanup-'));
  try {
    const result = bash(`
      set -e
      mkdir -p "$TMP/releases/.staging" "$TMP/deployments" "$TMP/slots" "$TMP/systemd"
      for stamp in 20261210000001 20261211000001 20261212000001 20261213000001 20261214000001; do
        rel="$TMP/releases/develop-aaa-$stamp"
        mkdir -p "$rel"
        printf '{"status":"succeeded","release":"%s","completedAt":"%s"}\n' "$rel" "$stamp" > "$TMP/deployments/$stamp.json"
      done
      source scripts/lib/deploy-common.sh
      source scripts/lib/deploy-cleanup.sh
      deploy_cleanup_old_artifacts "$TMP/releases/develop-aaa-20261214000001"
      ls -1 "$TMP/releases" | grep -v '^\\.staging$' | sort
    `, {
      TMP: temporary,
      OI_MANAGER_ROOT: root,
      OI_MANAGER_RELEASE_ROOT: path.join(temporary, 'releases'),
      OI_MANAGER_DEPLOYMENTS_DIR: path.join(temporary, 'deployments'),
      OI_MANAGER_SLOTS_DIR: path.join(temporary, 'slots'),
      OI_MANAGER_SYSTEMD_DIR: path.join(temporary, 'systemd'),
      OI_MANAGER_KEEP_RELEASES: '3',
      DEPLOY_DRY_RUN: 'false',
    });
    assert.equal(result.status, 0, result.stderr);
    const kept = result.stdout.trim().split(/\r?\n/).filter(line => line.startsWith('develop-aaa-'));
    assert.deepEqual(kept, [
      'develop-aaa-20261211000001',
      'develop-aaa-20261212000001',
      'develop-aaa-20261213000001',
      'develop-aaa-20261214000001',
    ]);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('蓝绿发布顺序、双槽位 Web、锁内代码同步与人工恢复脚本满足契约', () => {
  const prod = readFileSync(path.join(root, 'scripts/deploy-production.sh'), 'utf8');
  const switcher = readFileSync(path.join(root, 'scripts/lib/deploy-switch.sh'), 'utf8');
  const artifacts = readFileSync(path.join(root, 'scripts/lib/deploy-artifacts.sh'), 'utf8');
  const restore = readFileSync(path.join(root, 'scripts/deploy-restore.sh'), 'utf8');
  const identity = readFileSync(path.join(root, 'scripts/install-runtime-identity.sh'), 'utf8');

  // 1. staging 原子晋升
  assert.match(artifacts, /staging_dir="\$staging_root\/.*"/);
  assert.match(artifacts, /mv -T -- "\$staging_dir" "\$release"/);
  // 2. Web 双槽位（3000 / 3001）且先验证双候选再切流
  assert.match(identity, /web:3000\|web:3001/);
  assert.match(switcher, /oi-manager-web@\$web_candidate\.service/);
  const activateBody = switcher.slice(switcher.indexOf('deploy_activate_release_blue_green()'));
  assert.ok(activateBody.indexOf('deploy_wait_web_readiness') < activateBody.indexOf('deploy_switch_nginx_web_upstream "$web_candidate"'));
  assert.ok(activateBody.indexOf('deploy_wait_readiness') < activateBody.indexOf('mv -f -- "$api_active_file.next.$$" "$api_active_file"'));
  // 3. 普通发布默认不无条件重启 Judge
  assert.match(switcher, /DEPLOY_RESTART_JUDGE:-false/);
  assert.match(prod, /--sync-commit/);
  // 4. 默认最小增量构建：按变更复用 Server 或 Web 制品，并默认保留最近 3 个稳定 Release
  assert.match(prod, /FAST_DEPLOY="\$\{OI_MANAGER_FAST_DEPLOY:-true\}"/);
  assert.match(artifacts, /deploy_can_reuse_server_build/);
  assert.match(artifacts, /deploy_can_reuse_web_build/);
  // 5. 人工恢复脚本共用部署锁、支持 --list 和人工确认
  assert.ok(restore.includes('/run/lock/oi-manager-production-deploy.lock'));
  assert.ok(restore.includes('deploy_verify_release_integrity'));
  assert.ok(restore.includes('deploy_activate_release_blue_green'));
  // 6. 跨分支快进合并后的同一提交应直接复用已验证 Release，而非因分支前缀不同重新构建触发清单冲突
  assert.ok(prod.includes('/opt/oi-manager/releases/*-"$SHORT_COMMIT"-*'));
  assert.ok(prod.indexOf('REUSED_RELEASE=""') < prod.indexOf('deploy_build_artifacts'));
});

test('BOE 快速、全量和数据交付均不备份，其他环境保留原备份流程', () => {
  const source = readFileSync(path.join(root, 'scripts/deploy-production.sh'), 'utf8');
  const control = source.match(/if \[\[ "\$BOE_COORDINATED" == true \]\]; then\n  export DEPLOY_BACKUP_FILE="skipped-boe"[\s\S]*?\nfi/);
  assert.ok(control);
  for (const [boe, fast, expected] of [['true','true','skipped-boe'], ['true','false','skipped-boe'],
    ['false','true','skipped-fast'], ['false','false','called']]) {
    const result = bash(`
      deploy_log() { :; }
      deploy_prisma_backup() { DEPLOY_BACKUP_FILE=called; }
      ${control[0]}
      printf '%s' "$DEPLOY_BACKUP_FILE"
    `, { BOE_COORDINATED: boe, FAST_DEPLOY: fast });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, expected);
  }
  for (const name of ['deploy-boe-cohort.sh', 'boe-home-migration.cjs']) {
    assert.doesNotMatch(readFileSync(path.join(root, 'scripts/lib', name), 'utf8'), /deploy_prisma_backup|pg_dump|DEPLOY_BACKUP_FILE/);
  }
});
