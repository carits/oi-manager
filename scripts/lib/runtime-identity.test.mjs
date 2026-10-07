import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, chmodSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { digest, releaseDigest, validateManifest, loadStartupIdentity, writeIdentity } from './runtime-identity.mjs';

function fixture() {
  const root = mkdtempSync(path.join(homedir(), '.runtime-identity-test-'));
  const entry = 'app.mjs';
  writeFileSync(path.join(root, entry), 'setInterval(() => {}, 1000);\n');
  const bytes = readFileSync(path.join(root, entry));
  const manifest = { schemaVersion: 1, component: 'api', entry, commit: 'a'.repeat(40),
    files: [{ path: entry, size: bytes.length, sha256: digest(bytes) }] };
  manifest.releaseId = releaseDigest(manifest);
  const manifestPath = path.join(root, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest), { mode: 0o400 });
  const options = { root, entry, component: 'api', manifestPath,
    expectedDigest: digest(readFileSync(manifestPath)), trustedUid: process.getuid() };
  return { root, entry, manifest, options, close: () => rmSync(root, { recursive: true, force: true }) };
}
test('可信启动身份固定，不跟随清单变更；下一次启动有独立 boot id', () => {
  const f = fixture();
  try {
    const first = loadStartupIdentity(f.options);
    assert.equal(first.supported, true);
    assert.equal(first.commit, 'a'.repeat(40));
    assert.ok(Object.isFrozen(first));
    chmodSync(f.options.manifestPath, 0o600);
    writeFileSync(f.options.manifestPath, '{}');
    assert.equal(first.commit, 'a'.repeat(40));
    const later = loadStartupIdentity(f.options);
    assert.equal(later.supported, false);
    assert.notEqual(later.processBootId, first.processBootId);
    assert.equal(later.commit, null);
    assert.equal(later.releaseId, null);
  } finally { f.close(); }
});
test('缺清单、摘要错误、可替换清单安全降级，制品篡改拒绝', () => {
  const f = fixture();
  try {
    for (const change of [{ manifestPath: undefined }, { expectedDigest: '0'.repeat(64) }]) {
      assert.equal(loadStartupIdentity({ ...f.options, ...change }).supported, false);
    }
    chmodSync(f.options.manifestPath, 0o666);
    assert.equal(loadStartupIdentity(f.options).supported, false);
    writeFileSync(path.join(f.root, f.entry), 'changed');
    assert.throws(() => validateManifest(f.manifest, f.root, 'api', f.entry), /ARTIFACT_MISMATCH/);
  } finally { f.close(); }
});
test('重复、越界、缺入口、错误组件被拒绝；仅文档提交不改变制品摘要', () => {
  const f = fixture();
  try {
    assert.throws(() => validateManifest({ ...f.manifest, files: [...f.manifest.files, ...f.manifest.files] }, f.root, 'api', f.entry));
    assert.throws(() => validateManifest(f.manifest, f.root, 'judge', f.entry));
    assert.throws(() => validateManifest({ ...f.manifest, files: [{ ...f.manifest.files[0], path: '../outside' }] }, f.root, 'api', f.entry));
    assert.equal(releaseDigest({ ...f.manifest, commit: 'b'.repeat(40) }), f.manifest.releaseId);
  } finally { f.close(); }
});
test('各实例写独立文件，权限 0600，时间戳更新不改变身份', () => {
  const f = fixture();
  try {
    const identity = loadStartupIdentity(f.options);
    const output = path.join(f.root, 'private', 'api-3302.json');
    writeIdentity(output, identity);
    const actual = JSON.parse(readFileSync(output));
    assert.equal(statSync(output).mode & 0o777, 0o600);
    assert.equal(actual.pid, process.pid);
    assert.equal(actual.processBootId, identity.processBootId);
    assert.ok(Number.isFinite(Date.parse(actual.observedAt)));
    writeIdentity(path.join(f.root, 'private', 'api-3303.json'), identity);
  } finally { f.close(); }
});
test('启动器保持同一 PID、无清单明确 unsupported 且不会凭包版本猜身份', async () => {
  const f = fixture();
  const output = path.join(f.root, 'identity.json');
  const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../start-with-runtime-identity.mjs'), f.entry], {
    env: { ...process.env, RUNTIME_COMPONENT: 'api', RUNTIME_ARTIFACT_ROOT: f.root,
      RUNTIME_MANIFEST_PATH: '', RUNTIME_MANIFEST_SHA256: '', RUNTIME_IDENTITY_FILE: output },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', bytes => { errors += bytes.toString(); });
  try {
    await new Promise((resolve, reject) => {
      const started = Date.now();
      const poll = setInterval(() => {
        try {
          const actual = JSON.parse(readFileSync(output));
          clearInterval(poll);
          assert.equal(actual.pid, child.pid);
          assert.equal(actual.supported, false);
          assert.equal(actual.commit, null);
          resolve();
        } catch (error) {
          if (Date.now() - started > 5000 || child.exitCode !== null) {
            clearInterval(poll); reject(new Error(errors || String(error)));
          }
        }
      }, 25);
    });
  } finally {
    const ended = new Promise(resolve => child.once('exit', resolve));
    child.kill('SIGTERM');
    await ended;
    f.close();
  }
});
