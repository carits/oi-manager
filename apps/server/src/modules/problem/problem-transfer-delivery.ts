import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { Readable } from 'node:stream'
import type { Request } from 'express'
import type { ProblemTransfer, ProblemTransferAsset } from '@prisma/client'
import { transferSpaceEstimate } from './problem-transfer-manifest'
import { prisma } from '../../prisma'
import { fileService } from '../../lib/storage'
import { getTestdataBlobStore, problemBlobKey } from '../storage/blob-store'
import { judgeLocalDataMode, requestHomeInventory } from '../judge/application/judge-data-replica.service'
import {
  streamJudgeLocalTestdata,
  ensureJudgeLocalUploadHome,
  JudgeLocalFileAbsent,
} from '../judge/application/judge-local-data-relay.service'
import {
  reserveNumericTestdataBatch,
  recordJudgeLocalTestdata,
  uploadTestdata,
  type TestdataWriteGuard,
} from '../testdata/application/testdata.service'
import { getSlotJudgeReadiness } from './problem.judge-readiness.service'
import {
  replaceTestSetSlot,
  loadTestSetSlotSpec,
  projectRevisionConfig,
  type SlotCaseSpec,
  type TestSetSlotSpec,
} from './problem.testset-slot.service'
import yaml from 'js-yaml'
import { hashQualityEvidence } from './problem.quality-hash'
import {
  hashBytes,
  readSource,
  reject,
  jsonValue,
  meaning,
  type FrozenEntry,
  type TransferManifest,
  type FrozenPair,
} from './problem-transfer-manifest'
import { executionPermission, frozenBytes, lockTransfer } from './problem-transfer.service'
import { materializeAuthoring } from './problem-transfer-authoring'
import { reservePersonalProblemSlot } from './problem-library-quota'
import { generateCaritsProblemId } from './problem.helpers'
import { stageTransferredChecker } from './infrastructure/problem-checker-storage'
import crypto from 'node:crypto'

type AssetMap = Map<string, ProblemTransferAsset>
type PairReceipt = {
  inputName: string
  outputName: string
  inputObjectId: number
  outputObjectId: number
  testcaseId: number | null
}
async function transferCheckers(t: ProblemTransfer, target: number, rows: AssetMap, check: () => Promise<void>) {
  for (const r of rows.values()) {
    const l = r.locator as unknown as FrozenEntry['locator']
    if (l.kind !== 'checker') continue
    await check()
    const entry: FrozenEntry = {
      key: r.logicalKey,
      size: Number(r.size),
      digest: r.digest,
      locator: { ...l, sourceId: target },
    }
    if (r.receipt) {
      await readSource(entry)
      continue
    }
    const bytes = await frozenBytes(t.id, r.logicalKey, r.digest, Number(r.size))
    const installation = stageTransferredChecker(target, l.filename, bytes)
    try {
      await prisma.$transaction(async (tx) => {
        const state = await lockTransfer(tx, t.id)
        if (state.status !== 'RUNNING' || state.leaseGeneration !== t.leaseGeneration)
          reject('TRANSFER_LEASE_EXPIRED', '任务已被重新领取')
        const identity = { problemId: target, fileName: l.filename }
        const data = {
          fileSize: bytes.length,
          language: l.language,
          fileUrl: '/api/problems/' + target + '/checker/' + encodeURIComponent(l.filename) + '/download',
        }
        await tx.problemChecker.upsert({
          where: { problemId_fileName: identity },
          create: { ...identity, ...data, id: crypto.randomUUID() },
          update: data,
        })
        await tx.problemTransferAsset.update({ where: { id: r.id }, data: { receipt: jsonValue({ entry }) } })
      })
    } catch (error) {
      installation.rollback()
      throw error
    }
    installation.commit()
    await readSource(entry)
  }
}
export async function prepareTarget(t: ProblemTransfer, m: TransferManifest) {
  return prisma.$transaction(async (tx) => {
    const state = await lockTransfer(tx, t.id)
    if (state.status !== 'RUNNING' || state.leaseGeneration !== t.leaseGeneration)
      reject('TRANSFER_LEASE_EXPIRED', '任务已被重新领取')
    if (state.targetProblemId) return state.targetProblemId
    await executionPermission(tx, t)
    if (t.targetScope === 'personal') await reservePersonalProblemSlot(tx, t.targetUserId!)
    const entries =
      t.targetScope === 'personal'
        ? await tx.problemTransferAsset.aggregate({
            where: { transferId: t.id },
            _sum: { size: true },
          })
        : null
    const transferReservedBytes = entries
      ? transferSpaceEstimate({ manifest: m, entries: [{ size: Number(entries._sum.size ?? 0n) }] }).targetBytes
      : 0
    const localCopy =
      t.mode === 'COPY' && t.targetScope === 'personal' && t.sourceKey === t.targetKey && t.targetUserId === t.actorUserId
    const identity = localCopy
      ? { platform: 'carits', problemId: await generateCaritsProblemId(tx) }
      : { platform: m.core.platform, problemId: m.core.problemId }
    const identityLock =
      'library-identity:' + JSON.stringify([t.targetKey, identity.platform.toLowerCase(), identity.problemId.toLowerCase()])
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${identityLock},0)) IS NULL AS locked`
    const occupied = await tx.problem.findFirst({
      where: {
        libraryKey: t.targetKey,
        platform: { equals: identity.platform, mode: 'insensitive' },
        problemId: { equals: identity.problemId, mode: 'insensitive' },
      },
      select: { id: true },
    })
    if (occupied) reject('TRANSFER_TARGET_CONFLICT', '目标题号已被占用，来源题保持原状')
    const p = await tx.problem.create({
      data: {
        ...m.core,
        ...identity,
        transferReservedBytes,
        description: null,
        solutionMarkdown: null,
        statementPdfUrl: null,
        solutionPdfUrl: null,
        createdByUserId: t.actorUserId,
        ownerId: t.targetUserId ?? t.acceptedBy!,
        ownerType: t.targetScope === 'platform' ? 'admin' : t.targetScope === 'personal' ? 'user' : 'teacher',
        organizationId: t.targetOrganizationId,
        libraryScope: t.targetScope === 'organization' ? 'school' : t.targetScope,
        personalOwnerUserId: t.targetUserId,
        libraryKey: t.targetKey,
        sourceProblemId: t.sourceProblemId,
        targetPendingTransferId: t.id,
        status: 'draft',
        visibility: 'private',
      },
    })
    let admissionId: string | null = null
    if (t.targetScope === 'platform') {
      const source = await tx.problem.findUniqueOrThrow({
        where: { id: t.sourceProblemId },
        select: { organizationId: true },
      })
      const a = await tx.platformProblemAdmission.create({
        data: {
          sourceProblemId: t.sourceProblemId,
          applicantUserId: t.actorUserId,
          organizationId: source.organizationId,
          status: 'SUBMITTED',
          revision: 1,
          requestReason: '跨题库转移申请',
          snapshot: { transferId: t.id, manifestHash: t.manifestHash },
          Candidate: {
            create: {
              targetProblemId: p.id,
              snapshotHash: t.manifestHash,
              frozenSnapshot: { transferId: t.id },
              progress: {},
              stage: 'transfer_preparing',
            },
          },
        },
      })
      admissionId = a.id
    }
    await tx.problemTransfer.update({
      where: { id: t.id },
      data: { targetProblemId: p.id, platformAdmissionId: admissionId },
    })
    return p.id
  })
}

function applyUrlMap(text: string | null, urls: Map<number, string>) {
  return (
    text?.replace(
      /\/api\/files\/(\d+)\/(?:download|public)\b/g,
      (_url, id) => urls.get(Number(id)) ?? reject('TRANSFER_FILE_UNMAPPED', '有附件尚未交付'),
    ) ?? null
  )
}
async function transferAttachments(
  t: ProblemTransfer,
  target: number,
  m: TransferManifest,
  rows: AssetMap,
  check: () => Promise<void>,
) {
  const urls = new Map<number, string>()
  for (const r of rows.values()) {
    const l = r.locator as unknown as FrozenEntry['locator']
    if (l.kind !== 'attachment') continue
    await check()
    const exact = {
      ownerType: 'problem',
      ownerId: String(target),
      originalName: l.name,
      sha256Hash: r.digest,
      status: 'active',
      mimeType: l.mime,
      category: l.category,
    }
    let f = await prisma.file.findFirst({ where: exact })
    if (!f) {
      const bytes = await frozenBytes(t.id, r.logicalKey, r.digest, Number(r.size))
      const stored = await fileService.upload(bytes, {
        ownerType: 'problem',
        ownerId: String(target),
        originalName: l.name,
        mimeType: l.mime,
        category: l.category,
      })
      f = await prisma.file.findUniqueOrThrow({ where: { id: stored.id } })
    }
    if (hashBytes((await fileService.download(f.id)).buffer) !== r.digest)
      reject('TRANSFER_TARGET_CORRUPT', '目标附件校验失败')
    urls.set(l.id, '/api/files/' + f.id + '/download')
    await prisma.problemTransferAsset.update({ where: { id: r.id }, data: { receipt: { fileId: f.id } } })
  }
  await prisma.$transaction(async (tx) => {
    const state = await lockTransfer(tx, t.id)
    if (state.status !== 'RUNNING' || state.leaseGeneration !== t.leaseGeneration)
      reject('TRANSFER_LEASE_EXPIRED', '任务已被重新领取')
    await tx.problem.update({
      where: { id: target, targetPendingTransferId: t.id },
      data: {
        description: applyUrlMap(m.core.description, urls),
        solutionMarkdown: applyUrlMap(m.core.solutionMarkdown, urls),
        statementPdfUrl: applyUrlMap(m.core.statementPdfUrl, urls),
        solutionPdfUrl: applyUrlMap(m.core.solutionPdfUrl, urls),
      },
    })
    for (const s of m.statements) {
      const id = hashQualityEvidence({ transfer: t.id, statement: s.id })
      const data = {
        type: s.type,
        format: s.format,
        language: s.language,
        content: applyUrlMap(s.content, urls),
        fileUrl: applyUrlMap(s.fileUrl, urls),
        isVisible: s.isVisible,
      }
      await tx.problemStatement.upsert({ where: { id }, create: { id, problemId: target, ...data }, update: data })
    }
    for (const a of m.attachments) {
      const fileUrl = applyUrlMap(a.fileUrl, urls)!
      if (!(await tx.problemAttachment.findFirst({ where: { problemId: target, fileName: a.fileName, fileUrl } })))
        await tx.problemAttachment.create({ data: { ...a, problemId: target, fileUrl } })
    }
  })
}
async function targetFile(target: number, sha: string, input: boolean) {
  return prisma.testdataFile.findFirst({
    where: {
      problemId: target,
      pendingDeleteAt: null,
      sha256: sha,
      ...(input
        ? { filename: { endsWith: '.in' } }
        : { OR: [{ filename: { endsWith: '.out' } }, { filename: { endsWith: '.ans' } }] }),
    },
    orderBy: { id: 'asc' },
  })
}
async function uploadFrozenData(
  t: ProblemTransfer,
  target: number,
  files: Array<{ filename: string; asset: ProblemTransferAsset }>,
  source: 'official' | 'sample',
  check: () => Promise<void>,
) {
  await check()
  const guard: TestdataWriteGuard = async (tx) => {
    const current = await lockTransfer(tx, t.id)
    if (current.targetProblemId !== target || current.status !== 'RUNNING' || current.leaseGeneration !== t.leaseGeneration)
      reject('TRANSFER_LEASE_EXPIRED', '任务执行权已变化')
    await executionPermission(tx, current)
  }
  const buffers = await Promise.all(files.map(({ asset: r }) => frozenBytes(t.id, r.logicalKey, r.digest, Number(r.size))))
  if (judgeLocalDataMode()) {
    await ensureJudgeLocalUploadHome(target, String(t.actorUserId))
    const requestHash = hashQualityEvidence({
      task: t.id,
      files: files.map((f) => [f.filename, f.asset.logicalKey]),
      source,
    })
    type Reservation = { id: number; filename: string; requestedFilename: string }
    const operation = await prisma.$transaction(async (tx) => {
      const current = await lockTransfer(tx, t.id)
      if (current.status !== 'RUNNING' || current.leaseGeneration !== t.leaseGeneration)
        reject('TRANSFER_LEASE_EXPIRED', '任务已被重新领取')
      const key = { problemId: target, kind: 'IMPORT' as const, requestHash }
      const old = await tx.testdataOperation.findUnique({ where: { problemId_kind_requestHash: key } })
      if (old) return old
      const reservations = await reserveNumericTestdataBatch(
        String(target),
        files.map((f) => f.filename),
        tx,
      )
      return tx.testdataOperation.create({
        data: {
          ...key,
          sourceProblemId: t.sourceProblemId,
          source: 'problem-transfer',
          actorUserId: String(t.actorUserId),
          metadata: jsonValue({ transferId: t.id, reservations }),
        },
      })
    })
    const metadata = operation.metadata as unknown as { transferId: string; reservations: Reservation[] }
    if (metadata?.transferId !== t.id || metadata.reservations?.length !== files.length)
      reject('TRANSFER_RECEIPT_INVALID', '文件预留记录无效')
    for (const [idx, reservation] of metadata.reservations.entries()) {
      await check()
      const { asset, filename } = files[idx]
      if (filename !== reservation.requestedFilename) reject('TRANSFER_RECEIPT_INVALID', '文件预留顺序不一致')
      const exact = await prisma.testdataFile.findFirst({
        where: { id: reservation.id, problemId: target, filename: reservation.filename, pendingDeleteAt: null },
      })
      const role = path.extname(filename)
      if (!exact) {
        const same = await prisma.testdataFile.count({
          where: { problemId: target, sha256: asset.digest, filename: { endsWith: role }, pendingDeleteAt: null },
        })
        if (same) continue
        reject('TRANSFER_RESERVATION_LOST', '目标文件预留已变化，等待对账')
      }
      if (exact.sha256 === asset.digest && exact.size === Number(asset.size)) continue
      if (exact.sha256) reject('TRANSFER_TARGET_CHANGED', '目标预留文件已存在不同内容')
      const entry: FrozenEntry = {
        key: asset.logicalKey,
        digest: asset.digest,
        size: Number(asset.size),
        locator: { kind: 'data', id: 0, sourceId: target, filename: exact.filename, storageKey: '' },
      }
      try {
        await readSource(entry)
        // 已有相同字节：恢复丢失回执，沿原文件编号登记。
        await recordJudgeLocalTestdata(
          String(target),
          [{ filename: exact.filename, sha256: asset.digest, size: Number(asset.size) }],
          false,
          source,
          exact.id,
          { preserveReservedIdentity: true, guard },
        )
      } catch (error) {
        if (!(error instanceof JudgeLocalFileAbsent)) throw error
        const req = Readable.from(buffers[idx]) as unknown as Request
        req.headers = { 'content-length': String(buffers[idx].length) }
        await streamJudgeLocalTestdata(String(target), reservation.filename, req, false, String(t.actorUserId), source, {
          ...reservation,
          persistent: true,
          guard,
        })
      }
    }
    await prisma.testdataOperation.update({ where: { id: operation.id }, data: { state: 'SUCCEEDED' } })
    return
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'oi-transfer-'))
  try {
    const staged = await Promise.all(
      files.map(async (f, idx) => {
        const absolute = path.join(dir, f.filename)
        await fs.writeFile(absolute, buffers[idx])
        return { filename: f.filename, path: absolute, size: buffers[idx].length, sha256: f.asset.digest }
      }),
    )
    await uploadTestdata(String(target), staged, false, dir, source, undefined, guard)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

async function deliverLooseFile(
  t: ProblemTransfer,
  target: number,
  asset: ProblemTransferAsset,
  sourceName: string,
  check: () => Promise<void>,
) {
  const extension = path.extname(sourceName).toLowerCase()
  if (!/^\.[a-z0-9]{1,12}$/.test(extension)) reject('TRANSFER_FILENAME_INVALID', '独立文件扩展名无效')
  const where = { problemId: target, pendingDeleteAt: null, sha256: asset.digest, filename: { endsWith: extension } }
  let file = await prisma.testdataFile.findFirst({ where, orderBy: { id: 'asc' } })
  if (!file) {
    await uploadFrozenData(t, target, [{ filename: '1' + extension, asset }], 'official', check)
    file = await prisma.testdataFile.findFirst({ where, orderBy: { id: 'asc' } })
  }
  const object = await prisma.testdataObject.findUnique({
    where: { problemId_sha256: { problemId: target, sha256: asset.digest } },
  })
  if (!file || !object) reject('TRANSFER_TARGET_FILE_MISSING', '目标独立文件尚未登记')
  const entry: FrozenEntry = {
    key: asset.logicalKey,
    digest: asset.digest,
    size: Number(asset.size),
    locator: { kind: 'data', sourceId: target, filename: file.filename, storageKey: object.storageKey, id: object.id },
  }
  await readSource(entry)
  await prisma.problemTransferAsset.update({ where: { id: asset.id }, data: { receipt: jsonValue({ entry }) } })
}
async function deliverPair(
  t: ProblemTransfer,
  target: number,
  p: FrozenPair,
  rows: AssetMap,
  check: () => Promise<void>,
): Promise<PairReceipt> {
  const input = rows.get(p.input)!,
    output = rows.get(p.output)!
  let fi = await targetFile(target, input.digest, true),
    fo = await targetFile(target, output.digest, false)
  if (!fi || !fo) {
    await uploadFrozenData(
      t,
      target,
      [
        { filename: '1.in', asset: input },
        { filename: '1.out', asset: output },
      ],
      p.source === 'sample' ? 'sample' : 'official',
      check,
    )
    fi = await targetFile(target, input.digest, true)
    fo = await targetFile(target, output.digest, false)
  }
  if (!fi || !fo) reject('TRANSFER_TARGET_FILE_MISSING', '目标评测文件未登记')
  const mapped: number[] = []
  for (const [r, f] of [
    [input, fi],
    [output, fo],
  ] as const) {
    const obj = await prisma.testdataObject.findUnique({
      where: { problemId_sha256: { problemId: target, sha256: r.digest } },
    })
    if (!obj) reject('TRANSFER_TARGET_OBJECT_MISSING', '目标评测数据尚未核验')
    const entry: FrozenEntry = {
      key: r.logicalKey,
      digest: r.digest,
      size: Number(r.size),
      locator: { kind: 'data', sourceId: target, filename: f.filename, storageKey: obj.storageKey, id: obj.id },
    }
    await readSource(entry)
    await prisma.problemTransferAsset.update({ where: { id: r.id }, data: { receipt: jsonValue({ entry }) } })
    mapped.push(obj.id)
  }
  const identity = { problemId: target, inputFileId: fi.id, outputFileId: fo.id }
  const tc = await prisma.problemTestcase.upsert({
    where: { problemId_inputFileId_outputFileId: identity },
    update: {},
    create: { ...identity, source: p.source, inputSha256: input.digest, outputSha256: output.digest },
  })
  return {
    inputName: fi.filename,
    outputName: fo.filename,
    inputObjectId: mapped[0],
    outputObjectId: mapped[1],
    testcaseId: tc?.id ?? null,
  }
}
const pairKey = (i: string, o: string) => i + '/' + o
async function readAssetMap(id: string): Promise<AssetMap> {
  const rows = await prisma.problemTransferAsset.findMany({ where: { transferId: id }, orderBy: { id: 'asc' } })
  return new Map(rows.map((r) => [r.logicalKey, r]))
}
export async function deliverTransfer(t: ProblemTransfer, m: TransferManifest, check: () => Promise<void>) {
  const target = await prepareTarget(t, m),
    rows = await readAssetMap(t.id)
  await transferAttachments(t, target, m, rows, check)
  await transferCheckers(t, target, rows, check)
  const pairMap = new Map<string, PairReceipt>()
  for (const p of m.pairs) {
    const k = pairKey(p.input, p.output)
    if (!pairMap.has(k)) pairMap.set(k, await deliverPair(t, target, p, rows, check))
  }
  for (const p of m.pairs.filter((p) => p.inventory)) {
    const receipt = pairMap.get(pairKey(p.input, p.output)),
      inventory = p.inventory!
    if (!receipt?.testcaseId) reject('TRANSFER_TESTCASE_MISSING', '目标测试点缺少配对登记')
    await prisma.problemTestcase.update({
      where: { id: receipt.testcaseId, problemId: target },
      data: {
        source: p.source,
        enabled: inventory.enabled,
        orderIndex: inventory.orderIndex,
        isProtected: inventory.protected,
        protectionReason: inventory.reason,
        protectedUntil: inventory.until ? new Date(inventory.until) : null,
      },
    })
  }
  for (const f of m.looseFiles ?? []) await deliverLooseFile(t, target, rows.get(f.key)!, f.filename, check)
  if (m.authoring) {
    await check()
    const pending = await prisma.$transaction(
      async (tx) => {
        const state = await lockTransfer(tx, t.id)
        if (state.status !== 'RUNNING' || state.leaseGeneration !== t.leaseGeneration)
          reject('TRANSFER_LEASE_EXPIRED', '任务已被重新领取')
        return materializeAuthoring(tx, t, target, m.authoring!)
      },
      { timeout: 30000 },
    )
    if (pending.length) reject('TRANSFER_PROGRAM_REVIEW_REQUIRED', '请在候选题验证并启用：' + pending.join('、'))
  }
  for (const s of m.slots) {
    await check()
    const sourceId = 'transfer:' + t.id + ':' + s.slot
    const old = await prisma.problemTestSetWriter.findFirst({
      where: { problemId: target, sourceId },
      orderBy: { requestedAt: 'desc' },
    })
    if (old?.status === 'SUCCEEDED') continue
    if (old && ['FAILED', 'CANCELLED'].includes(old.status))
      reject('TRANSFER_WRITER_FAILED', '目标数据更新失败，请检查评测配置')
    if (old) return false
    const remap = (c: SlotCaseSpec) => ({
      ...c,
      ...pairMap.get(pairKey('data:' + c.inputObjectId, 'data:' + c.outputObjectId))!,
    })
    const spec: TestSetSlotSpec =
      s.spec.mode === 'acm'
        ? { mode: 'acm', cases: (s.spec.cases || []).map(remap) }
        : {
            mode: 'oi',
            subtasks: (s.spec.subtasks || []).map((sub) => ({
              ...sub,
              groups: sub.groups.map((g) => ({ ...g, cases: g.cases.map(remap) })),
            })),
          }
    const previous = await prisma.problemTestSetSlot.findUnique({
      where: { problemId_slot: { problemId: target, slot: s.slot } },
    })
    const writer = await replaceTestSetSlot({
      problemId: target,
      slot: s.slot,
      source: 'migration',
      sourceId,
      requestedBy: String(t.actorUserId),
      spec,
      baseConfigText: s.config,
      expectedFencingToken: previous?.fencingToken || 0,
    })
    if (writer.status !== 'SUCCEEDED') return false
  }
  return true
}
export async function verifyTransferTarget(t: ProblemTransfer, m: TransferManifest, refreshInventory = false) {
  if (!t.targetProblemId) reject('TRANSFER_TARGET_MISSING', '尚未分配目标题')
  const rows = await readAssetMap(t.id)
  const original = new Map<number, string>(),
    local = new Map<number, string>()
  for (const r of rows.values()) {
    const l = r.locator as unknown as FrozenEntry['locator']
    if (l.kind === 'attachment') {
      const fileId = Number((r.receipt as { fileId?: number } | null)?.fileId)
      const record =
        fileId &&
        (await prisma.file.findFirst({
          where: {
            id: fileId,
            ownerType: 'problem',
            ownerId: String(t.targetProblemId),
            status: 'active',
            sha256Hash: r.digest,
          },
        }))
      if (!record || hashBytes((await fileService.download(fileId)).buffer) !== r.digest)
        reject('TRANSFER_TARGET_CORRUPT', '目标附件尚未核验')
    } else if (l.kind === 'checker') {
      const entry = (r.receipt as unknown as { entry?: FrozenEntry } | null)?.entry
      if (
        !entry ||
        entry.locator.kind !== 'checker' ||
        entry.locator.sourceId !== t.targetProblemId ||
        entry.locator.filename !== l.filename ||
        entry.digest !== r.digest
      )
        reject('TRANSFER_TARGET_CORRUPT', '目标检查器尚未核验')
      await readSource(entry)
    } else {
      const entry = (r.receipt as unknown as { entry?: FrozenEntry } | null)?.entry
      if (
        !entry ||
        entry.locator.kind !== 'data' ||
        entry.locator.sourceId !== t.targetProblemId ||
        entry.digest !== r.digest
      )
        reject('TRANSFER_TARGET_CORRUPT', '目标数据尚未核验')
      await readSource(entry)
      original.set(l.id, r.digest)
      local.set(entry.locator.id, r.digest)
    }
  }
  for (const p of m.pairs.filter((p) => p.inventory)) {
    const expected = p.inventory!,
      input = rows.get(p.input)!,
      output = rows.get(p.output)!
    const testcase = await prisma.problemTestcase.findFirst({
      where: {
        problemId: t.targetProblemId,
        source: p.source,
        enabled: expected.enabled,
        orderIndex: expected.orderIndex,
        isProtected: expected.protected,
        protectionReason: expected.reason,
        protectedUntil: expected.until ? new Date(expected.until) : null,
        InputFile: { problemId: t.targetProblemId, sha256: input.digest },
        OutputFile: { problemId: t.targetProblemId, sha256: output.digest },
      },
    })
    if (!testcase) reject('TRANSFER_TESTCASE_CHANGED', '目标测试点的内容或样例属性已变化')
  }
  if (m.authoring) {
    const pending = await prisma.$transaction((tx) => materializeAuthoring(tx, t, t.targetProblemId!, m.authoring!, true), {
      timeout: 30000,
    })
    if (pending.length) reject('TRANSFER_PROGRAM_REVIEW_REQUIRED', '目标程序或验证状态已变化，请重新检查')
  }
  for (const slot of m.slots) {
    const spec = await loadTestSetSlotSpec(t.targetProblemId, slot.slot)
    if (!spec || hashQualityEvidence(meaning(spec, local)) !== hashQualityEvidence(meaning(slot.spec, original)))
      reject('TRANSFER_GRAPH_CHANGED', '目标评分图与所选版本不一致')
    const current = await prisma.problemTestSetSlot.findUnique({
      where: { problemId_slot: { problemId: t.targetProblemId, slot: slot.slot } },
    })
    if (!current) reject('TRANSFER_TARGET_NOT_READY', '目标题尚未创建评测版本')
    const readiness = await getSlotJudgeReadiness(t.targetProblemId, slot.slot, current.fencingToken)
    const failed = readiness.checks.filter((c) => !c.passed).map((c) => c.code)
    const inventoryOnly =
      failed.length > 0 && failed.every((code) => ['TESTDATA_HOME_READY', 'TESTDATA_INVENTORY_COVERAGE'].includes(code))
    if (readiness.pending || (judgeLocalDataMode() && inventoryOnly)) {
      if (refreshInventory && judgeLocalDataMode()) {
        const home = await prisma.problemJudgeHome.findUnique({
          where: { problemId: t.targetProblemId },
          select: { judgeId: true },
        })
        if (home) await requestHomeInventory(home.judgeId, t.targetProblemId)
      }
      reject('TRANSFER_TARGET_CHECKING', '固定评测节点正在核对目标数据')
    }
    if (!readiness.ready) reject('TRANSFER_TARGET_NOT_READY', '目标评测数据尚未就绪：' + failed.join('、'))
    if (
      hashQualityEvidence(yaml.load(current.judgeConfig)) !==
      hashQualityEvidence(yaml.load(projectRevisionConfig(slot.config, spec)))
    ) {
      reject('TRANSFER_GRAPH_CHANGED', '目标槽的评测程序、运行限制或附加文件与冻结配置不一致')
    }
  }
}
