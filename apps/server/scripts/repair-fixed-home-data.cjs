const fs = require('node:fs/promises')
const { createReadStream } = require('node:fs')
const { createHash, randomUUID } = require('node:crypto')
const path = require('node:path')
const { prisma } = require('../dist/prisma.js')
const { acquireProblemMutationLock } = require('../dist/modules/problem/problem.testset-slot.service.js')
const { requestHomeInventory } = require('../dist/modules/judge/application/judge-data-replica.service.js')

const legacyRoot = '/data/oi-manager/storage/testdata'
const judgeRoot = '/data/oi-judge/data'
const verifiedArchiveRoot = '/var/lib/oi-manager/judge-inventory/legacy-archive-objects'
const judgeIds = ['aliyun-judge-1', 'tencent-judge-2']
const shaPattern = /^[a-f0-9]{64}$/
const namePattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/
const runtimeUid = Number(process.env.REPAIR_FILE_UID)
const runtimeGid = Number(process.env.REPAIR_FILE_GID)

async function statIfPresent(file) {
  try { return await fs.lstat(file) }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
}

async function matches(filename, file) {
  try {
    const stat = await statIfPresent(filename)
    if (!stat?.isFile() || stat.size !== file.size || await fs.realpath(filename) !== filename) return false
    const sha = createHash('sha256')
    for await (const chunk of createReadStream(filename)) sha.update(chunk)
    return sha.digest('hex') === file.sha256
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return false
    throw error
  }
}

async function hasPendingWrites(tx, problemId) {
  const [operations, writers] = await Promise.all([
    tx.testdataOperation.count({ where: { problemId, kind: { notIn: ['RECONCILE', 'EXPORT'] }, state: { notIn: ['SUCCEEDED', 'FAILED'] } } }),
    tx.problemTestSetWriter.count({ where: { problemId, status: { notIn: ['SUCCEEDED', 'FAILED', 'CANCELLED'] } } }),
  ])
  return operations > 0 || writers > 0
}

async function planHome(db, home) {
  const id = home.problemId
  const files = await db.testdataFile.findMany({ where: { problemId: id }, orderBy: { filename: 'asc' }, select: { filename: true, size: true, sha256: true, pendingDeleteAt: true } })
  if (!files.length) return { id, blocked: 'NO_REGISTERED_FILES' }
  if (await hasPendingWrites(db, id)) return { id, blocked: 'WRITE_IN_PROGRESS' }
  const directory = path.join(judgeRoot, String(id))
  const stat = await statIfPresent(directory)
  if (stat && (!stat.isDirectory() || await fs.realpath(directory) !== directory)) return { id, blocked: 'DESTINATION_CONFLICT' }
  const entries = stat ? await fs.readdir(directory) : []
  const names = new Set(files.map(file => file.filename))
  if (entries.some(entry => !names.has(entry))) return { id, blocked: 'UNREGISTERED_DESTINATION_FILE' }
  const planned = []
  let missing = 0
  for (const file of files) {
    if (file.pendingDeleteAt || !shaPattern.test(file.sha256 || '') || !namePattern.test(file.filename) || file.filename.includes('..')
      || !(/\.(in|out|ans)$/i.test(file.filename) || /^(input|output)[0-9]+\.txt$/i.test(file.filename))) return { id, blocked: 'FILE_METADATA_UNSUPPORTED' }
    const target = path.join(directory, file.filename)
    const expected = { filename: file.filename, size: file.size, sha256: file.sha256 }
    if (await statIfPresent(target)) {
      if (!await matches(target, file)) return { id, blocked: 'DESTINATION_CONFLICT' }
      planned.push({ ...expected, source: null })
      continue
    }
    const candidates = [path.join(legacyRoot, String(id), 'objects', file.sha256), path.join(legacyRoot, String(id), file.filename), path.join(verifiedArchiveRoot, file.sha256)]
    let source = null
    for (const candidate of candidates) {
      if (await matches(candidate, file)) { source = candidate; break }
    }
    if (source === null) missing++
    planned.push({ ...expected, source })
  }
  if (missing) return { id, blocked: 'SOURCE_MISSING', missing }
  return { id, judgeId: home.judgeId, epoch: String(home.homeEpoch), files: planned }
}

async function installFile(file, directory) {
  if (file.source === null) return
  const temporary = path.join(judgeRoot, `.legacy-repair-${randomUUID()}`)
  try {
    await fs.copyFile(file.source, temporary, require('node:fs').constants.COPYFILE_EXCL)
    await fs.chmod(temporary, 0o640)
    if (process.getuid() === 0) await fs.chown(temporary, runtimeUid, runtimeGid)
    const handle = await fs.open(temporary, 'r')
    try { await handle.sync() } finally { await handle.close() }
    if (!await matches(temporary, file)) throw new Error('SOURCE_CHANGED')
    try { await fs.link(temporary, path.join(directory, file.filename)) }
    catch (error) { if (error.code !== 'EEXIST' || !await matches(path.join(directory, file.filename), file)) throw error }
  } finally { await fs.unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error }) }
}

function digest(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }
async function main() {
  const [database, requestedDigest] = process.argv.slice(2)
  const [target] = await prisma.$queryRaw`select current_database() as db, current_schema() as schema`
  if (!database || target.db !== database || target.schema !== 'public') throw new Error('DATABASE_IDENTITY_MISMATCH')
  if (process.env.JUDGE_DATA_MODE !== 'single_home_local' || process.env.JUDGE_LOCAL_DATA_ROOT !== judgeRoot) throw new Error('JUDGE_DATA_MODE_MISMATCH')
  if (await fs.realpath(legacyRoot) !== legacyRoot || await fs.realpath(judgeRoot) !== judgeRoot) throw new Error('UNEXPECTED_STORAGE_ROOT')
  const homes = await prisma.problemJudgeHome.findMany({
    where: { judgeId: { in: judgeIds }, dataState: 'PENDING', dataErrorCode: 'JUDGE_DATA_MISSING', currentInventorySnapshotId: null },
    orderBy: { problemId: 'asc' },
  })
  const plan = []
  for (const home of homes) plan.push(await planHome(prisma, home))
  const confirmed = digest(plan)
  const recoverable = plan.filter(home => home.files)
  console.log(JSON.stringify({ database, digest: confirmed, recoverable: recoverable.length, files: recoverable.reduce((sum, home) => sum + home.files.length, 0),
    bytes: recoverable.reduce((sum, home) => sum + home.files.reduce((total, file) => total + (file.source ? file.size : 0), 0), 0),
    blocked: plan.filter(home => home.blocked).reduce((counts, home) => ({ ...counts, [home.blocked]: (counts[home.blocked] || 0) + 1 }), {}) }))
  if (!requestedDigest) return
  if (requestedDigest !== confirmed) throw new Error('PREVIEW_CHANGED')
  if (process.getuid() === 0 && (!Number.isSafeInteger(runtimeUid) || runtimeUid <= 0 || !Number.isSafeInteger(runtimeGid) || runtimeGid <= 0)) throw new Error('RUNTIME_OWNER_REQUIRED')
  for (const home of recoverable) {
    await prisma.$transaction(async tx => {
      await acquireProblemMutationLock(tx, home.id)
      const current = await tx.problemJudgeHome.findUniqueOrThrow({ where: { problemId: home.id } })
      if (current.dataState !== 'PENDING' || current.dataErrorCode !== 'JUDGE_DATA_MISSING' || current.currentInventorySnapshotId || digest(await planHome(tx, current)) !== digest(home)) throw new Error('HOME_CHANGED:' + home.id)
      const directory = path.join(judgeRoot, String(home.id))
      if (!await statIfPresent(directory)) {
        await fs.mkdir(directory, { mode: 0o750 })
        if (process.getuid() === 0) await fs.chown(directory, runtimeUid, runtimeGid)
      }
      for (const file of home.files) await installFile(file, directory)
      const handle = await fs.open(directory, 'r')
      try { await handle.sync() } finally { await handle.close() }
    }, { timeout: 120_000 })
    const result = await requestHomeInventory(home.judgeId, home.id)
    if (!result.operationId) throw new Error('INVENTORY_NOT_QUEUED:' + home.id)
    console.log(JSON.stringify({ problemId: home.id, inventoryOperation: result.operationId }))
  }
}

main().catch(error => { console.error(error.code || error.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
