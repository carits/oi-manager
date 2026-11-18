import crypto from 'node:crypto'
import { recordRuntimeEvent } from '../../lib/runtimeTelemetry'
import { captureAuthoringAssets } from './problem-transfer-authoring'
import type { Prisma, Problem } from '@prisma/client'
import { prisma } from '../../prisma'
import { fileService } from '../../lib/storage'
import { hashQualityEvidence } from './problem.quality-hash'
import { loadTestSetSlotSpec, testSetSlotAbsolutePath, type TestSetSlotSpec } from './problem.testset-slot.service'
import { portableFrozenConfig } from './platform-admission-copy.service'
import { normalizeCheckerFileName, resolveCheckerDownload } from './infrastructure/problem-checker-storage'
import fs from 'node:fs/promises'
import { getTestdataBlobStore, problemBlobKey } from '../storage/blob-store'
import { judgeLocalDataMode } from '../judge/application/judge-data-replica.service'
import { streamJudgeLocalTestdataDownload } from '../judge/application/judge-local-data-relay.service'

export class TransferError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
export function reject(code: string, message: string, statusCode = 409): never {
  recordRuntimeEvent('warn', code)
  throw new TransferError(statusCode, code, message)
}
export const hashBytes = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex')
export const jsonValue = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value))
export const scopeOf = (p: Problem) => (p.libraryScope === 'school' ? 'organization' : p.libraryScope)
const managedUrl = /\/api\/files\/(\d+)\/(?:download|public)\b/g
const MAX_FILE = 64 * 1024 * 1024
const MAX_TOTAL = 256 * 1024 * 1024
type Managed = {
  kind: 'attachment'
  sourceId: number
  id: number
  name: string
  mime: string
  category: 'attachment' | 'image' | 'pdf'
}
type Data = { kind: 'data'; id: number; filename: string; storageKey: string; sourceId: number }
type Checker = { kind: 'checker'; sourceId: number; filename: string; language: string | null }
export type FrozenEntry = { key: string; size: number; digest: string; locator: Managed | Data | Checker }
export type FrozenSlot = { slot: 'STABLE' | 'EVOLVING'; spec: TestSetSlotSpec; config: string; sourceFence: number }
export type FrozenPair = {
  input: string
  output: string
  source: string
  inputName: string
  outputName: string
  inventory?: { orderIndex: number; enabled: boolean; protected: boolean; reason: string | null; until: string | null }
}
export type LooseFile = { key: string; filename: string }
export const casesOf = (s: TestSetSlotSpec) =>
  s.mode === 'acm' ? s.cases || [] : (s.subtasks || []).flatMap((t) => t.groups.flatMap((g) => g.cases))
export const meaning = (spec: TestSetSlotSpec, hashes: Map<number, string>) => {
  const remap = (c: ReturnType<typeof casesOf>[number]) => ({
    input: hashes.get(c.inputObjectId),
    output: hashes.get(c.outputObjectId),
    source: c.source,
    score: c.score ?? null,
    time: c.time ?? null,
    memory: c.memory ?? null,
  })
  return spec.mode === 'acm'
    ? { mode: spec.mode, cases: (spec.cases || []).map(remap) }
    : {
        mode: spec.mode,
        subtasks: (spec.subtasks || []).map((t) => ({
          ...t,
          groups: t.groups.map((g) => ({ ...g, cases: g.cases.map(remap) })),
        })),
      }
}

export async function checkerBytes(problemId: number, filename: string, size: number) {
  if (normalizeCheckerFileName(filename) !== filename || size > 2 * 1024 * 1024)
    reject('TRANSFER_CHECKER_INVALID', '检查器文件名或长度无效')
  const record = await prisma.problemChecker.findUnique({ where: { problemId_fileName: { problemId, fileName: filename } } })
  const file = resolveCheckerDownload(String(problemId), filename)
  const stat = file && (await fs.lstat(file.path))
  if (!record || record.fileSize !== size || !file || !stat?.isFile() || stat.size !== size)
    reject('TRANSFER_CHECKER_MISSING', '缺少已登记的独立检查器源码')
  return fs.readFile(file.path)
}

export async function readSource(entry: FrozenEntry): Promise<Buffer> {
  const l = entry.locator
  if (entry.size > MAX_FILE) reject('TRANSFER_FILE_LIMIT', '单文件超过当前传输上限')
  let bytes: Buffer
  if (l.kind === 'attachment') {
    const owned = {
      id: l.id,
      ownerType: 'problem',
      ownerId: String(l.sourceId),
      status: 'active',
      category: l.category,
      fileSize: entry.size,
    }
    if (!(await prisma.file.count({ where: owned }))) reject('TRANSFER_FILE_OWNERSHIP_CHANGED', '来源附件的归属已变化')
    bytes = (await fileService.download(l.id)).buffer
    if (!(await prisma.file.count({ where: owned }))) reject('TRANSFER_FILE_OWNERSHIP_CHANGED', '来源附件的归属已变化')
  } else if (l.kind === 'checker') bytes = await checkerBytes(l.sourceId, l.filename, entry.size)
  else if (judgeLocalDataMode()) {
    const { stream } = await streamJudgeLocalTestdataDownload(String(l.sourceId), l.filename, AbortSignal.timeout(60_000))
    const chunks: Buffer[] = []
    let count = 0
    try {
      for await (const chunk of stream) {
        const b = Buffer.from(chunk)
        count += b.length
        if (count > entry.size) reject('TRANSFER_FILE_CHANGED', '来源文件大小已变化')
        chunks.push(b)
      }
    } finally {
      stream.destroy()
    }
    bytes = Buffer.concat(chunks)
  } else
    bytes = await getTestdataBlobStore().get(problemBlobKey(String(l.sourceId), l.storageKey), {
      maxBytes: entry.size,
      signal: AbortSignal.timeout(60000),
    })
  if (bytes.length !== entry.size || hashBytes(bytes) !== entry.digest)
    reject('TRANSFER_DIGEST_MISMATCH', '来源文件校验失败，请核对数据后再试')
  return bytes
}

export async function captureTransferManifest(p: Problem, profile: string) {
  const blockers: string[] = []
  const full = profile === 'AUTHORING_FULL',
    contentOnly = profile === 'CONTENT_ONLY'
  const entries: FrozenEntry[] = []
  const statements = await prisma.problemStatement.findMany({
    where: { problemId: p.id, ...(contentOnly ? { type: 'statement', isVisible: true } : {}) },
    orderBy: { id: 'asc' },
    select: { id: true, type: true, format: true, language: true, content: true, fileUrl: true, isVisible: true },
  })
  const attachments = await prisma.problemAttachment.findMany({
    where: { problemId: p.id },
    orderBy: { id: 'asc' },
    select: { fileName: true, fileUrl: true, description: true, fileSize: true },
  })
  const texts = [
    p.description,
    p.statementPdfUrl,
    ...statements.flatMap((s) => [s.content, s.fileUrl]),
    ...attachments.map((a) => a.fileUrl),
  ]
  if (!contentOnly) texts.push(p.solutionMarkdown, p.solutionPdfUrl)
  const ids = new Set<number>()
  for (const t of texts) {
    if (!t) continue
    if (t.includes('/uploads/') || (t.includes('/api/') && t.replace(managedUrl, '').includes('/api/')))
      blockers.push('内容包含尚未验证归属的内部资源链接')
    for (const m of t.matchAll(managedUrl)) ids.add(Number(m[1]))
  }
  for (const url of [
    p.statementPdfUrl,
    ...statements.map((s) => s.fileUrl),
    ...attachments.map((a) => a.fileUrl),
    ...(contentOnly ? [] : [p.solutionPdfUrl]),
  ]) {
    if (url && !/^\/api\/files\/\d+\/(download|public)$/.test(url)) blockers.push('所选内容含未托管的附件，请先归档到本题')
  }
  const files = await prisma.file.findMany({
    where: { id: { in: [...ids] }, ownerType: 'problem', ownerId: String(p.id), status: 'active' },
    orderBy: { id: 'asc' },
  })
  if (files.length !== ids.size) blockers.push('有附件缺失或不属于来源题')
  for (const f of files) {
    if (!['attachment', 'image', 'pdf'].includes(f.category) || f.fileSize > MAX_FILE) {
      blockers.push('附件类型或大小不受支持')
      continue
    }
    let sha = f.sha256Hash
    if (!sha && f.md5Hash) {
      const b = (await fileService.download(f.id)).buffer
      if (b.length === f.fileSize && crypto.createHash('md5').update(b).digest('hex') === f.md5Hash) sha = hashBytes(b)
    }
    if (!sha) {
      blockers.push('附件缺少可验证摘要')
      continue
    }
    entries.push({
      key: 'file:' + f.id,
      digest: sha,
      size: f.fileSize,
      locator: {
        kind: 'attachment',
        sourceId: p.id,
        id: f.id,
        name: f.originalName,
        mime: f.mimeType,
        category: f.category as Managed['category'],
      },
    })
  }
  const slots: FrozenSlot[] = [],
    pairs: FrozenPair[] = []
  const looseFiles: LooseFile[] = []
  const authoring = contentOnly ? null : await captureAuthoringAssets(p, full, blockers)
  if (full) {
    const checkers = await prisma.problemChecker.findMany({ where: { problemId: p.id }, orderBy: { fileName: 'asc' } })
    for (const c of checkers) {
      try {
        const content = await checkerBytes(p.id, c.fileName, c.fileSize)
        entries.push({
          key: 'checker:' + c.id,
          digest: hashBytes(content),
          size: c.fileSize,
          locator: { kind: 'checker', sourceId: p.id, filename: c.fileName, language: c.language },
        })
      } catch {
        blockers.push('独立检查器源码缺失、长度不符或无法验证归属')
      }
    }
  }
  if (!contentOnly) {
    const rows = await prisma.problemTestSetSlot.findMany({
      where: { problemId: p.id, ...(full ? {} : { slot: 'STABLE' }) },
      orderBy: { slot: 'asc' },
    })
    if (!full && !rows.length) blockers.push('来源题尚未建立正式评测数据')
    const logicalNames = new Map<number, string>()
    for (const row of rows) {
      const slot = row.slot as 'STABLE' | 'EVOLVING'
      const spec = await loadTestSetSlotSpec(p.id, slot)
      if (!spec || row.writerGateClosed) {
        blockers.push('评测数据正在更新')
        continue
      }
      let config: string
      try {
        config = await portableFrozenConfig(p.id, row.judgeConfig, testSetSlotAbsolutePath(p.id, row))
      } catch {
        blockers.push('评测程序或附加文件缺失，无法冻结该槽的运行依赖')
        continue
      }
      slots.push({ slot, spec, config, sourceFence: row.fencingToken })
      for (const c of casesOf(spec)) {
        logicalNames.set(c.inputObjectId, c.inputName)
        logicalNames.set(c.outputObjectId, c.outputName)
        pairs.push({
          input: 'data:' + c.inputObjectId,
          output: 'data:' + c.outputObjectId,
          source: c.source,
          inputName: c.inputName,
          outputName: c.outputName,
        })
      }
    }
    const objects = await prisma.testdataObject.findMany({
      where: { problemId: p.id, ...(full ? {} : { id: { in: [...logicalNames.keys()] } }) },
      orderBy: { id: 'asc' },
    })
    const objectIds = new Set(objects.map((o) => o.id))
    if ([...logicalNames.keys()].some((id) => !objectIds.has(id))) blockers.push('评测图存在缺失对象')
    if (full) {
      const [inventory, testcases] = await Promise.all([
        prisma.testdataFile.findMany({ where: { problemId: p.id }, orderBy: { id: 'asc' } }),
        prisma.problemTestcase.findMany({
          where: { problemId: p.id },
          orderBy: [{ orderIndex: 'asc' }, { id: 'asc' }],
          include: { InputFile: true, OutputFile: true },
        }),
      ])
      const byHash = new Map(objects.map((obj) => [obj.sha256, obj]))
      const usedFiles = new Set<number>()
      const pairKinds = new Map<string, string>()
      for (const tc of testcases) {
        const input = byHash.get(tc.InputFile.sha256 ?? ''),
          output = byHash.get(tc.OutputFile.sha256 ?? '')
        if (
          !input ||
          !output ||
          tc.InputFile.problemId !== p.id ||
          tc.OutputFile.problemId !== p.id ||
          input.size !== tc.InputFile.size ||
          output.size !== tc.OutputFile.size ||
          (tc.inputSha256 && tc.inputSha256 !== input.sha256) ||
          (tc.outputSha256 && tc.outputSha256 !== output.sha256)
        ) {
          blockers.push('测试点缺少可按 SHA-256 核验的文件与对象绑定')
          continue
        }
        const key = input.id + '/' + output.id
        if (pairKinds.has(key)) {
          blockers.push('多个旧测试点的输入输出完全相同，请先核对重复登记')
          continue
        }
        pairKinds.set(key, tc.source)
        logicalNames.set(input.id, tc.InputFile.filename)
        logicalNames.set(output.id, tc.OutputFile.filename)
        usedFiles.add(tc.inputFileId)
        usedFiles.add(tc.outputFileId)
        pairs.push({
          input: 'data:' + input.id,
          output: 'data:' + output.id,
          source: tc.source,
          inputName: tc.InputFile.filename,
          outputName: tc.OutputFile.filename,
          inventory: {
            orderIndex: tc.orderIndex,
            enabled: tc.enabled,
            protected: tc.isProtected,
            reason: tc.protectionReason,
            until: tc.protectedUntil?.toISOString() ?? null,
          },
        })
      }
      for (const f of inventory) {
        if (f.pendingDeleteAt) {
          blockers.push('数据文件正在删除，请稍后重试')
          continue
        }
        if (usedFiles.has(f.id)) continue
        const obj = byHash.get(f.sha256 ?? '')
        if (!obj || obj.size !== f.size) {
          blockers.push('独立文件缺少匹配的内容对象或长度不符')
          continue
        }
        if (!/^[^/\\\x00]+\.[A-Za-z0-9]{1,12}$/.test(f.filename)) {
          blockers.push('独立文件名缺少可移植扩展名')
          continue
        }
        const key = 'loose:' + f.id
        looseFiles.push({ key, filename: f.filename })
        entries.push({
          key,
          digest: obj.sha256,
          size: obj.size,
          locator: { kind: 'data', id: obj.id, filename: f.filename, storageKey: obj.storageKey, sourceId: p.id },
        })
      }
      const named = new Set(inventory.map((f) => f.sha256))
      if (objects.some((obj) => !logicalNames.has(obj.id) && !named.has(obj.sha256)))
        blockers.push('存在无文件名的历史对象，需核实归属及用途后转移')
    }
    for (const obj of objects) {
      const filename = logicalNames.get(obj.id)
      if (filename)
        entries.push({
          key: 'data:' + obj.id,
          digest: obj.sha256,
          size: obj.size,
          locator: { kind: 'data', id: obj.id, filename, storageKey: obj.storageKey, sourceId: p.id },
        })
    }
  }
  const core = {
    title: p.title,
    platform: p.platform,
    problemId: p.problemId,
    description: p.description,
    statementType: p.statementType,
    statementPdfUrl: p.statementPdfUrl,
    solutionType: contentOnly ? 'none' : p.solutionType,
    solutionMarkdown: contentOnly ? null : p.solutionMarkdown,
    solutionPdfUrl: contentOnly ? null : p.solutionPdfUrl,
    solutionVisible: !contentOnly && p.solutionVisible,
    difficulty: p.difficulty,
    timeLimit: p.timeLimit,
    memoryLimit: p.memoryLimit,
    problemType: p.problemType,
    allowedLanguages: p.allowedLanguages,
    ojBindings: p.ojBindings,
  }
  const manifest = { version: 1, core, statements, attachments, slots, pairs, looseFiles, authoring, sourceStatus: p.status }
  if (
    Buffer.byteLength(JSON.stringify(manifest)) > 4 * 1024 * 1024 ||
    entries.length > 10000 ||
    entries.some((e) => e.size > MAX_FILE) ||
    entries.reduce((n, e) => n + e.size, 0) > MAX_TOTAL
  )
    blockers.push('所选资产超过本次传输上限')
  const manifestHash = hashQualityEvidence({
    manifest,
    entries,
    assetRevision: p.assetRevision,
    permissionRevision: p.permissionRevision,
  })
  return { manifest, entries, manifestHash, blockers: [...new Set(blockers)] }
}
export type TransferManifest = Awaited<ReturnType<typeof captureTransferManifest>>['manifest']

/** staging 中保留冻结副本，目标库按独立逻辑资产计费。 */
export function transferSpaceEstimate(frozen: { manifest: TransferManifest; entries: Array<{ size: number }> }) {
  const metadataBytes = Buffer.byteLength(JSON.stringify(frozen.manifest))
  const assetBytes = frozen.entries.reduce((total, entry) => total + entry.size, 0)
  return { targetBytes: metadataBytes + assetBytes, stagingBytes: metadataBytes + assetBytes }
}
