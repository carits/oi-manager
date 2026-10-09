import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'apps/server/package.json'))
const { Client } = require('pg')
const dotenv = require('dotenv')

const [envFile, databaseName, testdataRoot, judgeRoot] = process.argv.slice(2)
if (!path.isAbsolute(envFile ?? '') || !path.isAbsolute(testdataRoot ?? '')
  || !path.isAbsolute(judgeRoot ?? '')
  || !/^oi_manager_[a-z0-9_]*(?:rehearsal|verify|audit)[a-z0-9_]*$/.test(databaseName ?? '')) {
  throw new Error('要求绝对路径环境文件、两个数据根目录和隔离数据库名')
}
dotenv.config({ path: envFile, override: true, quiet: true })
const url = new URL(process.env.DATABASE_URL ?? '')
if (url.protocol !== 'postgresql:') throw new Error('要求 PostgreSQL 数据库')
url.pathname = '/' + databaseName
const client = new Client({ connectionString: url.toString() })

async function directoryNames(directory) {
  return (await fs.readdir(directory, { withFileTypes: true }))
    .filter(item => item.isDirectory()).map(item => item.name)
}

try {
  const testdata = await fs.realpath(testdataRoot)
  const judge = await fs.realpath(judgeRoot)
  if (testdata === '/' || judge === '/' || testdata === judge) throw new Error('数据目录不合法')
  await client.connect()
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
  const identity = await client.query('SELECT current_database() AS name')
  if (identity.rows[0]?.name !== databaseName) throw new Error('隔离数据库身份不一致')

  const mappings = await client.query(`SELECT "oldId", "newId" FROM "ResourceIdMigrationMap"
    WHERE "modelName" = 'Problem'`)
  const byOld = new Map(mappings.rows.map(row => [row.oldId, String(row.newId)]))
  if (byOld.size !== 118) throw new Error('题目旧新映射数量不符合演练基线')
  const newIds = new Set(byOld.values())
  const [localDirs, judgeDirs, manifestFiles, slotRows] = await Promise.all([
    directoryNames(testdata),
    directoryNames(path.join(judge, 'datasets')),
    fs.readdir(path.join(judge, 'manifests')),
    client.query(`SELECT "problemId", slot, "datasetManifestHash" FROM "ProblemTestSetSlot"`),
  ])
  const localSet = new Set(localDirs)
  const judgeSet = new Set(judgeDirs)
  const manifests = []
  for (const file of manifestFiles.filter(name => name.endsWith('.json'))) {
    const value = JSON.parse(await fs.readFile(path.join(judge, 'manifests', file), 'utf8'))
    manifests.push({ problemId: value.problemId, hash: value.manifestHash,
      fileNameMatchesHash: file === `${value.manifestHash}.json` })
  }
  const manifestHashes = new Set(manifests.map(item => item.hash))
  const slotManifestHashes = slotRows.rows.map(item => item.datasetManifestHash).filter(Boolean)
  const oldLocal = localDirs.filter(name => byOld.has(name))
  const oldJudge = judgeDirs.filter(name => byOld.has(name))
  const oldManifest = manifests.filter(item => byOld.has(item.problemId))
  console.log(JSON.stringify({ database: databaseName, mappings: byOld.size,
    local: { root: testdata, directories: localDirs.length, mappedOldDirectories: oldLocal.length,
      unmappedDirectories: localDirs.length - oldLocal.length,
      numericTargetConflicts: localDirs.filter(name => newIds.has(name)).length },
    judge: { root: judge, datasetDirectories: judgeDirs.length,
      mappedOldDirectories: oldJudge.length,
      unmappedDirectories: judgeDirs.length - oldJudge.length,
      numericTargetConflicts: judgeDirs.filter(name => newIds.has(name)).length,
      manifestFiles: manifests.length, mappedOldManifests: oldManifest.length,
      unmappedManifests: manifests.length - oldManifest.length,
      invalidManifestFilenames: manifests.filter(item => !item.fileNameMatchesHash).length },
    databaseSlots: { total: slotRows.rowCount, withManifestHash: slotManifestHashes.length,
      missingJudgeManifestFiles: slotManifestHashes.filter(hash => !manifestHashes.has(hash)).length,
      withLocalDirectory: slotRows.rows.filter(item => localSet.has(item.problemId)).length,
      withJudgeDirectory: slotRows.rows.filter(item => judgeSet.has(item.problemId)).length },
    status: 'READ_ONLY_INVENTORY_NOT_FOR_CUTOVER' }, null, 2))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end().catch(() => undefined)
}
