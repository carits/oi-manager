import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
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
const outputDir = option('--output-dir')
const targetDatabase = option('--database')
if (!envFile || !outputDir || !targetDatabase || !path.isAbsolute(envFile) || !path.isAbsolute(outputDir)) {
  throw new Error('必须提供绝对路径 --env-file、--output-dir 和隔离 --database')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
const databaseName = targetDatabase
if (url.protocol !== 'postgresql:' || !/^oi_manager_[a-z0-9_]*(?:test|rehearsal|verify|audit)[a-z0-9_]*$/.test(databaseName)) {
  throw new Error('仅允许在已隔离的演练数据库生成映射')
}
url.pathname = '/' + databaseName
process.env.DATABASE_URL = url.toString()

const audit = spawnSync(process.execPath, [path.join(root, 'scripts/audit-resource-id-migration.mjs')], {
  cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
})
if (audit.status !== 0) throw new Error('ID 库存审计失败: ' + audit.stderr)
const inventory = JSON.parse(audit.stdout)
const candidates = inventory.models.filter(model => model.candidate === 'numeric-surrogate')
const pending = inventory.models.filter(model => model.candidate.endsWith('-review'))
if (!candidates.some(model => model.model === 'Contest')) throw new Error('比赛编号映射规则缺失')
if (await fs.stat(outputDir).then(() => true, () => false)) throw new Error('输出目录已存在，禁止覆盖映射')
await fs.mkdir(outputDir, { recursive: false, mode: 0o700 })
await fs.chmod(outputDir, 0o700)

const prisma = new PrismaClient()
const manifest = {
  schemaVersion: 1,
  sourceDatabase: databaseName,
  status: 'PARTIAL_NOT_FOR_CUTOVER',
  pendingModels: pending.map(model => model.model),
  pendingUnboundIdFields: inventory.summary.unboundIdFields,
  pendingJsonFields: inventory.summary.jsonFields,
  mappings: [],
}

try {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`
    const actual = await tx.$queryRaw`SELECT current_database() AS name`
    if (actual[0]?.name !== databaseName) throw new Error('数据库身份不一致')

    for (const model of candidates) {
      const delegate = model.model[0].toLowerCase() + model.model.slice(1)
      const client = tx[delegate]
      if (!client?.findMany) throw new Error('Prisma 模型不可用: ' + model.model)
      const fileName = model.model + '.jsonl'
      const handle = await fs.open(path.join(outputDir, fileName), 'wx', 0o600)
      const digest = crypto.createHash('sha256')
      let cursor = null
      let count = 0
      let maxId = 0
      try {
        for (;;) {
          const rows = await client.findMany({
            select: model.model === 'Contest' ? { id: true, publicId: true } : { id: true },
            orderBy: { id: 'asc' }, take: 500,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          })
          if (!rows.length) break
          for (const row of rows) {
            if (typeof row.id !== 'string' || !row.id) throw new Error(model.model + ' 旧 ID 无效')
            const next = model.model === 'Contest' ? row.publicId : count + 1
            if (!Number.isInteger(next) || next < 1 || next > 2147483647) {
              throw new Error(model.model + ' 数字 ID 超出 Int 范围')
            }
            const line = JSON.stringify({ old: row.id, next }) + '\n'
            await handle.write(line)
            digest.update(line)
            count++
            maxId = Math.max(maxId, next)
          }
          cursor = rows.at(-1).id
        }
      } finally {
        await handle.close()
      }
      manifest.mappings.push({ model: model.model, file: fileName, count, maxId, sha256: digest.digest('hex') })
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 600000 })
  await fs.writeFile(path.join(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  console.log(JSON.stringify({ sourceDatabase: databaseName, mappedModels: manifest.mappings.length,
    mappedRows: manifest.mappings.reduce((sum, item) => sum + item.count, 0),
    pendingModels: pending.length, status: manifest.status }))
} finally {
  await prisma.$disconnect()
}
