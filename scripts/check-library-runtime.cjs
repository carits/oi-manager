#!/usr/bin/env node
'use strict'

const { existsSync } = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')

// This guard stays installed when a systemd slot rolls back to an earlier release.
async function assertLibraryRuntime(client, supported) {
  if (supported) return
  const [used] = await client.$queryRaw`
    SELECT EXISTS(SELECT 1 FROM "Problem" WHERE "libraryScope" = 'personal') AS personal,
           to_regclass('"ProblemTransfer"') IS NOT NULL AS transfers,
           to_regclass('"ProblemTransferBatch"') IS NOT NULL AS batches,
           to_regclass('"ProblemAssetExportGrant"') IS NOT NULL AS grants`
  let inUse = used.personal
  if (!inUse && used.transfers)
    inUse = (await client.$queryRaw`SELECT EXISTS(SELECT 1 FROM "ProblemTransfer") AS found`)[0].found
  if (!inUse && used.batches)
    inUse = (await client.$queryRaw`SELECT EXISTS(SELECT 1 FROM "ProblemTransferBatch") AS found`)[0].found
  if (!inUse && used.grants)
    inUse = (await client.$queryRaw`SELECT EXISTS(SELECT 1 FROM "ProblemAssetExportGrant") AS found`)[0].found
  if (inUse) throw new Error('LIBRARY_RUNTIME_TOO_OLD')
}

async function main() {
  const root = process.cwd()
  const fromRelease = createRequire(path.join(root, 'dist/index.js'))
  const { PrismaClient, Prisma } = fromRelease('@prisma/client')
  const models = Prisma.dmmf.datamodel.models
  const supported =
    models.some((model) => model.name === 'ProblemTransfer') &&
    models.some((model) => model.name === 'Problem' && model.fields.some((field) => field.name === 'personalOwnerUserId')) &&
    existsSync(path.join(root, 'dist/modules/problem/problem-transfer-worker.js'))
  const client = new PrismaClient()
  try {
    await assertLibraryRuntime(client, supported)
  } finally {
    await client.$disconnect()
  }
}

module.exports = { assertLibraryRuntime }
if (require.main === module)
  main().catch((error) => {
    // Driver diagnostics can include connection details.
    console.error(
      error.message === 'LIBRARY_RUNTIME_TOO_OLD'
        ? '数据库已有个人题库或转移记录，请切回支持这些数据的服务版本。'
        : '无法核验题库兼容性，请检查候选服务的数据库连接、工作目录和 Prisma 制品。',
    )
    process.exitCode = 1
  })
