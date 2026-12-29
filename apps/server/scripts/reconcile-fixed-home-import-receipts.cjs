const { createHash } = require('node:crypto')
const { prisma } = require('../dist/prisma.js')
const { acquireProblemMutationLock } = require('../dist/modules/problem/problem.testset-slot.service.js')

const problemIds = Array.from({ length: 10 }, (_, index) => 19396 + index)
const fileRole = name => typeof name !== 'string' ? null : /\.in$/i.test(name) ? 'input' : /\.(out|ans)$/i.test(name) ? 'output' : null
const key = (role, sha256, size) => JSON.stringify([role, sha256, size])
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const sourceFilter = { OR: [
  { kind: 'UPLOAD', source: 'judge-local-upload', state: 'VERIFYING' },
  { kind: 'IMPORT', source: 'orchestrated-import', state: { in: ['DB_COMMITTED', 'RECONCILE_REQUIRED'] } },
] }

async function planProblem(tx, id) {
  const home = await tx.problemJudgeHome.findUniqueOrThrow({ where: { problemId: id }, include: { JudgeNode: true, CurrentInventory: { include: { Entries: true } } } })
  const { JudgeNode: node, CurrentInventory: inventory } = home
  if (home.dataState !== 'READY' || !node.enabled || !node.connected || node.draining || !node.connectionId || !node.processBootId || !node.lastSeenAt || Date.now() - node.lastSeenAt.getTime() > 60_000
    || !inventory?.complete || inventory.status !== 'VERIFIED' || inventory.judgeId !== node.judgeId || inventory.homeEpoch !== home.homeEpoch || inventory.connectionId !== node.connectionId || inventory.processBootId !== node.processBootId
    || inventory.dataVolumeId !== (node.expectedDataVolumeId || node.reportedDataVolumeId || `legacy-local:${node.judgeId}`)
    || inventory.inventoryManifestHash !== home.dataManifestHash) throw new Error('HOME_EVIDENCE_STALE:' + id)
  const slot = await tx.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: id, slot: 'STABLE' } }, include: { Cases: { include: { InputObject: true, OutputObject: true } } } })
  if (slot.mode !== 'acm' || slot.writerGateClosed || !slot.datasetManifestHash) throw new Error('SLOT_NOT_ELIGIBLE:' + id)
  const ongoing = await tx.problemTestSetWriter.count({ where: { problemId: id, status: { notIn: ['SUCCEEDED', 'FAILED', 'CANCELLED'] } } })
  if (ongoing) throw new Error('SLOT_CHANGE_IN_PROGRESS:' + id)
  const files = await tx.testdataFile.findMany({ where: { problemId: id }, select: { filename: true, sha256: true, size: true, pendingDeleteAt: true } })
  if (files.some(file => file.pendingDeleteAt)) throw new Error('DELETE_IN_PROGRESS:' + id)
  const byName = new Map(files.map(file => [file.filename, file]))
  const entries = new Map(inventory.Entries.map(file => [file.filename, file]))
  const physical = new Set(inventory.Entries.map(file => key(file.role, file.sha256, file.size)))
  const active = new Set()
  for (const c of slot.Cases.filter(item => item.source === 'official')) {
    for (const [role, name, object] of [['input', c.inputName, c.InputObject], ['output', c.outputName, c.OutputObject]]) {
      const entry = entries.get(name)
      if (entry?.role !== role || entry.sha256 !== object.sha256 || entry.size !== object.size) throw new Error('ACTIVE_FILE_EVIDENCE_MISMATCH:' + id)
      active.add(key(role, object.sha256, object.size))
    }
  }
  const operations = await tx.testdataOperation.findMany({ where: { ...sourceFilter, problemId: id, slot: 'STABLE' }, orderBy: { id: 'asc' } })
  const updates = []
  const blocked = []
  for (const operation of operations) {
    const { metadata } = operation
    if (!metadata || !Array.isArray(metadata.files) || !metadata.files.length || (operation.homeEpoch !== null && operation.homeEpoch !== home.homeEpoch)) { blocked.push(operation.id); continue }
    let deduplicated = 0
    const covered = metadata.files.every(file => {
      const role = fileRole(file?.filename)
      if (!role || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0) return false
      const identity = key(role, file.sha256, file.size)
      if (operation.kind === 'IMPORT' ? !active.has(identity) : !physical.has(identity)) return false
      const exact = entries.get(file.filename)
      if (exact?.sha256 === file.sha256 && exact.size === file.size && exact.role === role) return true
      // A duplicate can be represented by another numeric file of the same role.
      // An occupied name carrying different content is ambiguous and stops reconciliation.
      if (exact || byName.has(file.filename)) return false
      deduplicated++
      return true
    })
    if (!covered) { blocked.push(operation.id); continue }
    if (operation.kind === 'IMPORT') {
      if (metadata.mode !== 'append' || metadata.source !== 'official' || metadata.writerId || metadata.remoteFiles?.length || !operation.actorUserId) { blocked.push(operation.id); continue }
      const writer = await tx.problemTestSetWriter.findFirst({ where: { problemId: id, slot: 'STABLE', status: 'SUCCEEDED', requestedBy: operation.actorUserId,
        requestedAt: { gte: operation.createdAt }, datasetManifestHash: slot.datasetManifestHash }, orderBy: { finishedAt: 'desc' }, select: { id: true } })
      if (!writer) { blocked.push(operation.id); continue }
      updates.push({ id: operation.id, state: operation.state, kind: operation.kind, deduplicated, effectiveWriterId: writer.id, updatedAt: operation.updatedAt.toISOString() })
    } else updates.push({ id: operation.id, state: operation.state, kind: operation.kind, deduplicated, updatedAt: operation.updatedAt.toISOString() })
  }
  return { id, inventoryId: inventory.id, manifestHash: slot.datasetManifestHash, fencingToken: slot.fencingToken, updates, blocked }
}

async function main() {
  const [database, expected] = process.argv.slice(2)
  const [actual] = await prisma.$queryRaw`select current_database() as db, current_schema() as schema`
  if (!database || database !== actual.db || actual.schema !== 'public' || process.env.JUDGE_DATA_MODE !== 'single_home_local') throw new Error('DATABASE_IDENTITY_MISMATCH')
  await prisma.$transaction(async tx => {
    if (expected) for (const id of problemIds) await acquireProblemMutationLock(tx, id)
    const plan = []
    for (const id of problemIds) plan.push(await planProblem(tx, id))
    const confirmed = digest(plan)
    const updates = plan.flatMap(row => row.updates)
    console.log(JSON.stringify({ digest: confirmed, uploads: updates.filter(row => row.kind === 'UPLOAD').length,
      imports: updates.filter(row => row.kind === 'IMPORT').length, blocked: plan.reduce((n, row) => n + row.blocked.length, 0) }))
    if (!expected) return
    if (expected !== confirmed) throw new Error('PREVIEW_CHANGED')
    const reconciledAt = new Date().toISOString()
    for (const row of plan) for (const update of row.updates) {
      const current = await tx.testdataOperation.findUniqueOrThrow({ where: { id: update.id }, select: { metadata: true, errorCode: true } })
      const result = await tx.testdataOperation.updateMany({ where: { id: update.id, state: update.state, updatedAt: new Date(update.updatedAt) }, data: {
        state: 'SUCCEEDED', errorCode: null,
        metadata: { ...current.metadata, inventorySnapshotId: row.inventoryId, phase: 'finished', receiptRepair: {
          source: 'fixed-home-receipt-reconciliation-v1', previousState: update.state, previousErrorCode: current.errorCode, deduplicatedFiles: update.deduplicated,
          ...(update.effectiveWriterId ? { effectiveWriterId: update.effectiveWriterId, manifestHash: row.manifestHash } : {}),
          reconciledAt, previewDigest: confirmed,
        } },
      } })
      if (result.count !== 1) throw new Error('OPERATION_CHANGED:' + update.id)
    }
    console.log('settled', updates.length)
  }, { timeout: 60_000 })
}

main().catch(error => { console.error(error.code || error.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
