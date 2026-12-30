import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyProtocolPair } from './boe-release-check.mjs';
import { cleanupDecisions } from './boe-release-cleanup.mjs';

const setup = t => {
  const root = mkdtempSync(path.join(tmpdir(), 'boe-cohort-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
const put = (root, name, body) => {
  const file = path.join(root, ...name.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
};

test('应用与 Judge 需要实际相同的协议制品', t => {
  const root = setup(t);
  const app = path.join(root, 'app');
  const judge = path.join(root, 'judge');
  const appPackage = path.join(app, 'packages/judge-protocol');
  const judgePackage = path.join(judge, 'node_modules/@carits/oi-manager-judge-protocol');
  for (const pkg of [appPackage, judgePackage]) {
    put(pkg, 'package.json', '{"version":"3.0.9"}');
    put(pkg, 'dist/index.js', 'exports.JUDGE_PROTOCOL_VERSION = 3;');
  }
  assert.equal(verifyProtocolPair(app, judge).version, '3.0.9');
  put(judgePackage, 'dist/index.js', 'exports.JUDGE_PROTOCOL_VERSION = 3; exports.OTHER = true;');
  assert.throws(() => verifyProtocolPair(app, judge), /协议制品不一致/);
});

test('仅允许清理已解除引用且确认是程序的历史制品', t => {
  const root = setup(t);
  const names = ['active', 'old', 'linked', 'mounted', 'data', 'unknown'];
  const directories = Object.fromEntries(names.map(name => [name, path.join(root, name)]));
  for (const name of names.slice(0, -1)) put(directories[name], 'apps/server/dist/index.js', '');
  mkdirSync(directories.unknown);
  put(directories.data, 'apps/server/testdata/1.in', '1\n');
  const decisions = cleanupDecisions(Object.values(directories), [directories.active], new Set([directories.linked]), [`${directories.mounted}/media`]);
  assert.deepEqual(decisions.filter(item => !item.reason).map(item => item.file), [directories.old]);
});

test('切换失败时恢复启动配置，未运行的候选保持停止', { skip: process.platform !== 'linux' }, t => {
  const root = setup(t);
  put(root, 'state/0', '旧配置');
  put(root, 'state/old.service.active', '');
  put(root, 'target', '新配置');
  put(root, 'new-target', '新配置');
  const result = spawnSync('bash', ['-c', `
    source scripts/lib/deploy-boe-cohort.sh
    deploy_log() { :; }
    nginx() { :; }
    systemctl() { printf '%s\\n' "$*" >> "$FIXTURE/actions"; }
    BOE_SWITCH_STATE="$FIXTURE/state"
    BOE_SWITCH_PATHS=("$FIXTURE/target" "$FIXTURE/new-target")
    BOE_SWITCH_UNITS=(old.service candidate.service)
    trap deploy_boe_finish_switch EXIT
    exit 42
  `], { cwd: path.resolve(import.meta.dirname, '../..'), env: { ...process.env, FIXTURE: root }, encoding: 'utf8' });
  assert.equal(result.status, 42, result.stderr);
  assert.equal(readFileSync(path.join(root, 'target'), 'utf8'), '旧配置');
  assert.equal(existsSync(path.join(root, 'new-target')), false);
  assert.match(readFileSync(path.join(root, 'actions'), 'utf8'), /stop candidate\.service\n[\s\S]*restart old\.service/);
});
