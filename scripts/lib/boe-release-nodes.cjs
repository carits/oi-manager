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
        connectionId: true, protocolVersion: true, capabilities: true },
    });
    const checked = checkRegistrations(nodes, protocol, { expected, previousConnection, since, replacing: phase === 'replace' });
    if (expected && !previousConnection) console.log(checked[0].connectionId);
    else console.log(`Judge 注册能力核验通过（${checked.map(node => node.judgeId).join(', ')}）`);
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { checkRegistrations };
if (require.main === module) main().catch(error => {
  // 配置解析或 Prisma 异常可能带连接信息，不输出原始异常。
  console.error('Judge 注册核对失败：' + (error instanceof RegistrationError ? error.message : '无法读取 Server 配置、协议或节点清单'));
  process.exitCode = 1;
});
