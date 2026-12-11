import crypto from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import type { Response } from 'express'
import type { Prisma } from '@prisma/client'
import yazl from 'yazl'
import type { JwtPayload } from '@oi-manager/shared'
import { prisma } from '../../../prisma'
import { judgeLocalDataMode } from '../../judge/application/judge-data-replica.service'
import { streamJudgeLocalTestdataDownload } from '../../judge/application/judge-local-data-relay.service'
import { canModifyProblem } from '../../problem/problem.access'
import { loadTestSetSlotSpec, acquireTestSetReader, releaseTestSetReader, testSetSlotAbsolutePath, type TestSetSlotSpec } from '../../problem/problem.testset-slot.service'
import { authorizeTestdata, resolveTestdataDownload, TestdataApplicationError } from './testdata.service'
import { testdataOperationView } from './testdata-import.service'
import { createTestdataReadStream, safeTestdataJoin, testdataContentDisposition } from '../testdata-storage'

type SnapshotFile = { filename: string; size: number; sha256: string; role: 'input' | 'output' }
type SnapshotPair = { input: string; output: string; source: 'sample' | 'official' | 'hack' }
type ExportMeta = {
  requestKey: string
  mode: 'append'
  source: 'official'
  files: SnapshotFile[]
  pairs: SnapshotPair[]
  slot: 'STABLE'
  fencingToken: number
  graphHash: string
  judgeConfigHash: string
  /** Resolved scoring/case arrangement needed for a round-trip import. */
  scoreSpec: TestSetSlotSpec
  /** Judge configuration is exported alongside its content hash so imports can restore it. */
  judgeConfig: string | null
  datasetManifestHash: string | null
  readerId?: number
}

function parseMeta(value: Prisma.JsonValue | null): ExportMeta | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Record<string, unknown>
  if (typeof raw.requestKey !== 'string' || !Array.isArray(raw.files) || !Array.isArray(raw.pairs)) return null
  const files = raw.files.flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const file = item as Record<string, unknown>
    if (typeof file.filename !== 'string' || typeof file.sha256 !== 'string' || typeof file.size !== 'number') return []
    return [{ filename: file.filename, size: file.size, sha256: file.sha256, role: file.role === 'output' ? 'output' as const : 'input' as const }]
  })
  const pairs = raw.pairs.flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const pair = item as Record<string, unknown>
    if (typeof pair.input !== 'string' || typeof pair.output !== 'string') return []
    const source: SnapshotPair['source'] = pair.source === 'sample' || pair.source === 'hack' ? pair.source : 'official'
    return [{ input: pair.input, output: pair.output, source }]
  })
  if (raw.slot !== 'STABLE' || !Number.isSafeInteger(raw.fencingToken) || typeof raw.graphHash !== 'string' || typeof raw.judgeConfigHash !== 'string') return null
  if (!raw.scoreSpec || typeof raw.scoreSpec !== 'object' || Array.isArray(raw.scoreSpec)) return null
  const scoreSpec = raw.scoreSpec as TestSetSlotSpec
  if (scoreSpec.mode !== 'acm' && scoreSpec.mode !== 'oi') return null
  if (raw.judgeConfig !== null && typeof raw.judgeConfig !== 'string' && typeof raw.judgeConfig !== 'undefined') return null
  return {
    requestKey: String(raw.requestKey),
    mode: 'append', source: 'official', files, pairs, slot: 'STABLE',
    fencingToken: Number(raw.fencingToken),
    graphHash: raw.graphHash,
    judgeConfigHash: raw.judgeConfigHash,
    scoreSpec,
    judgeConfig: typeof raw.judgeConfig === 'string' ? raw.judgeConfig : null,
    datasetManifestHash: typeof raw.datasetManifestHash === 'string' ? raw.datasetManifestHash : null,
    readerId: Number.isSafeInteger(raw.readerId) ? Number(raw.readerId) : undefined,
  }
}

function requestHash(problemId: number, requestKey: string, expectedRevision?: string) {
  return crypto.createHash('sha256').update(JSON.stringify({ problemId, requestKey, expectedRevision: expectedRevision || null, kind: 'EXPORT' })).digest('hex')
}

function asExportError(error: unknown, fallback = '数据导出失败') {
  if (error instanceof TestdataApplicationError) return error
  return new TestdataApplicationError(409, fallback, error instanceof Error ? error.message : 'TESTDATA_EXPORT_FAILED')
}

async function buildSnapshot(problemId: number) {
  const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot: 'STABLE' } } })
  if (!slot) throw new TestdataApplicationError(409, '尚未应用正式评测数据', 'TESTDATA_EXPORT_UNCONFIGURED')
  const spec = await loadTestSetSlotSpec(problemId, 'STABLE')
  if (!spec) throw new TestdataApplicationError(409, '正式评测数据安排不存在', 'TESTDATA_EXPORT_UNCONFIGURED')
  const cases = spec.mode === 'acm' ? spec.cases || [] : (spec.subtasks || []).flatMap(item => item.groups.flatMap(group => group.cases))
  const formal = cases.filter(item => item.source !== 'sample')
  if (!formal.length) throw new TestdataApplicationError(409, '没有可导出的正式测试点', 'TESTDATA_EXPORT_EMPTY')

  const objectIds = [...new Set(cases.flatMap(item => [item.inputObjectId, item.outputObjectId]))]
  const objects = await prisma.testdataObject.findMany({ where: { problemId, id: { in: objectIds } }, select: { id: true, sha256: true, size: true, storageKey: true } })
  const byId = new Map(objects.map(item => [item.id, item]))
  const files = new Map<string, SnapshotFile>()
  const pairs: SnapshotPair[] = []
  for (const item of cases) {
    const input = byId.get(item.inputObjectId), output = byId.get(item.outputObjectId)
    if (!input || !output) throw new TestdataApplicationError(409, `测试点 ${item.inputName} 的对象记录不完整`, 'ACTIVE_OBJECT_MISSING')
    const add = (filename: string, object: typeof input, role: SnapshotFile['role']) => {
      const previous = files.get(filename)
      if (previous && (previous.sha256 !== object.sha256 || previous.role !== role)) throw new TestdataApplicationError(409, `文件名 ${filename} 对应多个内容`, 'DATASET_LOGICAL_NAME_CONFLICT')
      files.set(filename, { filename, size: object.size, sha256: object.sha256, role })
    }
    add(item.inputName, input, 'input'); add(item.outputName, output, 'output')
    pairs.push({ input: item.inputName, output: item.outputName, source: item.source === 'sample' ? 'sample' : item.source === 'hack' ? 'hack' : 'official' })
  }
  return { slot, spec, files: [...files.values()], pairs }
}

async function verifyFixedJudgeSnapshot(problemId: number, files: SnapshotFile[]) {
  const home = await prisma.problemJudgeHome.findUnique({
    where: { problemId },
    include: { CurrentInventory: { include: { Entries: true } }, JudgeNode: true },
  })
  if (!home || !home.CurrentInventory || home.CurrentInventory.status !== 'VERIFIED' || !home.JudgeNode.connected) {
    throw new TestdataApplicationError(409, '评测节点数据尚未同步完成，请稍后导出', 'INVENTORY_PENDING')
  }
  const entries = new Map(home.CurrentInventory.Entries.map(item => [item.filename, item]))
  const missing = files.filter(file => {
    const entry = entries.get(file.filename)
    return !entry || entry.size !== file.size || entry.sha256 !== file.sha256
  })
  if (missing.length) throw new TestdataApplicationError(409, `评测节点缺少或未核验文件 ${missing[0].filename}，请稍后导出`, 'ACTIVE_HASH_MISMATCH', { filenames: missing.map(file => file.filename) })
  return { homeEpoch: home.homeEpoch, inventorySnapshotId: home.CurrentInventory.id }
}

async function verifyLocalSnapshot(problemId: number, slot: { materializedPath: string }, files: SnapshotFile[]) {
  const root = testSetSlotAbsolutePath(problemId, slot)
  for (const file of files) {
    const target = safeTestdataJoin(root, file.filename)
    const stat = await fs.promises.stat(target).catch(() => null)
    if (!stat?.isFile() || stat.size !== file.size) throw new TestdataApplicationError(409, `导出文件 ${file.filename} 不存在或大小不一致`, 'ACTIVE_OBJECT_MISSING', { filenames: [file.filename] })
    const hash = crypto.createHash('sha256')
    for await (const chunk of fs.createReadStream(target)) hash.update(chunk)
    if (hash.digest('hex') !== file.sha256) throw new TestdataApplicationError(409, `导出文件 ${file.filename} 摘要不一致`, 'ACTIVE_HASH_MISMATCH', { filenames: [file.filename] })
  }
}

export async function createTestdataExport(user: JwtPayload, problemId: string, input: { requestKey?: string; expectedRevision?: string }) {
  const problem = await authorizeTestdata(user, problemId, 'read')
  if (!canModifyProblem(user, problem)) throw new TestdataApplicationError(403, '没有导出当前题目数据的权限', 'NOT_AUTHORIZED')
  const numericProblemId = Number(problemId)
  const requestKey = input.requestKey || crypto.randomUUID()
  const hash = requestHash(numericProblemId, requestKey, input.expectedRevision)
  const existing = await prisma.testdataOperation.findUnique({ where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'EXPORT', requestHash: hash } } })
  if (existing) return testdataOperationView(existing)
  const snapshot = await buildSnapshot(numericProblemId)
  if (input.expectedRevision && input.expectedRevision.includes(':')) {
    const expectedFence = Number(input.expectedRevision.split(':')[1])
    if (!Number.isSafeInteger(expectedFence) || expectedFence !== snapshot.slot.fencingToken) throw new TestdataApplicationError(409, '评测数据已变化，请刷新后重新导出', 'DATA_OPERATION_BASE_CHANGED')
  }
  let created
  try {
    created = await prisma.testdataOperation.create({
      data: {
        problemId: numericProblemId, kind: 'EXPORT', slot: 'STABLE', requestHash: hash, actorUserId: String(user.userId), source: 'orchestrated-export', state: 'REQUESTED',
        metadata: {
          requestKey, mode: 'append', source: 'official', files: snapshot.files, pairs: snapshot.pairs, slot: 'STABLE', fencingToken: snapshot.slot.fencingToken,
          graphHash: snapshot.slot.graphHash, judgeConfigHash: snapshot.slot.judgeConfigHash, scoreSpec: snapshot.spec,
          judgeConfig: snapshot.slot.judgeConfig, datasetManifestHash: snapshot.slot.datasetManifestHash,
        } satisfies Prisma.InputJsonValue,
      },
    })
  } catch (error) {
    // Idempotency applies to export creation as well. A concurrent request
    // may win the unique key after the snapshot was built; observe that
    // durable operation instead of reporting an opaque database conflict.
    if ((error as { code?: string })?.code !== 'P2002') throw error
    const concurrent = await prisma.testdataOperation.findUnique({ where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'EXPORT', requestHash: hash } } })
    if (!concurrent) throw error
    return testdataOperationView(concurrent)
  }
  let reader: { id: number } | null = null
  try {
    const acquired = await acquireTestSetReader({ problemId: numericProblemId, slot: 'STABLE', ownerType: 'DATA_EXPORT', ownerId: created.id, expiresAt: new Date(Date.now() + 15 * 60_000) })
    reader = { id: acquired.reader.id }
    if (acquired.slot.fencingToken !== snapshot.slot.fencingToken || acquired.slot.graphHash !== snapshot.slot.graphHash || acquired.slot.judgeConfigHash !== snapshot.slot.judgeConfigHash) throw new TestdataApplicationError(409, '正式评测数据已变化，请重新创建导出', 'DATA_OPERATION_BASE_CHANGED')
    const homeInfo = judgeLocalDataMode() ? await verifyFixedJudgeSnapshot(numericProblemId, snapshot.files) : null
    if (!judgeLocalDataMode()) await verifyLocalSnapshot(numericProblemId, acquired.slot, snapshot.files)
    const updated = await prisma.testdataOperation.update({ where: { id: created.id }, data: { homeEpoch: homeInfo?.homeEpoch, metadata: { requestKey, mode: 'append', source: 'official', files: snapshot.files, pairs: snapshot.pairs, slot: 'STABLE', fencingToken: snapshot.slot.fencingToken, graphHash: snapshot.slot.graphHash, judgeConfigHash: snapshot.slot.judgeConfigHash, scoreSpec: snapshot.spec, judgeConfig: snapshot.slot.judgeConfig, datasetManifestHash: snapshot.slot.datasetManifestHash, ...(homeInfo ? { inventorySnapshotId: homeInfo.inventorySnapshotId } : {}), readerId: reader.id } satisfies Prisma.InputJsonValue } })
    return testdataOperationView(updated)
  } catch (error) {
    if (reader) await releaseTestSetReader(reader.id, 'RELEASED').catch(() => undefined)
    await prisma.testdataOperation.update({ where: { id: created.id }, data: { state: 'FAILED', errorCode: error instanceof TestdataApplicationError ? error.code : 'TESTDATA_EXPORT_READER_FAILED' } }).catch(() => undefined)
    throw asExportError(error, '当前测试数据正在更新，暂时无法创建导出')
  }
}

export async function getTestdataExportOperation(user: JwtPayload, problemId: string, operationId: string) {
  await authorizeTestdata(user, problemId, 'read')
  const operation = await prisma.testdataOperation.findFirst({ where: { id: operationId, problemId: Number(problemId), kind: 'EXPORT', actorUserId: String(user.userId) } })
  if (!operation) throw new TestdataApplicationError(404, '数据导出操作不存在', 'DATA_OPERATION_NOT_FOUND')
  return testdataOperationView(operation)
}

/** Close abandoned export intents after their short-lived Reader protection expires. */
export async function reconcileTestdataExportOperations(now = new Date()) {
  const operations = await prisma.testdataOperation.findMany({
    where: { kind: 'EXPORT', state: { in: ['REQUESTED', 'VERIFYING'] } }, take: 500,
  })
  let reconciled = 0
  for (const operation of operations) {
    const meta = parseMeta(operation.metadata)
    if (!meta?.readerId) continue
    const reader = await prisma.problemTestSetReader.findUnique({ where: { id: meta.readerId }, select: { status: true, expiresAt: true } })
    if (reader?.status === 'ACTIVE' && (!reader.expiresAt || reader.expiresAt > now)) continue
    const changed = await prisma.testdataOperation.updateMany({ where: { id: operation.id, state: { in: ['REQUESTED', 'VERIFYING'] } }, data: { state: 'UNCERTAIN', errorCode: 'TESTDATA_EXPORT_EXPIRED' } })
    reconciled += changed.count
  }
  return { reconciled }
}

export async function streamTestdataExport(user: JwtPayload, problemId: string, operationId: string, response: Response) {
  await authorizeTestdata(user, problemId, 'read')
  const numericProblemId = Number(problemId)
  const operation = await prisma.testdataOperation.findFirst({ where: { id: operationId, problemId: numericProblemId, kind: 'EXPORT', actorUserId: String(user.userId) } })
  if (!operation) throw new TestdataApplicationError(404, '数据导出操作不存在', 'DATA_OPERATION_NOT_FOUND')
  if (operation.state === 'SUCCEEDED') throw new TestdataApplicationError(409, '该导出已完成，请重新创建导出操作', 'DATA_OPERATION_NOT_RETRYABLE')
  const meta = parseMeta(operation.metadata)
  if (!meta || !meta.readerId) throw new TestdataApplicationError(409, '导出任务已失效，请重新发起', 'DATA_OPERATION_INVALID')
  const reader = await prisma.problemTestSetReader.findUnique({ where: { id: meta.readerId }, select: { status: true, expiresAt: true } })
  if (!reader || reader.status !== 'ACTIVE' || (reader.expiresAt && reader.expiresAt <= new Date())) {
    throw new TestdataApplicationError(409, '导出保护已失效，请重新创建导出操作', 'DATA_OPERATION_NOT_RETRYABLE')
  }
  const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: numericProblemId, slot: 'STABLE' } } })
  if (!slot || slot.fencingToken !== meta.fencingToken || slot.graphHash !== meta.graphHash || slot.judgeConfigHash !== meta.judgeConfigHash) {
    await prisma.testdataOperation.update({ where: { id: operation.id }, data: { state: 'FAILED', errorCode: 'DATA_OPERATION_BASE_CHANGED' } }).catch(() => undefined)
    await releaseTestSetReader(meta.readerId, 'RELEASED').catch(() => undefined)
    throw new TestdataApplicationError(409, '正式评测数据已变化，请重新创建导出', 'DATA_OPERATION_BASE_CHANGED')
  }
  let streamStarted = false
  try {
    if (judgeLocalDataMode()) await verifyFixedJudgeSnapshot(numericProblemId, meta.files)
    else await verifyLocalSnapshot(numericProblemId, slot, meta.files)

    const zip = new yazl.ZipFile()
    const manifest = {
      format: 'carits-testdata', version: 3, problemId: numericProblemId, slot: meta.slot, graphHash: meta.graphHash, judgeConfigHash: meta.judgeConfigHash,
      // Keep the resolved arrangement and judge configuration in the package so
      // importing it can recreate the same scoring semantics, not just bytes.
      scoreSpec: meta.scoreSpec, judgeConfig: meta.judgeConfig,
      exportedAt: new Date().toISOString(), files: meta.files.map(file => ({ filename: `data/${file.filename}`, size: file.size, sha256: file.sha256, role: file.role })),
      cases: meta.pairs.map((pair, index) => ({ id: `case-${index + 1}`, order: index + 1, source: pair.source, input: `data/${pair.input}`, output: `data/${pair.output}` })),
    }
    zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), 'manifest.json')
    for (const file of meta.files) {
      if (judgeLocalDataMode()) {
        const remote = await streamJudgeLocalTestdataDownload(problemId, file.filename)
        const remoteStream = remote.stream as any
        // The inventory proof protects the logical snapshot, while the
        // download response authenticates the bytes that are actually being
        // streamed into the archive.  Never turn a missing or mismatched
        // relay header into a seemingly successful ZIP.
        if (remote.size !== file.size || remote.sha256?.toLowerCase() !== file.sha256.toLowerCase()) {
          remoteStream.destroy?.()
          throw new TestdataApplicationError(409, `导出文件 ${file.filename} 的远端摘要与快照不一致`, 'ACTIVE_HASH_MISMATCH', { filenames: [file.filename] })
        }
        remoteStream.once?.('error', (error: Error) => (zip.outputStream as any).destroy(error))
        zip.addReadStream(remoteStream, `data/${file.filename}`)
      } else {
        const target = safeTestdataJoin(testSetSlotAbsolutePath(numericProblemId, slot), file.filename)
        const localStream = fs.createReadStream(target)
        localStream.once('error', error => (zip.outputStream as any).destroy(error))
        zip.addReadStream(localStream, `data/${file.filename}`)
      }
    }
    await prisma.testdataOperation.updateMany({ where: { id: operation.id, state: 'REQUESTED' }, data: { state: 'VERIFYING', errorCode: null } })
    const completion = new Promise<void>(resolve => {
      let settled = false
      const finish = async (state: 'SUCCEEDED' | 'FAILED' | 'UNCERTAIN', errorCode: string | null) => {
        if (settled) return
        settled = true
        await prisma.testdataOperation.updateMany({ where: { id: operation.id, state: { in: ['REQUESTED', 'VERIFYING'] } }, data: { state, errorCode } }).catch(() => undefined)
        await releaseTestSetReader(meta.readerId!, 'RELEASED').catch(() => undefined)
        resolve()
      }
      zip.outputStream.once('end', () => { void finish('SUCCEEDED', null) })
      zip.outputStream.once('error', () => { void finish('UNCERTAIN', 'TESTDATA_EXPORT_STREAM_FAILED') })
      response.once('close', () => {
        if (!response.writableEnded) void finish('UNCERTAIN', 'TESTDATA_EXPORT_CLIENT_DISCONNECTED')
      })
    })
    response.setHeader('Content-Type', 'application/zip')
    response.setHeader('Content-Disposition', testdataContentDisposition(`${numericProblemId}-testdata.zip`))
    zip.outputStream.pipe(response)
    zip.end()
    streamStarted = true
    return completion
  } catch (error) {
    if (!streamStarted) {
      await prisma.testdataOperation.updateMany({ where: { id: operation.id, state: { in: ['REQUESTED', 'VERIFYING'] } }, data: { state: 'FAILED', errorCode: error instanceof TestdataApplicationError ? error.code : 'TESTDATA_EXPORT_PREPARE_FAILED' } }).catch(() => undefined)
      await releaseTestSetReader(meta.readerId, 'RELEASED').catch(() => undefined)
    }
    throw asExportError(error, '当前测试数据无法完整导出，原数据未改变')
  }
}

export async function streamBatchTestdataDownload(
  problemId: string,
  fileIds: string[],
  archiveSuffix: string | undefined,
  response: Response,
) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) throw new TestdataApplicationError(404, '题目不存在', 'PROBLEM_NOT_FOUND')
  const uniqueIds = [...new Set(fileIds.map(id => id.trim()).filter(id => /^[1-9]\d*$/.test(id)))]
  if (!uniqueIds.length) throw new TestdataApplicationError(400, '请选择至少一个测试数据文件', 'TESTDATA_BATCH_EMPTY')
  if (uniqueIds.length > 500) throw new TestdataApplicationError(400, '单次批量下载最多支持 500 个文件', 'TESTDATA_BATCH_TOO_LARGE')

  const remoteMode = judgeLocalDataMode()
  const resolved: Array<{ filename: string }> = []
  for (const fileId of uniqueIds) {
    const file = await resolveTestdataDownload(problemId, { fileId }, { allowRemotePhysicalFile: remoteMode })
    resolved.push({ filename: file.filename })
  }

  const zip = new yazl.ZipFile()
  const seenNames = new Set<string>()
  const openedStreams: Array<{ destroy?: () => void }> = []
  try {
    for (const item of resolved) {
      const entryName = item.filename.replace(/\\/g, '/').replace(/^\/+/, '')
      if (!entryName || seenNames.has(entryName)) continue
      seenNames.add(entryName)
      if (remoteMode) {
        const remote = await streamJudgeLocalTestdataDownload(problemId, item.filename)
        const remoteStream = remote.stream as any
        openedStreams.push(remoteStream)
        remoteStream.once?.('error', (error: Error) => (zip.outputStream as any).destroy(error))
        zip.addReadStream(remoteStream, entryName)
      } else {
        const localStream = createTestdataReadStream(problemId, item.filename)
        openedStreams.push(localStream)
        await once(localStream, 'open')
        localStream.once('error', (error: Error) => (zip.outputStream as any).destroy(error))
        zip.addReadStream(localStream, entryName)
      }
    }
  } catch (error) {
    for (const stream of openedStreams) stream.destroy?.()
    throw error
  }

  const safeSuffix = (archiveSuffix || 'selected').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'selected'
  response.setHeader('Content-Type', 'application/zip')
  response.setHeader('Content-Disposition', testdataContentDisposition(`${numericProblemId}-testdata-${safeSuffix}.zip`))
  zip.outputStream.pipe(response)
  zip.end()
  await new Promise<void>((resolve, reject) => {
    zip.outputStream.once('end', resolve)
    zip.outputStream.once('error', reject)
    response.once('close', resolve)
  })
}

