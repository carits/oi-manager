import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { PrismaClient, Prisma } = require('@prisma/client')
const dotenv = require('dotenv')

function option(name) {
  const index = process.argv.indexOf(name)
  return index < 0 ? null : process.argv[index + 1] ?? null
}

const envFile = option('--env-file')
const manifestPath = option('--manifest')
const databaseName = option('--database')
if (!envFile || !manifestPath || !databaseName
  || !path.isAbsolute(envFile) || !path.isAbsolute(manifestPath)
  || !/^oi_manager_[a-z0-9_]*(?:test|rehearsal|verify|audit)[a-z0-9_]*$/.test(databaseName)) {
  throw new Error('仅允许使用绝对路径和明确命名的隔离数据库导入映射')
}

dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
url.pathname = '/' + databaseName
process.env.DATABASE_URL = url.toString()

const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
if (manifest.schemaVersion !== 1 || manifest.sourceDatabase !== databaseName
  || !Array.isArray(manifest.mappings) || !manifest.mappings.length) {
  throw new Error('映射清单版本、来源库或模型列表无效')
}
if (manifest.status !== 'PARTIAL_NOT_FOR_CUTOVER'
  || !process.argv.includes('--allow-partial-rehearsal')) {
  throw new Error('当前仅支持显式声明的部分映射隔离演练，不允许据此切换服务')
}

const directory = path.dirname(manifestPath)
const prepared = []
const modelNames = new Set()
for (const item of manifest.mappings) {
  if (typeof item.model !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(item.model)
    || item.file !== `${item.model}.jsonl` || modelNames.has(item.model)) {
    throw new Error('映射模型名称或文件名不合法')
  }
  modelNames.add(item.model)
  const content = await fs.readFile(path.join(directory, item.file), 'utf8')
  if (crypto.createHash('sha256').update(content).digest('hex') !== item.sha256) {
    throw new Error(`${item.model} 映射文件摘要不匹配`)
  }
  const rows = content.trimEnd() ? content.trimEnd().split('\n').map(line => JSON.parse(line)) : []
  const oldIds = new Set()
  const newIds = new Set()
  let maxId = 0
  for (const row of rows) {
    if (typeof row.old !== 'string' || !row.old || !Number.isSafeInteger(row.next)
      || row.next < 1 || row.next > 2147483647 || oldIds.has(row.old) || newIds.has(row.next)) {
      throw new Error(`${item.model} 映射存在非法值或重复 ID`)
    }
    oldIds.add(row.old)
    newIds.add(row.next)
    maxId = Math.max(maxId, row.next)
  }
  if (rows.length !== item.count || maxId !== item.maxId) {
    throw new Error(`${item.model} 映射数量或最大 ID 与清单不符`)
  }
  prepared.push({ model: item.model, rows })
}

const prisma = new PrismaClient()
try {
  const actual = await prisma.$queryRaw`SELECT current_database() AS name`
  if (actual[0]?.name !== databaseName) throw new Error('连接到的数据库与目标不一致')
  for (const { model, rows } of prepared) {
    await prisma.$transaction(async tx => {
      for (let offset = 0; offset < rows.length; offset += 250) {
        const chunk = rows.slice(offset, offset + 250)
        const existing = await tx.resourceIdMigrationMap.findMany({
          where: { modelName: model, oldId: { in: chunk.map(row => row.old) } },
          select: { oldId: true, newId: true },
        })
        const byOldId = new Map(existing.map(row => [row.oldId, row.newId]))
        const missing = []
        for (const row of chunk) {
          const current = byOldId.get(row.old)
          if (current !== undefined && current !== BigInt(row.next)) {
            throw new Error(`${model} 旧 ID 已映射至不同数字，拒绝覆盖`)
          }
          if (current === undefined) missing.push({ modelName: model, oldId: row.old, newId: BigInt(row.next) })
        }
        if (missing.length) await tx.resourceIdMigrationMap.createMany({ data: missing })
      }
      const count = await tx.resourceIdMigrationMap.count({ where: { modelName: model } })
      if (count !== rows.length) throw new Error(`${model} 数据库映射数量不一致`)
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 600000 })
    console.log(`${model}: ${rows.length}`)
  }
  console.log(JSON.stringify({ database: databaseName, models: prepared.length,
    rows: prepared.reduce((count, item) => count + item.rows.length, 0),
    status: 'PARTIAL_NOT_FOR_CUTOVER' }))
} finally {
  await prisma.$disconnect()
}
