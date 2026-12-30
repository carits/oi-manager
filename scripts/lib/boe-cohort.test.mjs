import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { buildPlan, transfer, verifySource } from './boe-home-migration.cjs';
import { checkRegistrations, verifiedInventory } from './boe-release-nodes.cjs';
import { verifyDataSeparation, verifyProtocolPair } from './boe-release-check.mjs';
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

const protocol = {
  JUDGE_PROTOCOL_RANGE: { minimum: 1, maximum: 3 },
  JUDGE_CAPABILITIES: ['data_generation', 'quality_evaluation_verification'],
  CROSS_STANDARD_CAPABILITY: 'cross_standard_v1',
};
const now = 100000;
const judge = (judgeId, changes = {}) => ({
  judgeId, runtimeVersion: '1.2.0', protocolVersion: 3, enabled: true, connected: true,
  draining: false, lastSeenAt: new Date(now), connectionId: 'session-' + judgeId,
  capabilities: [...protocol.JUDGE_CAPABILITIES, 'cross_standard_v1'], ...changes,
});
const verify = (nodes, options) => checkRegistrations(nodes, protocol, { now, ...options });

test('相同版本、同一协议、均能预检生成器，仍须每台 Judge 独立支持交叉验证', () => {
  const old = { capabilities: protocol.JUDGE_CAPABILITIES };
  assert.throws(() => verify([judge('a', old), judge('b', old)]), /a.*cross_standard_v1.*b.*cross_standard_v1/);
  assert.throws(() => verify([judge('a'), judge('b', old)]), /b.*cross_standard_v1/);
  assert.equal(verify([judge('a'), judge('b')]).length, 2);
});

test('发布后要求新心跳，旧心跳、离线、协议不兼容及空集均不能验收', () => {
  for (const changes of [{ lastSeenAt: new Date(0) }, { connected: false }, { connectionId: null },
    { protocolVersion: 4 }, { capabilities: null }, { lastSeenAt: new Date(now + 1) }]) {
    assert.throws(() => verify([judge('a'), judge('b', changes)]), /b（/);
  }
  assert.throws(() => verify([judge('a', { lastSeenAt: new Date(now - 1) })], { since: now }), /心跳/);
  assert.throws(() => verify([judge('a', { draining: true }), judge('b', { enabled: false })]), /没有可验收/);
  assert.equal(verify([judge('a'), judge('b', { draining: true })]).length, 1);
});

test('BOE 替换允许旧节点缺能力，新注册必须通过完整核验', () => {
  const target = { expected: 'a' };
  const replaced = { ...target, previousConnection: 'old' };
  const old = judge('a', { capabilities: protocol.JUDGE_CAPABILITIES });
  assert.throws(() => verify([old], target), /cross_standard_v1/);
  assert.equal(verify([old], { ...target, replacing: true }).length, 1);
  assert.throws(() => verify([old], { ...replaced, replacing: true }), /cross_standard_v1/);
  assert.throws(() => verify([judge('a', { connectionId: 'old' })], replaced), /重新注册/);
  assert.throws(() => verify([judge('a'), judge('b')], replaced), /清单不匹配/);
  assert.throws(() => verify([judge('a'), judge('b', { lastSeenAt: new Date(now - 75000) })], replaced), /清单不匹配/);
  assert.equal(verify([judge('a')], replaced).length, 1);
});

test('同机部署也必须隔离主站数据、Judge 缓存和工作数据，检查真实路径', () => {
  const env = (dir, mode = 'single_home_local') => new Map([['TESTDATA_DIR', dir], ['JUDGE_DATA_MODE', mode]]);
  const resolve = value => value === '/data/alias' ? '/data/source' : value;
  const check = (api, node) => verifyDataSeparation(api, node, resolve);
  const server = env('/data/source');
  assert.throws(() => check(new Map(), new Map()), /legacy_local/);
  assert.throws(() => check(server, env('/data/cache', 'replicated')), /独立数据模式/);
  for (const dir of ['/data/source', '/data/source/nested', '/data', '/data/alias']) {
    assert.throws(() => check(server, env(dir)), /重叠/);
  }
  assert.throws(() => check(server, env('/data/cache').set('JUDGE_LOCAL_DATA_ROOT', '/data/source')), /重叠/);
  assert.equal(check(server, env('/data/cache')).mode, 'single_home_local');
  const replica = env('/data/cache', 'replicated').set('JUDGE_DATA_ROOT', '/data/alias');
  assert.throws(() => check(env('/data/source', 'replicated'), replica), /重叠/);
});

test('发布命令仅查询节点清单，日志不暴露配置和连接标识', t => {
  const root = setup(t);
  put(root, 'server.env', 'fixture-only');
  put(root, 'node_modules/dotenv/index.js', 'exports.parse = () => ({ DATABASE_URL: "fixture-only" });');
  put(root, 'node_modules/@carits/oi-manager-judge-protocol/index.js', 'module.exports = ' + JSON.stringify(protocol));
  put(root, 'node_modules/@prisma/client/index.js', `
    exports.PrismaClient = class {
      judgeNode = { findMany: async () => [{ ...${JSON.stringify(judge('a'))}, lastSeenAt: new Date() }] };
      async $disconnect() {}
    };
  `);
  const run = (...args) => spawnSync(process.execPath, [
    path.join(import.meta.dirname, 'boe-release-nodes.cjs'), root, path.join(root, 'server.env'), ...args,
  ], { encoding: 'utf8', env: { SystemRoot: process.env['SystemRoot'] } });
  const fleet = run('fleet');
  assert.equal(fleet.status, 0, fleet.stderr);
  assert.doesNotMatch(fleet.stdout, /fixture-only|session-a/);
  assert.equal(run('current', 'a').stdout.trim(), 'session-a');
  assert.equal(run('reconnected', 'a', 'session-a').status, 1);
  assert.equal(run('reconnected', 'a', 'old').status, 0);
  put(root, 'node_modules/@prisma/client/index.js', 'throw new Error("fixture-only");');
  const failed = run('fleet');
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.stderr, /fixture-only/);
});

const entry = { id: 2, filename: '1.in', size: 3, sha256: createHash('sha256').update('abc').digest('hex') };
const exercise = { id: 88, TestSetSlots: [], TestdataFile: [entry], TestdataObject: [], ProblemTestcase: [] };

test('迁移只为有文件且未分配的题建立归属，摘要绑定原始记录', () => {
  const fixtures = { libraryKey: 'legacy:training-fixture', libraryScope: 'legacy', status: 'archived', visibility: 'private' };
  const original = [exercise, { ...exercise, id: 89, JudgeHome: { judgeId: 'judge-1', homeEpoch: 1n } },
    { ...exercise, id: 90, TestdataFile: [] }, fixtures];
  const plan = buildPlan('db', original);
  assert.deepEqual(plan.create, [88]);
  assert.equal(plan.summary.skipped, 1);
  assert.equal(plan.summary.empty, 1);
  assert.equal(plan.summary.files, 2);
  assert.equal(plan.summary.missingObjects, 2);
  assert.notEqual(buildPlan('other', original).summary.digest, plan.summary.digest);
  assert.notEqual(buildPlan('db', [exercise]).summary.digest, plan.summary.digest);
  for (const change of [{ JudgeHome: { judgeId: 'elsewhere' } }, { TestSetSlots: [{ activeReaderCount: 1 }] },
    { TestdataFile: [{ ...entry, filename: '../1.in' }] }, { TestdataObject: [{ ...entry, size: 7 }] },
    { ProblemTestcase: [{ inputFileId: 2, inputSha256: 'wrong' }] }, { ...fixtures, status: 'published' }]) {
    assert.throws(() => buildPlan('db', [{ ...exercise, ...change }]));
  }
});

test('独立中继使用临时目录，支持重复交付，拒绝覆盖、错误摘要和错误令牌', { timeout: 15000 }, async t => {
  const root = setup(t);
  put(root, 'source/88/1.in', 'abc');
  const file = { ...entry, problemId: 88 };
  const local = await verifySource(path.join(root, 'source'), file);
  await assert.rejects(verifySource(path.join(root, 'source'), { ...file, size: 4 }), /不一致/);
  const token = 'isolated-test';
  const child = spawn(process.execPath, [path.resolve(import.meta.dirname, '../../deploy/judge-data-relay.mjs')], {
    env: { SystemRoot: process.env['SystemRoot'], JUDGE_SINGLE_HOME_ID: 'judge-1',
      JUDGE_DATA_RELAY_TOKEN: token, JUDGE_LOCAL_DATA_ROOT: path.join(root, 'judge') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; }
  });
  const ready = await Promise.race([once(child.stdout, 'data'), once(child, 'exit')]);
  assert.match(String(ready[0]), /listening on 13003/);
  await assert.rejects(transfer(file, local, 'wrong'), /拒绝/);
  await assert.rejects(transfer({ ...file, sha256: '0'.repeat(64) }, local, token), /拒绝/);
  assert.equal(existsSync(path.join(root, 'judge/88/1.in')), false);
  await transfer(file, local, token);
  await transfer(file, local, token);
  writeFileSync(local, 'def');
  await assert.rejects(transfer({ ...file, sha256: createHash('sha256').update('def').digest('hex') }, local, token), /冲突/);
  assert.equal(readFileSync(path.join(root, 'judge/88/1.in'), 'utf8'), 'abc');
});

test('库存必须绑定这次连接、进程、数据卷、归属版本和文件摘要', () => {
  const node = { judgeId: 'judge-1', connectionId: 'current', processBootId: 'boot', expectedDataVolumeId: 'volume' };
  const snapshot = { ...node, dataVolumeId: 'volume', problemId: 88, homeEpoch: 2n, status: 'VERIFIED',
    complete: true, inventoryManifestHash: 'hash', Entries: [entry] };
  const home = { judgeId: 'judge-1', homeEpoch: 2n, dataState: 'READY', dataStatus: 'READY', dataManifestHash: 'hash',
    verifiedConnectionId: 'current', verifiedProcessBootId: 'boot', verifiedDataVolumeId: 'volume', CurrentInventory: snapshot };
  assert.equal(verifiedInventory(node, { ...exercise, JudgeHome: home }), true);
  assert.equal(verifiedInventory(node, exercise), false);
  for (const changes of [{ homeEpoch: 1n }, { connectionId: 'previous' }, { processBootId: 'old' },
    { complete: false }, { dataVolumeId: 'other' }, { Entries: [{ ...entry, sha256: 'wrong' }] }]) {
    assert.equal(verifiedInventory(node, { ...exercise, JudgeHome: { ...home, CurrentInventory: { ...snapshot, ...changes } } }), false);
  }
});
