import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const dotenv = require('dotenv')

const [envFile, outputFile, storageRootArg] = process.argv.slice(2)
if (!path.isAbsolute(envFile ?? '')) throw new Error('需要绝对路径环境文件')
dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
const rootDir = storageRootArg || process.env.STORAGE_ROOT || path.join(root, 'apps/server/uploads')
const resolvedRoot = path.resolve(rootDir)
const client = new Client({ connectionString: url.toString() })
const result = { checkedAt: new Date().toISOString(), total: 0, available: 0, missing: 0, items: [] }

try {
  await client.connect()
  const rows = await client.query(`SELECT id, "originalName", "relativePath", "fileName", status
    FROM "File" WHERE "ownerType" = 'problem' AND category IN ('attachment', 'pdf', 'image')
    ORDER BY id`)
  for (const row of rows.rows) {
    const physicalPath = path.resolve(resolvedRoot, row.relativePath, row.fileName)
    const safe = physicalPath === resolvedRoot || physicalPath.startsWith(resolvedRoot + path.sep)
    let available = false
    if (safe && row.status === 'active') {
      try {
        const stat = await fs.stat(physicalPath)
        available = stat.isFile()
      } catch {}
    }
    result.total += 1
    if (available) result.available += 1
    else {
      result.missing += 1
      result.items.push({
        fileId: row.id,
        originalName: row.originalName,
        status: row.status,
        reason: row.status !== 'active' ? 'inactive' : 'physical_file_missing',
      })
    }
  }
  if (outputFile) await fs.writeFile(outputFile, JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
  if (result.missing > 0) process.exitCode = 2
} finally {
  await client.end().catch(() => undefined)
}
