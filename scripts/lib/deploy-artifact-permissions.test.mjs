import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, symlinkSync, unlinkSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '../..');
function run(script, env = {}) {
  return spawnSync('bash', ['-c', script], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } });
}
function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), 'oi-deploy-permissions-'));
  const pkg = path.join(directory, 'node_modules/.pnpm/prisma-fixture/node_modules/@prisma/client');
  const generated = path.join(directory, 'node_modules/.pnpm/prisma-fixture/node_modules/.prisma/client');
  mkdirSync(pkg, { recursive: true });
  mkdirSync(path.join(directory, 'node_modules/@prisma'), { recursive: true });
  mkdirSync(path.join(directory, 'apps/server'), { recursive: true });
  writeFileSync(path.join(pkg, 'package.json'), '{"name":"@prisma/client"}');
  symlinkSync(pkg, path.join(directory, 'node_modules/@prisma/client'), 'dir');
  return { directory, pkg, generated };
}
test('严格调用者掩码不影响运行账号读取构建文件', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'oi-deploy-mask-'));
  try {
    const source = readFileSync(path.join(root, 'scripts/deploy-production.sh'), 'utf8');
    const header = source.slice(0, source.indexOf('ROOT_DIR='));
    const result = run(`umask 077\n${header}\nmkdir "$FIXTURE_DIR/generated"\nprintf test > "$FIXTURE_DIR/generated/file"`, { FIXTURE_DIR: directory });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(statSync(path.join(directory, 'generated')).mode & 0o777, 0o755);
    assert.equal(statSync(path.join(directory, 'generated/file')).mode & 0o777, 0o644);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
test('依赖解析越出 pnpm 白名单时保留外部生成物', () => {
  const f = fixture();
  try {
    const externalPackage = path.join(f.directory, 'preserved/node_modules/@prisma/client');
    const externalGenerated = path.join(f.directory, 'preserved/node_modules/.prisma/client');
    mkdirSync(externalPackage, { recursive: true });
    mkdirSync(externalGenerated, { recursive: true });
    writeFileSync(path.join(externalPackage, 'package.json'), '{"name":"@prisma/client"}');
    writeFileSync(path.join(externalGenerated, 'keep'), '保留');
    unlinkSync(path.join(f.directory, 'node_modules/@prisma/client'));
    symlinkSync(externalPackage, path.join(f.directory, 'node_modules/@prisma/client'), 'dir');
    const result = run('source scripts/lib/deploy-common.sh; source scripts/lib/deploy-artifacts.sh; deploy_reset_prisma_client', { OI_MANAGER_ROOT: f.directory });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /白名单/);
    assert.equal(readFileSync(path.join(externalGenerated, 'keep'), 'utf8'), '保留');
  } finally { rmSync(f.directory, { recursive: true, force: true }); }
});
test('只删除当前工作树实际安装的 Prisma 生成目录', () => {
  const f = fixture();
  try {
    mkdirSync(f.generated, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(f.generated, 'old.js'), 'old', { mode: 0o600 });
    const result = run('source scripts/lib/deploy-common.sh; source scripts/lib/deploy-artifacts.sh; deploy_reset_prisma_client', { OI_MANAGER_ROOT: f.directory });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(f.generated), false);
    assert.equal(existsSync(path.join(f.pkg, 'package.json')), true);
  } finally { rmSync(f.directory, { recursive: true, force: true }); }
});
test('生成目录指向工作树外部时拒绝删除', () => {
  const f = fixture();
  try {
    const outside = path.join(f.directory, 'preserved');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'keep'), '保留');
    mkdirSync(path.dirname(f.generated), { recursive: true });
    symlinkSync(outside, f.generated, 'dir');
    const result = run('source scripts/lib/deploy-common.sh; source scripts/lib/deploy-artifacts.sh; deploy_reset_prisma_client', { OI_MANAGER_ROOT: f.directory });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /生成目录路径异常/);
    assert.equal(readFileSync(path.join(outside, 'keep'), 'utf8'), '保留');
  } finally { rmSync(f.directory, { recursive: true, force: true }); }
});
