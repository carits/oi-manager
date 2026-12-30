#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');

class RegistrationError extends Error {}

// 只核对 Server 收到的独立注册。固定 Home 不能借用其他 Judge 的能力。
function checkRegistrations(nodes, protocol, { expected, previousConnection, replacing = false, since = 0, now = Date.now() } = {}) {
  const online = node => node.connected && node.lastSeenAt instanceof Date
    && node.lastSeenAt.getTime() >= Math.max(now - 60000, since) && node.lastSeenAt.getTime() <= now;
  const enabled = nodes.filter(node => node.enabled);
  // 保留 BOE 原有的 90 秒拓扑窗口，任务可用性另按 60 秒判断。
  const targets = expected
    ? enabled.filter(node => node.connected && node.lastSeenAt instanceof Date && node.lastSeenAt.getTime() >= now - 90000)
    : enabled.filter(node => !node.draining);
  if (expected && (targets.length !== 1 || targets[0].judgeId !== expected)) {
    throw new RegistrationError(`BOE 节点清单不匹配（${targets.map(node => node.judgeId).join(', ') || '无在线节点'}）`);
  }
  if (!targets.length) throw new RegistrationError('没有可验收的 Judge 节点');
  const errors = [];
  for (const node of targets) {
    const issues = [];
    if (!online(node) || !node.connectionId || node.draining) issues.push('离线、心跳过期或排空中');
    if (previousConnection && node.connectionId === previousConnection) issues.push('尚未重新注册');
    // 只有明确替换 BOE 旧制品时可以先查拓扑，切换后的新连接始终完整核验。
    if (!(expected && replacing && !previousConnection)) {
      const { minimum, maximum } = protocol.JUDGE_PROTOCOL_RANGE;
      if (!Number.isInteger(node.protocolVersion) || node.protocolVersion < minimum || node.protocolVersion > maximum) {
        issues.push('通信协议不兼容');
      }
      const required = [...protocol.JUDGE_CAPABILITIES, protocol.CROSS_STANDARD_CAPABILITY];
      const missing = required.filter(name => !Array.isArray(node.capabilities) || !node.capabilities.includes(name));
      if (missing.length) issues.push(`缺少 ${missing.join(', ')}`);
    }
    if (issues.length) errors.push(`${node.judgeId}（${issues.join('，')}）`);
  }
  if (errors.length) throw new RegistrationError(errors.join('、'));
  return targets;
}

function verifiedInventory(node, problem) {
  const h = problem.JudgeHome;
  const snapshot = h?.CurrentInventory;
  const volume = node.expectedDataVolumeId || node.reportedDataVolumeId || 'legacy-local:' + node.judgeId;
  if (!node.processBootId || h?.judgeId !== node.judgeId || h.dataState !== 'READY' || h.dataStatus !== 'READY'
      || !h.dataManifestHash || h.verifiedConnectionId !== node.connectionId || h.verifiedProcessBootId !== node.processBootId
      || h.verifiedDataVolumeId !== volume || !snapshot?.complete || snapshot.status !== 'VERIFIED'
      || snapshot.judgeId !== node.judgeId || snapshot.problemId !== problem.id || snapshot.homeEpoch !== h.homeEpoch
      || snapshot.connectionId !== node.connectionId || snapshot.processBootId !== node.processBootId
      || snapshot.dataVolumeId !== volume || snapshot.inventoryManifestHash !== h.dataManifestHash
      || snapshot.Entries.length !== problem.TestdataFile.length) return false;
  const entries = new Map(snapshot.Entries.map(file => [file.filename, file]));
  return problem.TestdataFile.every(file => {
    const entry = entries.get(file.filename);
    return file.sha256 && entry?.size === file.size && entry.sha256 === file.sha256;
  });
}

async function verifyBoeInventory(prisma, node, config) {
  const file = { filename: true, size: true, sha256: true };
  const problems = await prisma.problem.findMany({
    where: { libraryKey: { not: 'legacy:training-fixture' }, TestdataFile: { some: {} } },
    select: { id: true, TestdataFile: { select: file }, JudgeHome: { include: {
      CurrentInventory: { include: { Entries: { select: file } } },
    } } },
  });
  const pending = problems.filter(p => !verifiedInventory(node, p));
  if (pending.length) throw new RegistrationError('当前连接的库存未通过，涉及 ' + pending.length + ' 道题');
  if (!problems.length) throw new RegistrationError('没有可核验的 BOE 数据');
  const sample = problems.reduce((best, p) => p.TestdataFile[0].size < best.TestdataFile[0].size ? p : best);
  const f = sample.TestdataFile[0];
  const response = await fetch('http://127.0.0.1:13003/v1/files/' + sample.id + '?filename=' + encodeURIComponent(f.filename), {
    headers: { 'x-judge-data-relay-token': config.JUDGE_DATA_RELAY_TOKEN }, redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  const hash = require('node:crypto').createHash('sha256');
  let size = 0;
  if (response.ok) for await (const chunk of response.body) { size += chunk.length; hash.update(chunk); }
  if (!response.ok || size !== f.size || hash.digest('hex') !== f.sha256) throw new RegistrationError('中继回读未通过');
}

async function main() {
  const [root, envFile, phase, target, previousConnection] = process.argv.slice(2);
  const expected = phase === 'fleet' ? undefined : target;
  const since = phase === 'fleet' && target ? Number(target) : 0;
  const valid = {
    fleet: Number.isSafeInteger(since) && since >= 0 && !previousConnection,
    current: expected && !previousConnection,
    replace: expected && !previousConnection,
    reconnected: expected && Boolean(previousConnection),
  };
  if (valid[phase] !== true) throw new RegistrationError('节点核验参数不完整');
  const requireFromServer = createRequire(path.join(root, 'dist/index.js'));
  const config = requireFromServer('dotenv').parse(readFileSync(envFile));
  if (!config.DATABASE_URL) throw new RegistrationError('缺少 Server 数据库配置');
  const protocol = requireFromServer('@carits/oi-manager-judge-protocol');
  const { PrismaClient } = requireFromServer('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
  try {
    const nodes = await prisma.judgeNode.findMany({
      where: { enabled: true },
      select: { judgeId: true, enabled: true, connected: true, draining: true, lastSeenAt: true,
        connectionId: true, protocolVersion: true, capabilities: true,
        processBootId: true, expectedDataVolumeId: true, reportedDataVolumeId: true },
    });
    const checked = checkRegistrations(nodes, protocol, { expected, previousConnection, since, replacing: phase === 'replace' });
    if (expected && config.JUDGE_DATA_MODE === 'single_home_local') {
      const relayEnv = requireFromServer('dotenv').parse(readFileSync('/etc/oi-manager-judge-relay.env'));
      if (Object.keys(relayEnv).length !== 2 || relayEnv.JUDGE_SINGLE_HOME_ID !== expected
        || relayEnv.JUDGE_DATA_RELAY_TOKEN !== config.JUDGE_DATA_RELAY_TOKEN) {
        throw new RegistrationError('中继须单独配置对应节点及一致的令牌');
      }
      if (config.JUDGE_SINGLE_HOME_ID !== expected || !config.JUDGE_DATA_RELAY_TOKEN
        || config.JUDGE_DATA_RELAY_URL !== 'http://127.0.0.1:13003' || config.JUDGE_FIXED_HOME_MODE !== 'strict'
        || config.TESTDATA_INVENTORY_READY_GATE !== 'enforce'
        || (phase !== 'replace' && !checked[0].capabilities.includes('single_home_inventory_v1'))) {
        throw new RegistrationError('BOE 节点、库存能力、固定归属或中继配置不完整');
      }
      if (phase === 'reconnected') await verifyBoeInventory(prisma, checked[0], config);
    }
    if (expected && !previousConnection) console.log(checked[0].connectionId);
    else console.log(`Judge 注册能力核验通过（${checked.map(node => node.judgeId).join(', ')}）`);
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { checkRegistrations, verifiedInventory };
if (require.main === module) main().catch(error => {
  // 配置解析或 Prisma 异常可能带连接信息，不输出原始异常。
  console.error('Judge 注册核对失败：' + (error instanceof RegistrationError ? error.message : '无法读取 Server 配置、协议或节点清单'));
  process.exitCode = 1;
});
