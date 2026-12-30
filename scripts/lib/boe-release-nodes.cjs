#!/usr/bin/env node
const { createRequire } = require('node:module');
const path = require('node:path');

async function main() {
  const [root, envFile, expected, previousConnection] = process.argv.slice(2);
  const requireFromServer = createRequire(path.join(root, 'dist/index.js'));
  const config = requireFromServer('dotenv').config({ path: envFile, override: true });
  if (config.error || !config.parsed?.DATABASE_URL) throw new Error('缺少 BOE Server 数据库配置');
  const { PrismaClient } = requireFromServer('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const nodes = await prisma.judgeNode.findMany({
      where: { enabled: true, connected: true, lastSeenAt: { gte: new Date(Date.now() - 90000) } },
      select: { judgeId: true, connectionId: true, processBootId: true },
    });
    if (nodes.length !== 1 || nodes[0].judgeId !== expected || !nodes[0].connectionId || (previousConnection && nodes[0].connectionId === previousConnection)) {
      throw new Error(`当前 BOE 节点清单无法匹配管理范围（${nodes.map(node => node.judgeId).join(', ') || '无在线节点'}）`);
    }
    console.log(nodes[0].connectionId);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => { console.error(`BOE Judge 注册核对失败：${error.message}`); process.exitCode = 1; });
