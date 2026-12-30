#!/usr/bin/env node
// BOE 一次性迁移。只登记缺失的归属，数据是否可用由已认证的 Judge 清单决定。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { hostname } = require('node:os');
const { execFileSync } = require('node:child_process');

const judgeId = 'judge-1';
const source = '/data/oi-manager-response-refactor/apps/server/testdata';
const relay = 'http://127.0.0.1:13003';
const fixture = 'legacy:training-fixture';
class Stop extends Error {}
function check(ok, message) { if (!ok) throw new Stop(message); }
async function digest(stream) {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of stream) { hash.update(chunk); size += chunk.length; }
  return { size, sha256: hash.digest('hex') };
}

function buildPlan(identity, problems) {
  const files = [], create = [];
  let skipped = 0, empty = 0, missingObjects = 0;
  for (const p of problems) {
    if (p.libraryKey === fixture) {
      check(p.libraryScope === 'legacy' && p.status === 'archived' && p.visibility === 'private', '隔离夹具范围变化');
      skipped++;
      continue;
    }
    check(Number.isSafeInteger(p.id) && p.id > 0 && (!p.JudgeHome || p.JudgeHome.judgeId === judgeId), '题目归属冲突 ' + p.id);
    check(!p.TestSetSlots.some(s => s.writerGateClosed || s.activeReaderCount), '题目正在使用 ' + p.id);
    if (!p.TestdataFile.length) {
      check(!p.TestdataObject.length && !p.ProblemTestcase.length && !p.TestSetSlots.some(s => s.datasetObjectCount), '无文件但存在评测依赖 ' + p.id);
      empty++;
      continue;
    }
    if (!p.JudgeHome) create.push(p.id);
    const hashes = new Map();
    const byId = new Map();
    for (const f of p.TestdataFile) {
      check(!f.pendingDeleteAt && /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(f.filename) && !f.filename.includes('..')
        && /^[a-f0-9]{64}$/.test(f.sha256) && Number.isSafeInteger(f.size) && f.size >= 0, '文件元数据不完整 ' + p.id);
      files.push({ problemId: p.id, filename: f.filename, size: f.size, sha256: f.sha256 });
      hashes.set(f.sha256, f.size);
      byId.set(f.id, f.sha256);
    }
    for (const o of p.TestdataObject) check(hashes.get(o.sha256) === o.size, '数据对象与文件不一致 ' + p.id);
    missingObjects += hashes.size - p.TestdataObject.length;
    for (const t of p.ProblemTestcase) {
      check(byId.get(t.inputFileId) === t.inputSha256 && byId.get(t.outputFileId) === t.outputSha256, '测试点摘要不一致 ' + p.id);
    }
  }
  check(files.length > 0, '没有可迁移的测试文件');
  const digest = createHash('sha256').update(JSON.stringify({ identity, judgeId, problems }, (_, v) =>
    typeof v === 'bigint' ? v.toString() : v)).digest('hex');
  const summary = { digest, judgeId, skipped, empty, problems: problems.length - skipped - empty,
    newHomes: create.length, missingObjects, files: files.length, bytes: files.reduce((sum, f) => sum + f.size, 0) };
  return { files, create, summary };
}

async function loadPlan(db) {
  const [identity] = await db.$queryRaw`SELECT current_database() AS db, current_schema() AS schema,
    (SELECT oid::text FROM pg_database WHERE datname=current_database()) AS oid`;
  check(identity.db === 'oi_manager' && identity.schema === 'public', '数据库身份不匹配');
  const nodes = await db.judgeNode.findMany({ where: { enabled: true }, select: { judgeId: true, acceptNewProblems: true, capabilities: true } });
  check(nodes.length === 1 && nodes[0].judgeId === judgeId && nodes[0].acceptNewProblems
    && ['single_home_inventory_v1', 'cross_standard_v1'].every(c => nodes[0].capabilities.includes(c)), '固定节点或能力不匹配');
  const operations = await db.testdataOperation.count({ where: { state: { notIn: ['SUCCEEDED', 'FAILED'] } } });
  const writers = await db.problemTestSetWriter.count({ where: { status: { in: ['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING'] } } });
  check(!operations && !writers, '测试数据操作尚未结束');
  const problems = await db.problem.findMany({ orderBy: { id: 'asc' }, select: {
    id: true, libraryKey: true, libraryScope: true, status: true, visibility: true,
    JudgeHome: { select: { judgeId: true, homeEpoch: true } },
    TestdataFile: { orderBy: { id: 'asc' }, select: { id: true, filename: true, sha256: true, size: true, pendingDeleteAt: true } },
    TestdataObject: { orderBy: { id: 'asc' }, select: { sha256: true, size: true } },
    ProblemTestcase: { orderBy: { id: 'asc' }, select: { inputFileId: true, outputFileId: true, inputSha256: true, outputSha256: true } },
    TestSetSlots: { orderBy: { slot: 'asc' }, select: { slot: true, writerGateClosed: true, activeReaderCount: true, datasetObjectCount: true, datasetManifestHash: true } },
  } });
  return buildPlan(identity, problems);
}

async function verifySource(root, f) {
  const file = path.join(root, String(f.problemId), f.filename);
  check(fs.realpathSync(file) === file && fs.lstatSync(file).isFile(), '原文件路径不安全 ' + f.problemId);
  const actual = await digest(fs.createReadStream(file));
  check(actual.size === f.size && actual.sha256 === f.sha256, '原文件摘要不一致 ' + f.problemId);
  return file;
}

async function transfer(f, file, token, send = fetch) {
  const url = relay + '/v1/files/' + f.problemId + '?filename=' + encodeURIComponent(f.filename);
  const headers = { 'x-judge-data-relay-token': token };
  const response = await send(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
    headers: { ...headers, 'content-length': String(f.size), 'x-content-sha256': f.sha256, 'if-none-match': '*' },
    body: f.size ? fs.createReadStream(file) : Buffer.alloc(0), duplex: 'half',
  });
  await response.body?.cancel();
  check(response.status === 200 || response.status === 412, '中继拒绝导入 ' + f.problemId);
  const readback = await send(url, { headers, redirect: 'error', signal: AbortSignal.timeout(120000) });
  check(readback.ok && readback.body, '中继回读失败 ' + f.problemId);
  const actual = await digest(readback.body);
  check(actual.size === f.size && actual.sha256 === f.sha256, '中继文件冲突 ' + f.problemId);
}

function stopped() {
  const units = execFileSync('systemctl', ['list-units', '--plain', '--no-legend', '--state=running,activating',
    'oi-manager-server*.service', 'oi-manager-worker*.service', 'oi-manager-executor*.service', 'oi-manager-judge.service'], { encoding: 'utf8' });
  check(!units.trim(), '请先停写并停止 API、Worker、Executor、Judge');
}

async function run() {
  const [root, mode, approved, backup] = process.argv.slice(2);
  check(hostname() === 'instance-d5wdnzx2' && process.cwd() === '/data/oi-manager/develop'
    && /^\/opt\/oi-manager\/releases\/develop-[a-f0-9]{12}-\d{14}\/apps\/server$/.test(root)
    && fs.realpathSync(root) === root && ['preview', 'prepare'].includes(mode), '仅允许在 BOE 使用固定制品');
  const requireServer = createRequire(path.join(root, 'dist/index.js'));
  const env = requireServer('dotenv').parse(fs.readFileSync('/data/oi-manager/config/server.env'));
  check(env.DATABASE_URL && (env.JUDGE_DATA_MODE || 'legacy_local') === 'legacy_local', '仅适用于原 BOE 环境');
  const { PrismaClient } = requireServer('@prisma/client');
  const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
  try {
    const plan = await db.$transaction(loadPlan, { isolationLevel: 'RepeatableRead' });
    for (const f of plan.files) await verifySource(source, f);
    console.log(JSON.stringify(plan.summary));
    if (approved || mode === 'prepare') check(approved === plan.summary.digest, '预览摘要已变化');
    if (mode === 'preview') {
      if (approved) {
        const config = requireServer('dotenv').parse(fs.readFileSync('/etc/oi-manager-judge-relay.env'));
        check(config.JUDGE_SINGLE_HOME_ID === judgeId && /^[0-9a-f]{64}$/.test(config.JUDGE_DATA_RELAY_TOKEN)
          && Object.keys(config).length === 2, '中继只允许独立的节点标识和随机令牌');
      }
      return;
    }
    stopped();
    const manifest = JSON.parse(fs.readFileSync(backup + '.manifest.json'));
    const stat = fs.lstatSync(backup);
    check(stat.isFile() && stat.uid === 0 && !(stat.mode & 0o077) && manifest.backup === path.basename(backup)
      && Date.now() - stat.mtimeMs < 3600000 && manifest.size === stat.size
      && manifest.sha256 === (await digest(fs.createReadStream(backup))).sha256, '备份校验失败');
    const config = requireServer('dotenv').parse(fs.readFileSync('/etc/oi-manager-judge-relay.env'));
    check(config.JUDGE_SINGLE_HOME_ID === judgeId && /^[0-9a-f]{64}$/.test(config.JUDGE_DATA_RELAY_TOKEN) && Object.keys(config).length === 2, '中继配置错误');
    for (const f of plan.files) {
      await transfer(f, await verifySource(source, f), config.JUDGE_DATA_RELAY_TOKEN);
    }
    stopped();
    await db.$transaction(async tx => {
      await tx.$executeRaw`LOCK TABLE "Problem", "ProblemJudgeHome", "TestdataFile", "TestdataObject", "ProblemTestcase", "ProblemTestSetSlot" IN SHARE ROW EXCLUSIVE MODE NOWAIT`;
      check((await loadPlan(tx)).summary.digest === approved, '题目资产已变化');
      if (plan.create.length) await tx.problemJudgeHome.createMany({ data: plan.create.map(problemId => ({
        problemId, judgeId, assignedBy: 'boe-offline-migration', reason: 'boe-single-home:' + approved,
      })) });
    }, { timeout: 30000 });
    console.log('数据交付完成，等待当前 Judge 回传库存，尚未切换服务。');
  } finally { await db.$disconnect(); }
}

module.exports = { buildPlan, verifySource, transfer };
if (require.main === module) run().catch(error => {
  console.error(error instanceof Stop ? error.message : 'BOE 数据交付失败，请核对制品、原文件、备份及中继状态');
  process.exitCode = 1;
});
