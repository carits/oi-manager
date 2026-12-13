import crypto from 'crypto'
import { spawn } from 'node:child_process'
import { createJudgeDatasetManifest, type JudgeDatasetManifest } from '@carits/oi-manager-judge-protocol'
import { replicatedJudgeData, judgeLocalDataMode, persistDatasetManifest, planDatasetReplicas, datasetHasReadyReplica, markWriterReplicasStale, activateDatasetReplicas } from '../judge/application/judge-data-replica.service'
import { hashQualityEvidence } from './problem.quality-hash'
import fs from 'fs'
import path from 'path'
import yaml from 'js-yaml'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../prisma'
import { getTestdataBlobStore, problemBlobKey } from '../storage/blob-store'
import { validateOiFormalLimits } from './problem.oi-candidate-policy'
import { ingestTestdataObject as ingestCanonicalTestdataObject, ensureJudgeLocalTestdataObject } from '../testdata/application/testdata-domain.service'
import { invalidateProblemDataStatusProjection } from './problem-data-status-projection.service'
import { preparePlatformWriterVerification, assertPlatformWriterVerification } from './problem-platform-data-policy.service'
import { snapshotSubmissionAssets } from '../judge/application/judge-portable-config'
import { settleProblemPendingContributions } from '../contribution/application/data-contribution-v2.service'

const TESTDATA_ROOT = process.env.TESTDATA_DIR || path.join(process.cwd(), 'testdata')

export type SlotCaseSpec = {
  testcaseId?: number | null
  inputName: string
  outputName: string
  inputObjectId: number
  outputObjectId: number
  source: string
  score?: number | null
  time?: string | null
  memory?: string | null
}

export type SlotGroupSpec = {
  key: string
  name: string
  kind: 'official' | 'hack_gate'
  score: number
  type: 'min' | 'max' | 'sum'
  cases: SlotCaseSpec[]
}

export type SlotSubtaskSpec = {
  id: number
  score: number
  if: number[]
  groups: SlotGroupSpec[]
}

export type TestSetSlotSpec = {
  mode: 'acm' | 'oi'
  cases?: SlotCaseSpec[]
  subtasks?: SlotSubtaskSpec[]
}

/**
 * Samples are part of the executable dataset, but they do not belong to an
 * OI score allocation.  Keep them in the first official group so the Judge
 * receives them in the same config as the formal cases; the explicit
 * `source: sample` marker is the contract used by the Judge and result
 * projection to execute them for feedback without adding score or formal
 * capacity.  The helper is deliberately pure so every import/repair path can
 * use the same rule without touching the database directly.
 */
export function appendSamplesToOiSpec(spec: TestSetSlotSpec, samples: SlotCaseSpec[]): TestSetSlotSpec {
  if (spec.mode !== 'oi' || !samples.length || !spec.subtasks?.length) return spec
  const existing = new Set(
    spec.subtasks.flatMap(subtask => subtask.groups.flatMap(group => group.cases.map(item =>
      item.testcaseId == null
        ? `${item.inputObjectId}:${item.outputObjectId}`
        : `testcase:${item.testcaseId}`,
    ))),
  )
  const additions = samples.filter(item => {
    const key = item.testcaseId == null
      ? `${item.inputObjectId}:${item.outputObjectId}`
      : `testcase:${item.testcaseId}`
    return item.source === 'sample' && !existing.has(key)
  })
  if (!additions.length) return spec
  const subtaskIndex = spec.subtasks.findIndex(subtask => subtask.groups.some(group => group.kind === 'official'))
  if (subtaskIndex < 0) throw new Error('OI 评分配置缺少 Official Group，无法安排样例')
  const groupIndex = spec.subtasks[subtaskIndex].groups.findIndex(group => group.kind === 'official')
  return {
    ...spec,
    subtasks: spec.subtasks.map((subtask, index) => index !== subtaskIndex
      ? subtask
      : {
          ...subtask,
          groups: subtask.groups.map((group, index) => index !== groupIndex
            ? group
            : { ...group, cases: [...group.cases, ...additions.map(item => ({ ...item, source: 'sample' }))] }),
        }),
  }
}

export class TestSetSlotConflict extends Error {
  code = 'TEST_SET_SLOT_STALE'
  constructor() {
    super('题目测试数据已更新，请刷新后重试')
  }
}

export class TestSetSlotValidationError extends Error {
  statusCode = 422
  code: string
  issues: ReturnType<typeof validateOiFormalLimits>
  constructor(issues: ReturnType<typeof validateOiFormalLimits>) {
    super(issues[0]?.message || '测试数据不符合约束')
    this.code = issues[0]?.code || 'INVALID_TEST_SET_SLOT'
    this.issues = issues
  }
}

export class TestSetCaseLimitError extends Error {
  statusCode = 422
  code = 'ACM_CASE_LIMIT_REACHED'
  constructor() { super('ACM 当前测试数据最多允许 100 个唯一测试点；满额后必须通过 Selector 替换') }
}

function problemRoot(problemId: number) {
  const root = path.resolve(TESTDATA_ROOT)
  const target = path.resolve(root, String(problemId))
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error('Invalid problem testdata path')
  return target
}

function safeLogicalName(value: string) {
  const name = path.basename(String(value || ''))
  if (!name || name !== value || name === '.' || name === '..') throw new Error(`非法测试数据文件名：${value}`)
  return name
}

function sha256(content: Buffer | string) {
  return crypto.createHash('sha256').update(content).digest('hex')
}

function stableHash(value: unknown) {
  return sha256(JSON.stringify(value))
}

export async function acquireProblemMutationLock(tx: Prisma.TransactionClient, problemId: number) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${problemId} AS text), 0)) IS NULL AS locked`
}

export async function ingestTestdataObject(problemId: number, content: Buffer) {
  return ingestCanonicalTestdataObject(problemId, content)
}

async function resolveCurrentFile(problemId: number, fileId: number) {
  const file = await prisma.testdataFile.findFirst({ where: { id: fileId, problemId } })
  if (!file) throw new Error('测试数据文件不存在或不属于当前题目')
  if (file.pendingDeleteAt) throw new Error('测试数据文件正在删除，暂不能用于评测')
  if (judgeLocalDataMode()) {
    if (!file.sha256 || !Number.isSafeInteger(file.size) || file.size < 0) throw new Error('TESTDATA_METADATA_MISSING')
    const object = await ensureJudgeLocalTestdataObject(problemId, file.sha256, file.size)
    return { file, object }
  }
  const target = path.join(problemRoot(problemId), safeLogicalName(file.filename))
  const content = await fs.promises.readFile(target)
  const object = await ingestTestdataObject(problemId, content)
  return { file, object }
}

async function resolveNamedPair(problemId: number, inputName: string, outputName: string) {
  const names = [safeLogicalName(inputName), safeLogicalName(outputName)]
  const files = await prisma.testdataFile.findMany({ where: { problemId, filename: { in: names } } })
  const byName = new Map(files.map(file => [file.filename, file]))
  const input = byName.get(names[0]), output = byName.get(names[1])
  if (!input || !output) throw new Error(`测试数据文件缺失：${!input ? names[0] : names[1]}`)
  if (input.pendingDeleteAt || output.pendingDeleteAt) throw new Error('测试数据文件正在删除，暂不能用于评测')
  const [inputResolved, outputResolved] = await Promise.all([
    resolveCurrentFile(problemId, input.id),
    resolveCurrentFile(problemId, output.id),
  ])
  const contributorUserId = input.contributorUserId ?? output.contributorUserId ?? null
  const testcase = await prisma.problemTestcase.upsert({
    where: { problemId_inputFileId_outputFileId: { problemId, inputFileId: input.id, outputFileId: output.id } },
    update: { enabled: true, inputSha256: inputResolved.object.sha256, outputSha256: outputResolved.object.sha256, ...(contributorUserId ? { contributorUserId } : {}) },
    create: {
      problemId, inputFileId: input.id, outputFileId: output.id,
      source: /^hack_[0-9a-f-]+\.in$/i.test(input.filename) ? 'hack' : 'official',
      ...(contributorUserId ? { contributorUserId } : {}),
      inputSha256: inputResolved.object.sha256, outputSha256: outputResolved.object.sha256,
    },
  })
  return {
    testcaseId: testcase.id,
    inputName: input.filename,
    outputName: output.filename,
    inputObjectId: inputResolved.object.id,
    outputObjectId: outputResolved.object.id,
    source: testcase.source,
  } satisfies SlotCaseSpec
}

export async function resolveGraphDraft(problemId: number, input: any): Promise<TestSetSlotSpec> {
  const subtasks = Array.isArray(input?.subtasks) ? input.subtasks : []
  const testcaseIds = [...new Set<number>(subtasks.flatMap((subtask: any) => (subtask.groups || [])
    .flatMap((group: any) => (group.cases || []).map((item: any) => Number(item.testcaseId || 0)))).filter(Boolean))]
  const testcases = await prisma.problemTestcase.findMany({
    where: { problemId, id: { in: testcaseIds } },
    include: { InputFile: true, OutputFile: true },
  })
  if (testcases.length !== testcaseIds.length) throw new Error('存在不属于当前题目的 Testcase')
  const resolved = new Map<number, SlotCaseSpec>()
  await Promise.all(testcases.map(async testcase => {
    const [inputFile, outputFile] = await Promise.all([
      resolveCurrentFile(problemId, testcase.inputFileId),
      resolveCurrentFile(problemId, testcase.outputFileId),
    ])
    resolved.set(testcase.id, {
      testcaseId: testcase.id,
      inputName: testcase.InputFile.filename,
      outputName: testcase.OutputFile.filename,
      inputObjectId: inputFile.object.id,
      outputObjectId: outputFile.object.id,
      source: testcase.source,
    })
  }))
  return {
    mode: 'oi',
    subtasks: subtasks.map((subtask: any) => ({
      id: Number(subtask.id), score: Number(subtask.score), if: (subtask.if || []).map(Number),
      groups: (subtask.groups || []).map((group: any) => ({
        key: String(group.key), name: String(group.name || group.key), kind: group.kind,
        score: Number(group.score || 0), type: group.type,
        cases: (group.cases || []).map((item: any) => ({
          ...resolved.get(Number(item.testcaseId))!,
          score: item.score ?? null, time: item.time || null, memory: item.memory || null,
        })),
      })),
    })),
  }
}

function parseConfig(text: string | null | undefined): Record<string, any> {
  if (!text?.trim()) return {}
  const value = yaml.load(text)
  return value && typeof value === 'object' ? value as Record<string, any> : {}
}

function normalizeLegacySubtaskIds(rawSubtasks: any[]) {
  const used = new Set<number>()
  const byLegacyKey = new Map<string, number>()
  const ids: number[] = []
  let nextId = 1

  for (const [index, raw] of rawSubtasks.entries()) {
    const legacyValue = raw?.id ?? index + 1
    const legacyKey = String(legacyValue)
    if (byLegacyKey.has(legacyKey)) throw new Error(`OI Subtask ID 重复：${legacyKey}`)

    const numeric = Number(legacyValue)
    let id = Number.isSafeInteger(numeric) && numeric > 0 ? numeric : null
    if (id != null && used.has(id)) throw new Error(`OI Subtask ID 重复：${legacyKey}`)
    if (id == null) {
      while (used.has(nextId)) nextId++
      id = nextId
    }
    used.add(id)
    byLegacyKey.set(legacyKey, id)
    ids.push(id)
  }

  return {
    ids,
    dependencyIds(rawDependencies: unknown) {
      return (Array.isArray(rawDependencies) ? rawDependencies : []).map(value => {
        const id = byLegacyKey.get(String(value))
        if (id == null) throw new Error(`OI Subtask 依赖不存在：${String(value)}`)
        return id
      })
    },
  }
}

export async function resolveConfigSpec(problemId: number, configText: string): Promise<TestSetSlotSpec> {
  const config = parseConfig(configText)
  const mode = config.mode === 'oi' || (config.mode !== 'acm' && Array.isArray(config.subtasks) && config.subtasks.length > 0) ? 'oi' : 'acm'
  if (mode === 'acm') {
    const cases = Array.isArray(config.cases) ? config.cases : []
    return {
      mode,
      cases: await Promise.all(cases.map(async (item: any) => {
        const normalized = normalizeLegacyCase(item)
        return {
          ...await resolveNamedPair(problemId, normalized.input, normalized.output),
          source: normalized.source || 'official',
          score: normalized.score ?? null, time: normalized.time || null, memory: normalized.memory || null,
        }
      })),
    }
  }
  const rawSubtasks = Array.isArray(config.subtasks) ? config.subtasks : []
  const normalizedIds = normalizeLegacySubtaskIds(rawSubtasks)
  const subtasks: SlotSubtaskSpec[] = []
  for (const [index, raw] of rawSubtasks.entries()) {
    const id = normalizedIds.ids[index]
    const rawGroups = Array.isArray(raw.groups) && raw.groups.length > 0
      ? raw.groups
      : [
          { id: `official-${id}`, name: '官方测试组', kind: 'official', score: Number(raw.score || 0), type: raw.type || raw.scoring || 'min', cases: raw.cases || [] },
          { id: 'hack-gate', name: 'Hack 得分门槛', kind: 'hack_gate', score: 0, type: 'min', cases: [] },
        ]
    const groups: SlotGroupSpec[] = []
    for (const group of rawGroups) {
      groups.push({
        key: String(group.id || group.key), name: String(group.name || group.id || group.key), kind: group.kind === 'hack_gate' ? 'hack_gate' : 'official',
        score: Number(group.score || 0), type: ['max', 'sum'].includes(group.type) ? group.type : 'min',
        cases: await Promise.all((group.cases || []).map(async (item: any) => {
          const normalized = normalizeLegacyCase(item)
          return {
            ...await resolveNamedPair(problemId, normalized.input, normalized.output),
            source: normalized.source || 'official',
            score: normalized.score ?? null, time: normalized.time || null, memory: normalized.memory || null,
          }
        })),
      })
    }
    subtasks.push({ id, score: Number(raw.score || 0), if: normalizedIds.dependencyIds(raw.if), groups })
  }
  return { mode, subtasks }
}

function normalizeLegacyCase(item: any): { input: string; output: string; source?: string; score?: number; time?: string; memory?: string } {
  if ((typeof item === 'number' && Number.isInteger(item) && item > 0) || (typeof item === 'string' && /^\d+$/.test(item))) {
    return { input: `${item}.in`, output: `${item}.ans` }
  }
  if (!item || typeof item !== 'object' || typeof item.input !== 'string' || typeof item.output !== 'string') {
    throw new Error('测试点缺少输入文件名或答案文件名')
  }
  return item
}

export function projectRevisionConfig(baseConfigText: string | null, spec: TestSetSlotSpec) {
  const base = parseConfig(baseConfigText)
  if (spec.mode === 'acm') {
    const config: Record<string, any> = {
      ...base,
      mode: 'acm',
      cases: (spec.cases || []).map(item => ({
        input: item.inputName, output: item.outputName,
        ...(item.source ? { source: item.source } : {}),
        ...(item.score == null ? {} : { score: item.score }),
        ...(item.time ? { time: item.time } : {}),
        ...(item.memory ? { memory: item.memory } : {}),
      })),
    }
    delete config.subtasks
    return yaml.dump(config, { lineWidth: -1 })
  }
  const config: Record<string, any> = {
    ...base,
    mode: 'oi',
    subtasks: (spec.subtasks || []).map(subtask => ({
      id: subtask.id, score: subtask.score, if: subtask.if,
      ...(base.subtasks?.find((item: any) => Number(item.id) === subtask.id)?.time
        ? { time: base.subtasks.find((item: any) => Number(item.id) === subtask.id).time } : {}),
      ...(base.subtasks?.find((item: any) => Number(item.id) === subtask.id)?.memory
        ? { memory: base.subtasks.find((item: any) => Number(item.id) === subtask.id).memory } : {}),
      groups: subtask.groups.map(group => ({
        id: group.key, name: group.name, kind: group.kind, score: group.score, type: group.type,
        cases: group.cases.map(item => ({
          input: item.inputName, output: item.outputName,
          ...(item.source ? { source: item.source } : {}),
          ...(item.score == null ? {} : { score: item.score }),
          ...(item.time ? { time: item.time } : {}),
          ...(item.memory ? { memory: item.memory } : {}),
        })),
      })),
    })),
  }
  delete config.cases
  return yaml.dump(config, { lineWidth: -1 })
}

function configuredAssetNames(configText: string) {
  const config = parseConfig(configText)
  const names = new Set<string>()
  for (const key of ['checker', 'interactor', 'manager'] as const) {
    const value = config[key]
    const file = typeof value === 'string' ? value : value && typeof value === 'object' ? value.file : null
    if (typeof file === 'string' && file.trim()) names.add(safeLogicalName(file.trim()))
  }
  return [...names]
}

export async function expireTestSetReaders(now = new Date()) {
  const expired = await prisma.problemTestSetReader.findMany({
    where: { status: 'ACTIVE', expiresAt: { lte: now } },
    orderBy: { expiresAt: 'asc' },
    take: 500,
    select: { id: true },
  })
  for (const item of expired) await releaseTestSetReader(item.id, 'EXPIRED')
  return { expired: expired.length }
}


type TestSetSlot = 'STABLE' | 'EVOLVING'
type SlotSource = 'initial' | 'admin_edit' | 'hack' | 'contribution' | 'promotion' | 'mode_transition' | 'migration'

type SlotManifest = {
  dataset?: JudgeDatasetManifest
  bootstrapTestcaseIds?: number[]
  problemId: number
  slot: TestSetSlot
  source: SlotSource
  sourceId?: string | null
  requestedBy?: string | null
  spec: TestSetSlotSpec
  judgeConfig: string
  judgeConfigHash: string
  graphHash: string
  expectedFencingToken?: number | null
  problemProjection?: { problemType?: string; timeLimit?: number | null; memoryLimit?: number | null }
}

export class TestSetSlotBusyError extends Error {
  statusCode = 409
  code = 'TEST_SET_SLOT_WRITE_PENDING'
  constructor(public readonly slot: TestSetSlot) {
    super(slot === 'STABLE' ? 'Stable 数据正在排队更新，请稍后重试' : 'Evolving 数据正在排队更新，请稍后重试')
  }
}

export class TestSetSlotFenceConflict extends Error {
  statusCode = 409
  code = 'TEST_SET_SLOT_FENCE_CONFLICT'
  constructor() { super('测试数据已变化，当前操作必须重新验证') }
}

function slotDirectory(problemId: number, slot: TestSetSlot) {
  return path.join(problemRoot(problemId), 'slots', slot.toLowerCase())
}

function stagingRoot(problemId: number) {
  return path.join(problemRoot(problemId), '.slot-writers')
}

function promotionSnapshotDirectory(problemId: number, jobId: string) {
  return path.join(problemRoot(problemId), '.promotion-snapshots', jobId)
}

async function materializeSpec(problemId: number, destination: string, spec: TestSetSlotSpec, judgeConfig: string) {
  await fs.promises.rm(destination, { recursive: true, force: true })
  await fs.promises.mkdir(destination, { recursive: true })
  try {
    const allCases = spec.mode === 'acm' ? spec.cases || [] : (spec.subtasks || []).flatMap(subtask => subtask.groups.flatMap(group => group.cases))
    const objectIds = [...new Set(allCases.flatMap(item => [item.inputObjectId, item.outputObjectId]))]
    const objects = await prisma.testdataObject.findMany({ where: { problemId, id: { in: objectIds } } })
    if (objects.length !== objectIds.length) throw new Error('测试槽引用了不存在的测试数据对象')
    const byId = new Map(objects.map(item => [item.id, item]))
    const targets = new Map<string, string>()
    for (const item of allCases) {
      for (const [nameValue, objectId] of [[item.inputName, item.inputObjectId], [item.outputName, item.outputObjectId]] as const) {
        const name = safeLogicalName(nameValue)
        const object = byId.get(objectId)!
        const previous = targets.get(name)
        if (previous && previous !== object.sha256) throw new Error('测试槽内文件名冲突：' + name)
        targets.set(name, object.sha256)
        const target = path.join(destination, name)
        if (!fs.existsSync(target)) await getTestdataBlobStore().materialize(problemBlobKey(String(problemId), object.storageKey), target)
      }
    }
    const programAssets = configuredAssetNames(judgeConfig)
    for (const name of programAssets) {
      const source = path.join(problemRoot(problemId), name)
      const target = path.join(destination, name)
      await fs.promises.access(source, fs.constants.R_OK).catch(() => { throw new Error('评测资产文件缺失：' + name) })
      if (!fs.existsSync(target)) await fs.promises.copyFile(source, target)
    }
    const submissionAssets = parseConfig(judgeConfig).user_extra_files
    if (Array.isArray(submissionAssets) && submissionAssets.length) {
      const files = await snapshotSubmissionAssets(submissionAssets, problemRoot(problemId), [...targets.keys(), ...programAssets])
      for (const [name, content] of Object.entries(files)) {
        await fs.promises.writeFile(path.join(destination, name), content, { flag: 'wx' })
      }
    }
  } catch (error) {
    await fs.promises.rm(destination, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

export async function buildDatasetManifest(problemId: number, slot: TestSetSlot, spec: TestSetSlotSpec, judgeConfigHash: string, graphHash: string) {
  const cases = spec.mode === 'acm' ? spec.cases || [] : (spec.subtasks || []).flatMap(item => item.groups.flatMap(group => group.cases))
  const ids = [...new Set(cases.flatMap(item => [item.inputObjectId, item.outputObjectId]))]
  const objects = await prisma.testdataObject.findMany({ where: { problemId, id: { in: ids } } })
  if (objects.length !== ids.length) throw new Error('DATASET_OBJECT_MISSING')
  const byId = new Map(objects.map(item => [item.id, item]))
  const files = new Map<string, { logicalName: string; objectSha256: string; size: number; role: 'input' | 'output' }>()
  for (const item of cases) for (const [name, id, role] of [[item.inputName, item.inputObjectId, 'input'], [item.outputName, item.outputObjectId, 'output']] as const) {
    const object = byId.get(id)!
    const existing = files.get(name)
    if (existing && (existing.objectSha256 !== object.sha256 || existing.role !== role)) throw new Error('DATASET_LOGICAL_NAME_CONFLICT')
    files.set(name, { logicalName: name, objectSha256: object.sha256, size: object.size, role })
  }
  return createJudgeDatasetManifest({ schemaVersion: 1, problemId: String(problemId), slot, graphHash, judgeConfigHash, files: [...files.values()] })
}

async function writeManifest(stagingPath: string, manifest: SlotManifest) {
  await durableWriterJson(path.join(stagingPath, '.slot-manifest.json'), manifest)
}

async function readManifest(stagingPath: string): Promise<SlotManifest> {
  return JSON.parse(await fs.promises.readFile(path.join(stagingPath, '.slot-manifest.json'), 'utf8')) as SlotManifest
}

export function validateSpec(spec: TestSetSlotSpec) {
  if (spec.mode === 'acm') {
    // Samples are executed for immediate feedback but are not formal scoring
    // data.  Keep them out of the ACM formal-capacity limit just as OI limits
    // exclude sample cases.
    const uniqueCases = new Set((spec.cases || [])
      .filter(item => item.source !== 'sample')
      .map(item => item.testcaseId || item.inputObjectId + '\0' + item.outputObjectId))
    if (uniqueCases.size > 100) throw new TestSetCaseLimitError()
  }
  const issues = validateOiFormalLimits(spec)
  if (issues.length) throw new TestSetSlotValidationError(issues)
}

async function writeSlotRows(tx: Prisma.TransactionClient, manifest: SlotManifest, materializedPath: string) {
  const { problemId, slot, spec, judgeConfig, judgeConfigHash, graphHash, source } = manifest
  const current = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId, slot } } })
  const fencingToken = (current?.fencingToken || 0) + 1
  const datasetFields = manifest.dataset ? { datasetManifestHash: manifest.dataset.manifestHash, datasetObjectCount: manifest.dataset.objectCount, datasetTotalBytes: BigInt(manifest.dataset.totalBytes) } : {}
  if (current) {
    const subtasks = await tx.problemTestSetSlotSubtask.findMany({ where: { problemId, slot }, select: { id: true } })
    const subtaskIds = subtasks.map(item => item.id)
    if (subtaskIds.length) {
      await tx.problemTestSetSlotDependency.deleteMany({ where: { OR: [{ subtaskId: { in: subtaskIds } }, { dependsOnId: { in: subtaskIds } }] } })
    }
    await tx.problemTestSetSlotGroupCase.deleteMany({ where: { problemId, slot } })
    await tx.problemTestSetSlotGroup.deleteMany({ where: { problemId, slot } })
    await tx.problemTestSetSlotSubtask.deleteMany({ where: { problemId, slot } })
    await tx.problemTestSetSlotCase.deleteMany({ where: { problemId, slot } })
  }
  await tx.problemTestSetSlot.upsert({
    where: { problemId_slot: { problemId, slot } },
    update: { mode: spec.mode, source, judgeConfig, judgeConfigHash, graphHash, materializedPath, fencingToken, activeReaderCount: 0, ...datasetFields },
    create: { problemId, slot, mode: spec.mode, source, judgeConfig, judgeConfigHash, graphHash, materializedPath, fencingToken, writerGateClosed: true, ...datasetFields },
  })
  if (spec.mode === 'acm') {
    for (const [orderIndex, item] of (spec.cases || []).entries()) {
      await tx.problemTestSetSlotCase.create({ data: {
        id: crypto.randomUUID(), problemId, slot, testcaseId: item.testcaseId || null,
        inputObjectId: item.inputObjectId, outputObjectId: item.outputObjectId,
        inputName: item.inputName, outputName: item.outputName, orderIndex,
        score: item.score ?? null, time: item.time || null, memory: item.memory || null, source: item.source,
      } })
    }
  } else {
    const ids = new Map<number, number>()
    for (const [orderIndex, subtask] of (spec.subtasks || []).entries()) {
      const createdSubtask = await tx.problemTestSetSlotSubtask.create({ data: { problemId, slot, subtaskId: subtask.id, score: subtask.score, orderIndex } })
      ids.set(subtask.id, createdSubtask.id)
      for (const [groupIndex, group] of subtask.groups.entries()) {
        const createdGroup = await tx.problemTestSetSlotGroup.create({ data: {
          problemId, slot, subtaskId: createdSubtask.id, key: group.key, name: group.name,
          kind: group.kind, score: group.score, aggregation: group.type, orderIndex: groupIndex,
        } })
        for (const [caseIndex,item] of group.cases.entries()) {
          await tx.problemTestSetSlotGroupCase.create({ data: {
            id: crypto.randomUUID(), problemId, slot, groupId: createdGroup.id, testcaseId: item.testcaseId || null,
            inputObjectId: item.inputObjectId, outputObjectId: item.outputObjectId,
            inputName: item.inputName, outputName: item.outputName, orderIndex: caseIndex,
            score: item.score ?? null, time: item.time || null, memory: item.memory || null, source: item.source,
          } })
        }
      }
    }
    for (const subtask of spec.subtasks || []) for (const dependency of subtask.if) {
      const subtaskId=ids.get(subtask.id), dependsOnId=ids.get(dependency)
      if (!subtaskId || !dependsOnId) throw new Error('Subtask 依赖不存在')
      await tx.problemTestSetSlotDependency.create({ data: { id: crypto.randomUUID(), subtaskId, dependsOnId } })
    }
  }
  if (source === 'mode_transition' && current && current.mode !== spec.mode) await tx.problemHackConfig.updateMany({ where: { problemId }, data: { enabled: false, revision: { increment: 1 } } })
  if (manifest.bootstrapTestcaseIds?.length) await tx.problemTestcase.updateMany({ where: { problemId, id: { in: manifest.bootstrapTestcaseIds } }, data: { isProtected: true, protectionReason: 'bootstrap_core', protectedUntil: null } })
  return fencingToken
}

async function adjustSlotReaderCount(tx: Prisma.TransactionClient, problemId: number, slot: TestSetSlot, delta: 1 | -1) {
  await tx.$executeRaw`
    UPDATE "ProblemTestSetSlot"
    SET "activeReaderCount" = GREATEST(0, "activeReaderCount" + ${delta})
    WHERE "problemId" = ${problemId}
      AND "slot" = CAST(${slot} AS "ProblemTestSetSlotKind")
  `
}

async function setSlotWriterGate(tx: Prisma.TransactionClient, problemId: number, slot: TestSetSlot, closed: boolean) {
  await tx.$executeRaw`
    UPDATE "ProblemTestSetSlot"
    SET "writerGateClosed" = ${closed}
    WHERE "problemId" = ${problemId}
      AND "slot" = CAST(${slot} AS "ProblemTestSetSlotKind")
  `
}
export async function acquireTestSetReaderTx(tx: Prisma.TransactionClient, params: {
  problemId: number
  slot: TestSetSlot
  ownerType: string
  ownerId: string
  expiresAt?: Date | null
}) {
  await acquireProblemMutationLock(tx, params.problemId)
  const slotRow = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: params.problemId, slot: params.slot } } })
  if (!slotRow) throw new Error(params.slot + ' 测试数据尚未配置')
  if (slotRow.writerGateClosed) throw new TestSetSlotBusyError(params.slot)
  if (replicatedJudgeData() && !slotRow.datasetManifestHash) throw new Error('DATASET_MANIFEST_NOT_INITIALIZED')
  const existing = await tx.problemTestSetReader.findUnique({
    where: { problemId_slot_ownerType_ownerId: { problemId: params.problemId, slot: params.slot, ownerType: params.ownerType, ownerId: params.ownerId } },
  })
  const reader = await tx.problemTestSetReader.upsert({
    where: { problemId_slot_ownerType_ownerId: { problemId: params.problemId, slot: params.slot, ownerType: params.ownerType, ownerId: params.ownerId } },
    update: { status: 'ACTIVE', fencingToken: slotRow.fencingToken, renewedAt: new Date(), expiresAt: params.expiresAt || null, releasedAt: null },
    create: { problemId: params.problemId, slot: params.slot, ownerType: params.ownerType, ownerId: params.ownerId, fencingToken: slotRow.fencingToken, expiresAt: params.expiresAt || null },
  })
  if (existing?.status !== 'ACTIVE') {
    await adjustSlotReaderCount(tx, params.problemId, params.slot, 1)
  }
  return { reader, slot: slotRow }
}

export async function acquireTestSetReader(params: Parameters<typeof acquireTestSetReaderTx>[1]) {
  return prisma.$transaction(tx => acquireTestSetReaderTx(tx, params), { timeout: 15_000 })
}

export async function releaseTestSetReaderTx(tx: Prisma.TransactionClient, readerId: number, status: 'RELEASED' | 'EXPIRED' = 'RELEASED') {
  const reader = await tx.problemTestSetReader.findUnique({ where: { id: readerId } })
  if (!reader || reader.status !== 'ACTIVE') return reader
  await acquireProblemMutationLock(tx, reader.problemId)
  const changed = await tx.problemTestSetReader.updateMany({ where: { id: readerId, status: 'ACTIVE' }, data: { status, releasedAt: new Date() } })
  if (changed.count) {
    await adjustSlotReaderCount(tx, reader.problemId, reader.slot as TestSetSlot, -1)
  }
  return reader
}

export async function releaseTestSetReader(readerId: number, status: 'RELEASED' | 'EXPIRED' = 'RELEASED') {
  const released = await prisma.$transaction(tx => releaseTestSetReaderTx(tx, readerId, status), { timeout: 15_000 })
  if (released) await processTestSetWriters({ problemId: released.problemId, slot: released.slot as TestSetSlot })
  return released
}

async function queueSlotWriter(params: {
  bootstrapTestcaseIds?: number[]
  problemProjection?: SlotManifest['problemProjection']
  problemId: number
  slot: TestSetSlot
  source: SlotSource
  sourceId?: string | null
  requestedBy?: string | null
  baseConfigText: string | null
  spec: TestSetSlotSpec
  expectedFencingToken?: number | null
}) {
  validateSpec(params.spec)
  const capturedSlot = replicatedJudgeData() ? await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: params.problemId, slot: params.slot } }, select: { fencingToken: true } }) : null
  const judgeConfig=projectRevisionConfig(params.baseConfigText,params.spec)
  const manifest: SlotManifest={
    problemId:params.problemId,slot:params.slot,source:params.source,sourceId:params.sourceId,
    requestedBy:params.requestedBy,spec:params.spec,judgeConfig,
    judgeConfigHash:sha256(judgeConfig),graphHash:stableHash(params.spec),
    expectedFencingToken:params.expectedFencingToken ?? (replicatedJudgeData() ? capturedSlot?.fencingToken ?? 0 : null),
    problemProjection:params.problemProjection,
    bootstrapTestcaseIds:params.bootstrapTestcaseIds,
  }
  const requestHash=stableHash({slot:params.slot,source:params.source,sourceId:params.sourceId||null,graphHash:manifest.graphHash,judgeConfigHash:manifest.judgeConfigHash,expectedFencingToken:params.expectedFencingToken ?? null,problemProjection:manifest.problemProjection,bootstrapTestcaseIds:manifest.bootstrapTestcaseIds||[]})
  const existing=await prisma.problemTestSetWriter.findUnique({where:{problemId_slot_requestHash:{problemId:params.problemId,slot:params.slot,requestHash}}})
  if (existing) return existing
  const writerId=crypto.randomUUID()
  const stagingPath=path.join(stagingRoot(params.problemId),writerId)
  if (judgeLocalDataMode()) await fs.promises.mkdir(stagingPath, { recursive: true, mode: 0o700 })
  else await materializeSpec(params.problemId,stagingPath,params.spec,judgeConfig)
  manifest.dataset = await buildDatasetManifest(params.problemId, params.slot, params.spec, manifest.judgeConfigHash, manifest.graphHash)
  await persistDatasetManifest(manifest.dataset)
  await writeManifest(stagingPath,manifest)
  try {
    const queued = await prisma.$transaction(async tx=>{
      await acquireProblemMutationLock(tx,params.problemId)
      const slotRow=await tx.problemTestSetSlot.findUnique({where:{problemId_slot:{problemId:params.problemId,slot:params.slot}}})
      if (manifest.expectedFencingToken != null && (slotRow?.fencingToken ?? 0) !== manifest.expectedFencingToken) throw new TestSetSlotFenceConflict()
      // A fixed-Judge delete is a durable intent, not a best-effort remote
      // call. Do not queue a writer that could reintroduce a filename while
      // that intent is being reconciled; otherwise a late writer could make
      // the remote delete remove newly active data.
      const logicalNames = new Set<string>()
      const activeCases = manifest.spec.mode === 'acm'
        ? (manifest.spec.cases || [])
        : (manifest.spec.subtasks || []).flatMap(subtask => subtask.groups.flatMap(group => group.cases))
      for (const item of activeCases) { logicalNames.add(item.inputName); logicalNames.add(item.outputName) }
      const pendingDeletes = await tx.testdataOperation.findMany({
        where: { problemId: params.problemId, kind: 'DELETE', state: { in: ['REQUESTED', 'REMOTE_APPLIED', 'DB_COMMITTED', 'UNCERTAIN', 'RECONCILE_REQUIRED'] } },
        select: { metadata: true },
      })
      const deletingName = pendingDeletes.some(operation => {
        const metadata = operation.metadata && typeof operation.metadata === 'object' && !Array.isArray(operation.metadata)
          ? operation.metadata as Record<string, unknown> : null
        return typeof metadata?.filename === 'string' && logicalNames.has(metadata.filename)
      })
      if (deletingName) throw new TestSetSlotBusyError(params.slot)
      if (slotRow && !replicatedJudgeData()) await setSlotWriterGate(tx, params.problemId, params.slot, true)
      return tx.problemTestSetWriter.create({data:{
        id:writerId,problemId:params.problemId,slot:params.slot,sourceType:params.source,sourceId:params.sourceId||null,
        requestedBy:params.requestedBy == null ? null : String(params.requestedBy),requestHash,status:'QUEUED',phaseStartedAt:new Date(),nextCheckAt:new Date(),datasetManifestHash:manifest.dataset!.manifestHash,datasetManifest:manifest.dataset as unknown as Prisma.InputJsonValue,stagingPath:path.relative(problemRoot(params.problemId),stagingPath),
      }})
    },{timeout:15_000})
    await invalidateProblemDataStatusProjection(params.problemId, params.slot, 'WRITER_QUEUED').catch(() => undefined)
    return queued
  } catch(error) {
    // 提交回包丢失不等于回滚；DB 不可确认时保留 staging，不能删除已入队 Writer 的数据。
    const committed = await prisma.problemTestSetWriter.findUnique({
      where: { problemId_slot_requestHash: { problemId: params.problemId, slot: params.slot, requestHash } },
    })
    if (committed?.id === writerId) return committed
    await fs.promises.rm(stagingPath, { recursive: true, force: true }).catch(() => {})
    if (committed) return committed
    throw error
  }
}

const ACTIVE_WRITER_STATUSES = ['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING'] as const
const WRITER_CHECK_DELAY_MS = 5_000
const APPLY_LEASE_MS = 120_000
const writerOrder = [{ requestedAt: 'asc' as const }, { id: 'asc' as const }]

function writerStaging(writer: { id: string; problemId: number; stagingPath: string | null }) {
  const expected = path.join(stagingRoot(writer.problemId), writer.id)
  if (!writer.stagingPath || path.resolve(problemRoot(writer.problemId), writer.stagingPath) !== expected) {
    throw new Error('SLOT_STAGING_INVALID')
  }
  return expected
}

async function writerGateFromHead(tx: Prisma.TransactionClient, problemId: number, slot: TestSetSlot) {
  const head = await tx.problemTestSetWriter.findFirst({
    where: { problemId, slot, status: { in: [...ACTIVE_WRITER_STATUSES] } }, orderBy: writerOrder,
  })
  const closed = Boolean(head && (!replicatedJudgeData() || ['DRAINING', 'APPLYING'].includes(head.status)))
  await setSlotWriterGate(tx, problemId, slot, closed)
}

async function syncDirectory(directory: string) {
  const handle = await fs.promises.open(directory, 'r')
  try { await handle.sync() } finally { await handle.close() }
}

async function durableWriterJson(target: string, value: unknown) {
  const temporary = target + '.next-' + crypto.randomUUID()
  const handle = await fs.promises.open(temporary, 'wx', 0o600)
  try { await handle.writeFile(JSON.stringify(value)); await handle.sync() } finally { await handle.close() }
  await fs.promises.rename(temporary, target)
  await syncDirectory(path.dirname(target))
}

type SlotApplyIdentity = {
  writerId: string; operationId: string; problemId: number; slot: TestSetSlot
  baseFencingToken: number; hadFinal: boolean
}
async function readApplyIdentity(directory: string): Promise<SlotApplyIdentity | null> {
  try { return JSON.parse(await fs.promises.readFile(path.join(directory, '.slot-apply.json'), 'utf8')) as SlotApplyIdentity }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
async function directoryExists(target: string): Promise<boolean> {
  try {
    const stat = await fs.promises.lstat(target)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('SLOT_DIRECTORY_INVALID')
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

// 租约用于 DB fencing，内核锁防止仍存活的旧操作与恢复器同时 rename；崩溃自动释放。
async function withWriterFilesystemLock<T>(problemId: number, slot: TestSetSlot, action: () => Promise<T>): Promise<T | null> {
  const directory = path.join(problemRoot(problemId), '.slot-writer-locks')
  await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 })
  await directoryExists(directory)
  const lock = path.join(directory, slot.toLowerCase() + '.lock')
  const handle = await fs.promises.open(lock, fs.constants.O_CREAT | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600)
  await handle.close()
  const child = spawn('flock', ['--exclusive', '--nonblock', lock, process.execPath, '-e',
    'process.stdout.write("locked");process.stdin.resume();process.stdin.on("end",()=>process.exit(0))'],
  { shell: false, stdio: ['pipe', 'pipe', 'ignore'] })
  const exited = new Promise<void>(resolve => child.once('close', () => resolve()))
  try {
    const acquired = await new Promise<boolean>((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', code => code === 1 ? resolve(false) : reject(new Error('SLOT_FILESYSTEM_LOCK_FAILED')))
      child.stdout.once('data', () => resolve(true))
    })
    if (!acquired) return null
    return await action()
  } finally { child.stdin.end(); await exited }
}

async function renewApplyLease(writerId: string, operationId: string) {
  const now = new Date()
  const changed = await prisma.problemTestSetWriter.updateMany({
    where: { id: writerId, status: 'APPLYING', applyOperationId: operationId, applyLeaseExpiresAt: { gt: now } },
    data: { applyLeaseExpiresAt: new Date(now.getTime() + APPLY_LEASE_MS) },
  })
  if (changed.count !== 1) throw new Error('WRITER_APPLY_LEASE_LOST')
}

async function restoreWriterDirectories(writer: { id: string; problemId: number; slot: TestSetSlot; stagingPath: string | null; applyOperationId: string | null }) {
  const staging = writerStaging(writer)
  const final = slotDirectory(writer.problemId, writer.slot)
  const backup = final + '.backup-' + writer.id + (writer.applyOperationId ? '.' + writer.applyOperationId : '')
  const staged = await directoryExists(staging), installed = await directoryExists(final), saved = await directoryExists(backup)
  const identity = await readApplyIdentity(staged ? staging : final)
  if (!writer.applyOperationId) {
    throw new Error('WRITER_LEGACY_APPLY_UNCERTAIN')
  }
  if (!identity || identity.writerId !== writer.id || identity.operationId !== writer.applyOperationId
    || identity.problemId !== writer.problemId || identity.slot !== writer.slot
    || !Number.isSafeInteger(identity.baseFencingToken) || identity.baseFencingToken < 0 || typeof identity.hadFinal !== 'boolean') {
    // identity 写入前崩溃时 staging 原样且无本操作 backup，可以直接重排。
    if (staged && !saved && !identity) return
    throw new Error('WRITER_APPLY_IDENTITY_INVALID')
  }
  const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: writer.problemId, slot: writer.slot } } })
  if ((slot?.fencingToken ?? 0) !== identity.baseFencingToken) throw new Error('WRITER_APPLY_COMPENSATION_FENCE_CONFLICT')
  if (!staged) {
    if (!installed || identity.hadFinal && !saved) throw new Error('WRITER_APPLY_BACKUP_MISSING')
    await fs.promises.rename(final, staging)
    await syncDirectory(path.dirname(final)); await syncDirectory(path.dirname(staging))
  } else if (saved && installed) throw new Error('WRITER_APPLY_DIRECTORY_UNCERTAIN')
  if (saved) {
    await fs.promises.rename(backup, final)
    await syncDirectory(path.dirname(final))
  }
}

async function finishCommittedWriter(writer: { id: string; problemId: number; slot: TestSetSlot; applyOperationId: string | null; datasetManifestHash: string | null }) {
  if (!writer.applyOperationId) return
  const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: writer.problemId, slot: writer.slot } } })
  const identity = await readApplyIdentity(slotDirectory(writer.problemId, writer.slot))
  if (!slot || !await directoryExists(slotDirectory(writer.problemId, writer.slot)) || !identity) throw new Error('WRITER_COMMITTED_DIRECTORY_UNCERTAIN')
  // 后续 Writer 已提交时不能把旧清单重新 activate；只收尾本操作的备份。
  if (identity?.operationId === writer.applyOperationId && slot?.datasetManifestHash === writer.datasetManifestHash && writer.datasetManifestHash) {
    await activateDatasetReplicas(writer.problemId, writer.slot, writer.datasetManifestHash)
  }
  const backup = slotDirectory(writer.problemId, writer.slot) + '.backup-' + writer.id + '.' + writer.applyOperationId
  if (await directoryExists(backup)) await fs.promises.rm(backup, { recursive: true, force: true })
  await prisma.problemTestSetWriter.updateMany({
    where: { id: writer.id, status: 'SUCCEEDED', applyOperationId: writer.applyOperationId },
    data: { applyLeaseExpiresAt: null },
  })
}

export async function recoverInterruptedTestSetWriters(now = new Date()) {
  const staleBefore = new Date(now.getTime() - APPLY_LEASE_MS)
  const writers = await prisma.problemTestSetWriter.findMany({
    where: { OR: [
      { status: 'APPLYING', applyLeaseExpiresAt: { lte: now } },
      { status: 'APPLYING', applyOperationId: null, applyLeaseExpiresAt: null, startedAt: { lte: staleBefore } },
      { status: 'SUCCEEDED', applyLeaseExpiresAt: { not: null }, nextCheckAt: { lte: now } },
    ] },
    orderBy: [{ nextCheckAt: 'asc' }, ...writerOrder], take: 100,
  })
  let recovered = 0, failed = 0
  for (const candidate of writers) {
    try {
      await withWriterFilesystemLock(candidate.problemId, candidate.slot, async () => {
        const claimed = await prisma.$transaction(async tx => {
          await acquireProblemMutationLock(tx, candidate.problemId)
          const current = await tx.problemTestSetWriter.findUnique({ where: { id: candidate.id } })
          if (!current || current.status !== candidate.status || current.applyOperationId !== candidate.applyOperationId) return null
          if (current.status === 'SUCCEEDED') {
            await tx.problemTestSetWriter.update({ where: { id: current.id }, data: { nextCheckAt: new Date(now.getTime() + WRITER_CHECK_DELAY_MS) } })
            return current
          }
          if (current.applyLeaseExpiresAt && current.applyLeaseExpiresAt > now) return null
          if (!current.applyOperationId) {
            if (!current.startedAt || current.startedAt > staleBefore) return null
            // 默认时间不是阶段证据；旧执行器没有 opID fencing，须先由受控修复确认停止。
            await tx.problemTestSetWriter.update({ where: { id: current.id }, data: {
              nextCheckAt: new Date(now.getTime() + WRITER_CHECK_DELAY_MS), errorCode: 'WRITER_LEGACY_APPLY_UNCERTAIN',
              errorMessage: '旧写入缺少操作身份，须确认原执行进程停止并核对目录后受控修复',
            } })
            failed++
            return null
          }
          return tx.problemTestSetWriter.update({
            where: { id: current.id }, data: { applyLeaseExpiresAt: new Date(now.getTime() + APPLY_LEASE_MS), nextCheckAt: new Date(now.getTime() + WRITER_CHECK_DELAY_MS) },
          })
        })
        if (!claimed) return
        if (claimed.status === 'SUCCEEDED') { await finishCommittedWriter(claimed); return }
        try {
          await restoreWriterDirectories(claimed)
          const changed = await prisma.$transaction(async tx => {
            await acquireProblemMutationLock(tx, claimed.problemId)
            const result = await tx.problemTestSetWriter.updateMany({
              where: { id: claimed.id, status: 'APPLYING', applyOperationId: claimed.applyOperationId },
              data: { status: 'QUEUED', phaseStartedAt: now, nextCheckAt: now, applyOperationId: null, applyLeaseExpiresAt: null,
                errorCode: 'INTERRUPTED_WRITER_RECOVERED', errorMessage: null },
            })
            await writerGateFromHead(tx, claimed.problemId, claimed.slot)
            return result
          })
          recovered += changed.count
        } catch (error) {
          // 补偿证据不足时保留 APPLYING/gate/现场；不能标终态放后队继续覆盖半目录。
          await prisma.problemTestSetWriter.updateMany({
            where: { id: claimed.id, status: 'APPLYING', applyOperationId: claimed.applyOperationId },
            data: { nextCheckAt: new Date(now.getTime() + WRITER_CHECK_DELAY_MS),
              errorCode: 'INTERRUPTED_WRITER_RECOVERY_BLOCKED', errorMessage: String((error as Error).message).slice(0, 4000) },
          })
          failed++
        }
      })
    } catch {
      // 单题错误不能中断整个扫描轮次；DB 不可用时不动文件、不开放 gate。
      failed++
    }
  }
  return { scanned: writers.length, recovered, failed }
}

async function applyReadyWriter(ready: NonNullable<Awaited<ReturnType<typeof prisma.problemTestSetWriter.findUnique>>>) {
  const staging = writerStaging(ready), final = slotDirectory(ready.problemId, ready.slot)
  const operationId = ready.applyOperationId!
  const backup = final + '.backup-' + ready.id + '.' + operationId
  let heartbeatFailed = false
  let heartbeat = Promise.resolve()
  const timer = setInterval(() => {
    heartbeat = heartbeat.then(() => renewApplyLease(ready.id, operationId)).catch(() => { heartbeatFailed = true })
  }, 20_000)
  timer.unref()
  try {
    const manifest = await readManifest(staging)
    if (manifest.problemId !== ready.problemId || manifest.slot !== ready.slot
      || manifest.dataset?.manifestHash !== ready.datasetManifestHash) throw new Error('SLOT_STAGING_IDENTITY_INVALID')
    await renewApplyLease(ready.id, operationId)
    const slot = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: ready.problemId, slot: ready.slot } } })
    const identity: SlotApplyIdentity = { writerId: ready.id, operationId, problemId: ready.problemId, slot: ready.slot,
      baseFencingToken: slot?.fencingToken ?? 0, hadFinal: await directoryExists(final) }
    await durableWriterJson(path.join(staging, '.slot-apply.json'), identity)
    await fs.promises.mkdir(path.dirname(final), { recursive: true })
    if (await directoryExists(backup)) throw new Error('WRITER_APPLY_BACKUP_EXISTS')
    await renewApplyLease(ready.id, operationId)
    if (identity.hadFinal) {
      await fs.promises.rename(final, backup)
      await syncDirectory(path.dirname(final))
    }
    await renewApplyLease(ready.id, operationId)
    await fs.promises.rename(staging, final)
    await syncDirectory(path.dirname(final)); await syncDirectory(path.dirname(staging))
    if (heartbeatFailed) throw new Error('WRITER_APPLY_LEASE_LOST')
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`judge-standard-governance:${ready.problemId}`}, 0)) IS NULL AS locked`
      await acquireProblemMutationLock(tx, ready.problemId)
      const now = new Date()
      const latest = await tx.problemTestSetWriter.findUnique({ where: { id: ready.id } })
      if (latest?.status !== 'APPLYING' || latest.applyOperationId !== operationId
        || !latest.applyLeaseExpiresAt || latest.applyLeaseExpiresAt <= now) throw new Error('WRITER_APPLY_LEASE_LOST')
      const head = await tx.problemTestSetWriter.findFirst({
        where: { problemId: ready.problemId, slot: ready.slot, status: { in: [...ACTIVE_WRITER_STATUSES] } }, orderBy: writerOrder,
      })
      const currentSlot = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: ready.problemId, slot: ready.slot } } })
      if (head?.id !== ready.id || (currentSlot?.activeReaderCount ?? 0) > 0) throw new Error('WRITER_APPLY_NOT_HEAD')
      if ((currentSlot?.fencingToken ?? 0) !== identity.baseFencingToken
        || manifest.expectedFencingToken != null && (currentSlot?.fencingToken ?? 0) !== manifest.expectedFencingToken) throw new TestSetSlotFenceConflict()
      if (replicatedJudgeData() && !await datasetHasReadyReplica(tx, ready.problemId, ready.slot, manifest.dataset!.manifestHash)) throw new Error('WAITING_FOR_DATA_REPLICA')
      await assertPlatformWriterVerification(tx, ready.problemId, ready.id)
      await writeSlotRows(tx, manifest, path.relative(problemRoot(ready.problemId), final))
      await tx.problem.update({ where: { id: ready.problemId }, data: {
        ...(ready.slot === 'STABLE' ? { judgeConfig: manifest.judgeConfig, ...manifest.problemProjection } : {}),
        testGraphRevision: { increment: 1 },
      } })
      await tx.problemTestSetWriter.update({
        where: { id: ready.id }, data: { status: 'SUCCEEDED', phaseStartedAt: now, finishedAt: now, stagingPath: null, nextCheckAt: now },
      })
      await writerGateFromHead(tx, ready.problemId, ready.slot)
    }, { timeout: 30_000 })
    // 通知/清理是提交后的可重试收尾，不得将已提交 Writer 改 FAILED 或回滚目录。
    await finishCommittedWriter(ready).catch(() => {})
  } catch (error) {
    const current = await prisma.problemTestSetWriter.findUnique({ where: { id: ready.id } }).catch(() => null)
    if (!current || current.applyOperationId !== operationId) return
    if (current.status === 'SUCCEEDED') { await finishCommittedWriter(current).catch(() => {}); return }
    if (current.status !== 'APPLYING' || !current.applyLeaseExpiresAt || current.applyLeaseExpiresAt <= new Date()) return
    try {
      await restoreWriterDirectories(current)
      await prisma.$transaction(async tx => {
        await acquireProblemMutationLock(tx, ready.problemId)
        const retry = (error as Error).message === 'WAITING_FOR_DATA_REPLICA'
        const now = new Date()
        const changed = await tx.problemTestSetWriter.updateMany({
          where: { id: ready.id, status: 'APPLYING', applyOperationId: operationId, applyLeaseExpiresAt: { gt: now } },
          data: retry
            ? { status: 'REPLICATING', phaseStartedAt: now, nextCheckAt: new Date(now.getTime() + WRITER_CHECK_DELAY_MS), applyOperationId: null, applyLeaseExpiresAt: null,
                errorCode: 'WAITING_FOR_DATA_REPLICA', errorMessage: null }
            : { status: 'FAILED', phaseStartedAt: now, finishedAt: now, applyLeaseExpiresAt: null,
                errorCode: error instanceof TestSetSlotFenceConflict ? error.code : 'SLOT_WRITE_FAILED', errorMessage: String((error as Error).message).slice(0, 4000) },
        })
        if (changed.count && !retry) await markWriterReplicasStale(tx, ready.id)
        await writerGateFromHead(tx, ready.problemId, ready.slot)
      })
    } catch {
      // DB 结果未知或补偿失败：保留 opID、备份和关闭的 gate，租约后受控恢复。
    }
  } finally {
    clearInterval(timer)
    await heartbeat
    await invalidateProblemDataStatusProjection(ready.problemId, ready.slot, 'WRITER_SETTLED').catch(() => undefined)
  }
}

export async function processTestSetWriters(filter?: { problemId?: number; slot?: TestSetSlot }) {
  const now = new Date()
  const queued = await prisma.problemTestSetWriter.findMany({
    where: { ...(filter?.problemId ? { problemId: filter.problemId } : {}),
      ...(filter?.slot ? { slot: filter.slot } : {}),
      ...(!filter?.problemId ? { nextCheckAt: { lte: now } } : {}),
      status: { in: ['QUEUED', 'REPLICATING', 'DRAINING'] } },
    orderBy: [{ nextCheckAt: 'asc' }, ...writerOrder], take: 20,
  })
  for (const candidate of queued) {
    try {
      const checked = await withWriterFilesystemLock(candidate.problemId, candidate.slot, async () => {
        let staging: string, manifest: SlotManifest
        try {
          staging = writerStaging(candidate)
          manifest = await readManifest(staging)
          if (manifest.problemId !== candidate.problemId || manifest.slot !== candidate.slot
            || manifest.dataset?.manifestHash !== candidate.datasetManifestHash) throw new Error('SLOT_STAGING_IDENTITY_INVALID')
        } catch (error) {
          await prisma.$transaction(async tx => {
            await acquireProblemMutationLock(tx, candidate.problemId)
            const changed = await tx.problemTestSetWriter.updateMany({
              where: { id: candidate.id, status: { in: ['QUEUED', 'REPLICATING', 'DRAINING'] } },
              data: { status: 'FAILED', phaseStartedAt: new Date(), finishedAt: new Date(),
                errorCode: 'SLOT_STAGING_INVALID', errorMessage: String((error as Error).message).slice(0, 4000) },
            })
            if (changed.count) await markWriterReplicasStale(tx, candidate.id)
            await writerGateFromHead(tx, candidate.problemId, candidate.slot)
          })
          return
        }
        // 计划事务之外只读/预同步；失败局限本题，不得影响后续题目扫描。
        if (replicatedJudgeData()) {
          if (!manifest.dataset) throw new Error('WRITER_DATASET_MANIFEST_MISSING')
          await planDatasetReplicas(manifest.dataset, candidate.id)
        }
        const semantic = await preparePlatformWriterVerification({ id: candidate.id, problemId: candidate.problemId, slot: candidate.slot,
          stagingPath: staging, spec: manifest.spec, judgeConfig: manifest.judgeConfig, datasetManifestHash: candidate.datasetManifestHash })
        if (semantic !== 'ready') {
          await prisma.$transaction(async tx => {
            await acquireProblemMutationLock(tx, candidate.problemId)
            await tx.problemTestSetWriter.updateMany({ where: { id: candidate.id, status: { in: ['QUEUED', 'REPLICATING', 'DRAINING'] } }, data: {
              ...(semantic === 'failed' ? { status: 'FAILED', finishedAt: new Date() } : {}),
              errorCode: semantic === 'failed' ? 'PLATFORM_SEMANTIC_VERIFICATION_FAILED' : 'PLATFORM_SEMANTIC_VERIFICATION_PENDING',
              nextCheckAt: new Date(Date.now() + WRITER_CHECK_DELAY_MS),
            } })
            await writerGateFromHead(tx, candidate.problemId, candidate.slot)
          })
          return
        }
        const ready = await prisma.$transaction(async tx => {
          await acquireProblemMutationLock(tx, candidate.problemId)
          const current = await tx.problemTestSetWriter.findUnique({ where: { id: candidate.id } })
          if (!current || !['QUEUED', 'REPLICATING', 'DRAINING'].includes(current.status)) return null
          const phaseNow = new Date()
          await tx.problemTestSetWriter.update({ where: { id: candidate.id },
            data: { nextCheckAt: new Date(phaseNow.getTime() + WRITER_CHECK_DELAY_MS) } })
          const head = await tx.problemTestSetWriter.findFirst({
            where: { problemId: candidate.problemId, slot: candidate.slot, status: { in: [...ACTIVE_WRITER_STATUSES] } }, orderBy: writerOrder,
          })
          if (!head || head.id !== candidate.id) return null
          const slot = await tx.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: candidate.problemId, slot: candidate.slot } } })
          if (manifest.expectedFencingToken != null && (slot?.fencingToken ?? 0) !== manifest.expectedFencingToken) {
            await tx.problemTestSetWriter.update({ where: { id: candidate.id }, data: {
              status: 'FAILED', phaseStartedAt: phaseNow, finishedAt: phaseNow,
              errorCode: 'TEST_SET_SLOT_FENCE_CONFLICT', errorMessage: '测试数据已变化，排队写入必须重新验证',
            } })
            await markWriterReplicasStale(tx, candidate.id)
            await writerGateFromHead(tx, candidate.problemId, candidate.slot)
            return null
          }
          if (replicatedJudgeData() && !await datasetHasReadyReplica(tx, candidate.problemId, candidate.slot, manifest.dataset!.manifestHash)) {
            await tx.problemTestSetWriter.update({ where: { id: current.id }, data: {
              status: 'REPLICATING', startedAt: current.startedAt ?? phaseNow,
              ...(current.status !== 'REPLICATING' ? { phaseStartedAt: phaseNow } : {}),
            } })
            await writerGateFromHead(tx, candidate.problemId, candidate.slot)
            return null
          }
          await setSlotWriterGate(tx, candidate.problemId, candidate.slot, true)
          if ((slot?.activeReaderCount ?? 0) > 0) {
            await tx.problemTestSetWriter.update({ where: { id: current.id }, data: {
              status: 'DRAINING', startedAt: current.startedAt ?? phaseNow,
              ...(current.status !== 'DRAINING' ? { phaseStartedAt: phaseNow } : {}),
            } })
            return null
          }
          return tx.problemTestSetWriter.update({ where: { id: current.id }, data: {
            status: 'APPLYING', startedAt: current.startedAt ?? phaseNow, phaseStartedAt: phaseNow,
            applyOperationId: crypto.randomUUID(), applyLeaseExpiresAt: new Date(phaseNow.getTime() + APPLY_LEASE_MS),
          } })
        }, { timeout: 15_000 })
        if (ready) await applyReadyWriter(ready)
      })
      if (checked === null) await prisma.problemTestSetWriter.updateMany({
        where: { id: candidate.id, status: { in: ['QUEUED', 'REPLICATING', 'DRAINING'] } },
        data: { nextCheckAt: new Date(Date.now() + WRITER_CHECK_DELAY_MS) },
      })
    } catch (error) {
      // 下次再检查，不把外部复制/DB 暂时故障当作业务写入失败。
      await prisma.problemTestSetWriter.updateMany({
        where: { id: candidate.id, status: { in: ['QUEUED', 'REPLICATING', 'DRAINING'] } },
        data: { nextCheckAt: new Date(Date.now() + WRITER_CHECK_DELAY_MS),
          errorCode: 'WRITER_CHECK_DEFERRED', errorMessage: String((error as Error).message).slice(0, 4000) },
      }).catch(() => {})
    }
  }
}

export function hashTestSetSpec(spec: TestSetSlotSpec) { return stableHash(spec) }

export async function replaceTestSetSlot(params: {
  bootstrapTestcaseIds?: number[]
  problemProjection?: SlotManifest['problemProjection']
  problemId: number
  slot: TestSetSlot
  source: SlotSource
  sourceId?: string | null
  requestedBy?: string | null
  baseConfigText: string | null
  spec: TestSetSlotSpec
  expectedFencingToken?: number | null
}) {
  const writer=await queueSlotWriter(params)
  await processTestSetWriters({problemId:params.problemId,slot:params.slot})
  return prisma.problemTestSetWriter.findUniqueOrThrow({where:{id:writer.id}})
}

export async function loadTestSetSlotSpec(problemId:number,slot:TestSetSlot):Promise<TestSetSlotSpec|null>{
  const row=await prisma.problemTestSetSlot.findUnique({
    where:{problemId_slot:{problemId,slot}},
    include:{Cases:{orderBy:{orderIndex:'asc'}},Subtasks:{orderBy:{orderIndex:'asc'},include:{
      Dependencies:{include:{DependsOn:true}},
      Groups:{orderBy:{orderIndex:'asc'},include:{Cases:{orderBy:{orderIndex:'asc'}}}},
    }}},
  })
  if(!row)return null
  if(row.mode==='acm')return{mode:'acm',cases:row.Cases.map(item=>({
    testcaseId:item.testcaseId,inputName:item.inputName,outputName:item.outputName,inputObjectId:item.inputObjectId,outputObjectId:item.outputObjectId,
    source:item.source,score:item.score,time:item.time,memory:item.memory,
  }))}
  return{mode:'oi',subtasks:row.Subtasks.map(subtask=>({
    id:subtask.subtaskId,score:subtask.score,if:subtask.Dependencies.map(item=>item.DependsOn.subtaskId).sort((a,b)=>a-b),
    groups:subtask.Groups.map(group=>({key:group.key,name:group.name,kind:group.kind as 'official'|'hack_gate',score:group.score,
      type:group.aggregation as 'min'|'max'|'sum',cases:group.Cases.map(item=>({
        testcaseId:item.testcaseId,inputName:item.inputName,outputName:item.outputName,inputObjectId:item.inputObjectId,outputObjectId:item.outputObjectId,
        source:item.source,score:item.score,time:item.time,memory:item.memory,
      }))})),
  }))}
}

export async function ensureInitialTestSetSlots(problemId:number,createdBy?:string|null,options?:{requireEvolving?:boolean;allowEmptyConfig?:boolean}){
  const problem=await prisma.problem.findUnique({where:{id:problemId},select:{judgeConfig:true,dataContributionEnabled:true,ProblemHackConfig:{select:{enabled:true}},TestSetSlots:{select:{slot:true}}}})
  if(!problem)throw new Error('题目不存在')
  const allowEmptyConfig = options?.allowEmptyConfig === true
  const judgeConfig = problem.judgeConfig?.trim()
    ? problem.judgeConfig
    : allowEmptyConfig
      ? yaml.dump({ mode: 'acm', cases: [] }, { lineWidth: -1 })
      : null
  if(!judgeConfig?.trim())throw new Error('题目尚未配置本地评测')
  if(!problem.judgeConfig?.trim() && allowEmptyConfig) {
    await prisma.problem.update({ where: { id: problemId }, data: { judgeConfig } })
  }
  const existing=new Set(problem.TestSetSlots.map(item=>item.slot))
  if(!existing.has('STABLE')){
    const spec=await resolveConfigSpec(problemId,judgeConfig)
    await replaceTestSetSlot({problemId,slot:'STABLE',source:'initial',requestedBy:createdBy,baseConfigText:judgeConfig,spec})
  }
  if((options?.requireEvolving||problem.dataContributionEnabled||problem.ProblemHackConfig?.enabled)&&!existing.has('EVOLVING')){
    const spec=await loadTestSetSlotSpec(problemId,'STABLE')
    const stable=await prisma.problemTestSetSlot.findUnique({where:{problemId_slot:{problemId,slot:'STABLE'}}})
    if(spec&&stable)await replaceTestSetSlot({problemId,slot:'EVOLVING',source:'initial',requestedBy:createdBy,baseConfigText:stable.judgeConfig,spec})
  }
  return prisma.problemTestSetSlot.findMany({where:{problemId},orderBy:{slot:'asc'}})
}

export async function resolveSubmissionTestSet(params:{
  problemId:number
  ownerType:string
  ownerId:string
  useEvolving?:boolean
  slot?:TestSetSlot
  transaction?:Prisma.TransactionClient
  expiresAt?:Date|null
}){
  const execute=async(tx:Prisma.TransactionClient)=>{
    let slot:TestSetSlot=params.slot||(params.useEvolving?'EVOLVING':'STABLE')
    if(slot==='EVOLVING'){
      const exists=await tx.problemTestSetSlot.findUnique({where:{problemId_slot:{problemId:params.problemId,slot}}})
      if(!exists)slot='STABLE'
    }
    return acquireTestSetReaderTx(tx,{problemId:params.problemId,slot,ownerType:params.ownerType,ownerId:params.ownerId,expiresAt:params.expiresAt})
  }
  return params.transaction?execute(params.transaction):prisma.$transaction(execute,{timeout:15_000})
}

export async function getTestSetSlotState(problemId:number){
  const rows = await prisma.problemTestSetSlot.findMany({where:{problemId},select:{
    problemId:true,slot:true,mode:true,source:true,graphHash:true,judgeConfigHash:true,fencingToken:true,writerGateClosed:true,activeReaderCount:true,updatedAt:true,
    _count: { select: { Cases: true, Subtasks: true } },
  },orderBy:{slot:'asc'}})
  return rows.map(({ _count, ...row }) => ({ ...row, caseCount: _count.Cases, subtaskCount: _count.Subtasks }))
}

export async function loadTestSetGraph(problemId:number,slot:TestSetSlot='STABLE'){
  const row=await prisma.problemTestSetSlot.findUnique({where:{problemId_slot:{problemId,slot}},include:{
    Subtasks:{orderBy:{orderIndex:'asc'},include:{Dependencies:{include:{DependsOn:true}},Groups:{orderBy:{orderIndex:'asc'},include:{Cases:{orderBy:{orderIndex:'asc'}}}}}},
  }})
  if(!row||row.mode!=='oi')return null
  return{slot:row.slot,source:row.source,graphHash:row.graphHash,fencingToken:row.fencingToken,updatedAt:row.updatedAt,subtasks:row.Subtasks.map(subtask=>({
    dbId:subtask.id,id:subtask.subtaskId,score:subtask.score,if:subtask.Dependencies.map(dep=>dep.DependsOn.subtaskId).sort((a,b)=>a-b),
    groups:subtask.Groups.map(group=>({id:group.id,key:group.key,name:group.name,kind:group.kind,score:group.score,type:group.aggregation,
      cases:group.Cases.map(link=>({testcaseId:link.testcaseId,input:link.inputName,output:link.outputName,source:link.source,score:link.score,time:link.time,memory:link.memory}))})),
  }))}
}

export function testSetSlotAbsolutePath(problemId:number,slot:{materializedPath:string}){
  const root=problemRoot(problemId),target=path.resolve(root,slot.materializedPath)
  if(target!==root&&!target.startsWith(root+path.sep))throw new Error('Invalid test-set slot path')
  return target
}

/** Validate the immutable local slot before dispatching a submission. */
export async function assertTestSetSlotIntegrity(problemId: number, slot: {
  slot: TestSetSlot
  materializedPath: string
  graphHash: string
  judgeConfigHash: string
  datasetManifestHash: string | null
}) {
  const directory = testSetSlotAbsolutePath(problemId, slot)
  const manifest = JSON.parse(await fs.promises.readFile(path.join(directory, '.slot-manifest.json'), 'utf8')) as Partial<SlotManifest>
  if (manifest.problemId !== problemId || manifest.slot !== slot.slot || manifest.graphHash !== slot.graphHash || manifest.judgeConfigHash !== slot.judgeConfigHash) {
    throw new Error('TEST_SET_SLOT_MANIFEST_MISMATCH')
  }
  if (!manifest.spec || stableHash(manifest.spec) !== slot.graphHash) throw new Error('TEST_SET_SLOT_GRAPH_MISMATCH')
  const spec = manifest.spec as TestSetSlotSpec
  const cases = spec.mode === 'acm' ? (spec.cases || []) : (spec.subtasks || []).flatMap(item => item.groups.flatMap(group => group.cases))
  const objectIds = [...new Set(cases.flatMap(item => [item.inputObjectId, item.outputObjectId]))]
  const objects = await prisma.testdataObject.findMany({ where: { problemId, id: { in: objectIds } }, select: { id: true, sha256: true } })
  if (objects.length !== objectIds.length) throw new Error('TEST_SET_SLOT_OBJECT_MISSING')
  const byId = new Map(objects.map(item => [item.id, item.sha256]))
  for (const item of cases) for (const [name, objectId] of [[item.inputName, item.inputObjectId], [item.outputName, item.outputObjectId]] as const) {
    const content = await fs.promises.readFile(path.join(directory, safeLogicalName(name)))
    if (sha256(content) !== byId.get(objectId)) throw new Error('TEST_SET_SLOT_FILE_HASH_MISMATCH:' + name)
  }
  if (slot.datasetManifestHash && manifest.dataset?.manifestHash !== slot.datasetManifestHash) throw new Error('TEST_SET_SLOT_DATASET_MANIFEST_MISMATCH')
  return true
}

export async function materializeCurrentTestSetSlots(problemId?: number) {
  if (judgeLocalDataMode()) {
    const slots = await prisma.problemTestSetSlot.count({ where: problemId ? { problemId } : undefined })
    return { slots, materialized: 0, skipped: slots }
  }
  const [activeReaders, activeWriters] = await Promise.all([
    prisma.problemTestSetReader.count({ where: { ...(problemId ? { problemId } : {}), status: 'ACTIVE' } }),
    prisma.problemTestSetWriter.count({
      where: { ...(problemId ? { problemId } : {}), status: { in: ['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING'] } },
    }),
  ])
  if (activeReaders || activeWriters) {
    throw new Error('测试槽正在使用或更新，拒绝离线物化')
  }
  const slots = await prisma.problemTestSetSlot.findMany({
    where: problemId ? { problemId } : undefined,
    orderBy: [{ problemId: 'asc' }, { slot: 'asc' }],
  })
  let materialized = 0
  let skipped = 0
  for (const slot of slots) {
    const target = testSetSlotAbsolutePath(slot.problemId, slot)
    const manifestPath = path.join(target, '.slot-manifest.json')
    try {
      const current = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8')) as Partial<SlotManifest>
      if (current.graphHash === slot.graphHash && current.judgeConfigHash === slot.judgeConfigHash && current.slot === slot.slot) {
        skipped++
        continue
      }
    } catch {
      // Missing or stale filesystem materialization is rebuilt below.
    }
    const spec = await loadTestSetSlotSpec(slot.problemId, slot.slot)
    if (!spec) throw new Error(`测试槽不存在：${slot.problemId}/${slot.slot}`)
    const staging = path.join(problemRoot(slot.problemId), '.slot-materialize', `${slot.slot.toLowerCase()}-${crypto.randomUUID()}`)
    const backup = `${target}.materialize-backup-${crypto.randomUUID()}`
    const manifest: SlotManifest = {
      problemId: slot.problemId, slot: slot.slot, source: slot.source as SlotSource, spec,
      judgeConfig: slot.judgeConfig, judgeConfigHash: slot.judgeConfigHash, graphHash: slot.graphHash,
    }
    await materializeSpec(slot.problemId, staging, spec, slot.judgeConfig)
    await writeManifest(staging, manifest)
    try {
      await fs.promises.mkdir(path.dirname(target), { recursive: true })
      await fs.promises.rm(backup, { recursive: true, force: true })
      if (fs.existsSync(target)) await fs.promises.rename(target, backup)
      await fs.promises.rename(staging, target)
      await fs.promises.rm(backup, { recursive: true, force: true })
      materialized++
    } catch (error) {
      await fs.promises.rm(target, { recursive: true, force: true }).catch(() => {})
      if (fs.existsSync(backup)) await fs.promises.rename(backup, target)
      await fs.promises.rm(staging, { recursive: true, force: true }).catch(() => {})
      throw error
    }
  }
  return { slots: slots.length, materialized, skipped }
}

export async function getTestSetWriterSummary(problemId: number, writerId: string) {
  const writer = await prisma.problemTestSetWriter.findFirst({
    where: { id: writerId, problemId },
    select: { id: true, problemId: true, slot: true, sourceType: true, status: true, requestedAt: true, startedAt: true, finishedAt: true, errorCode: true },
  })
  return writer ? { ...writer, errorMessage: null } : null
}

export async function getTestSetWriterByRequest(problemId: number, requestId: string, userId: string) {
  const writer = await prisma.problemTestSetWriter.findFirst({ where: { problemId, sourceId: requestId, requestedBy: userId, sourceType: { in: ['admin_edit', 'initial', 'mode_transition'] } }, orderBy: { requestedAt: 'desc' }, select: { id: true } })
  return writer ? getTestSetWriterSummary(problemId, writer.id) : null
}

export async function listTestSetPromotionJobs(problemId:number, jobId?: string){
  const jobs = await prisma.problemTestSetPromotionJob.findMany({
    where:{problemId, ...(jobId ? { id: Number(jobId) } : {})},orderBy:[{createdAt:'desc'}, {id:'desc'}],take:100,select:{
      id:true,problemId:true,status:true,evolvingGraphHash:true,evolvingFencingToken:true,
      validatorPassed:true,standardPassed:true,acceptedReplayPassed:true,failureReason:true,createdAt:true,startedAt:true,finishedAt:true,
    },
  })
  if (!jobs.length) return []
  const [evaluations, writers] = await Promise.all([
    prisma.qualityEvaluationJob.findMany({ where: { problemId, OR: jobs.map(job => ({ inputSnapshot: { path: ['promotionJobId'], equals: String(job.id) } })) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, inputSnapshot: true, Snapshot: { select: { id: true } } } }),
    prisma.problemTestSetWriter.findMany({ where: { problemId, sourceType: 'promotion', sourceId: { in: jobs.map(job => String(job.id)) } }, orderBy: { requestedAt: 'desc' }, select: { id: true, sourceId: true, status: true } }),
  ])
  return Promise.all(jobs.map(async job => {
    let capturedMode: 'acm' | 'oi' | null = null, capturedCaseCount: number | null = null
    try {
      const capture = JSON.parse(await fs.promises.readFile(path.join(promotionSnapshotDirectory(problemId, String(job.id)), '.promotion-manifest.json'), 'utf8')) as { problemId: number; graphHash: string; fencingToken: number; spec: TestSetSlotSpec }
      if (capture.problemId === problemId && capture.graphHash === job.evolvingGraphHash && capture.fencingToken === job.evolvingFencingToken && stableHash(capture.spec) === capture.graphHash) {
        capturedMode = capture.spec.mode
        const cases = capture.spec.mode === 'acm' ? capture.spec.cases || [] : (capture.spec.subtasks || []).flatMap(item => item.groups.flatMap(group => group.cases))
        capturedCaseCount = new Set(cases.map(item => item.inputObjectId + '\0' + item.outputObjectId)).size
      }
    } catch { /* 捕获不存在或不可读时不使用当前数据冒充历史事实。 */ }
    const evaluation = evaluations.find(item => (item.inputSnapshot as any)?.promotionJobId === String(job.id))
    const writer = writers.find(item => item.sourceId === String(job.id))
    return { ...job, id: String(job.id), capturedMode, capturedCaseCount, qualityJobId: evaluation ? String(evaluation.id) : null, qualitySnapshotId: evaluation?.Snapshot ? String(evaluation.Snapshot.id) : null, writerId: writer?.id || null, writerStatus: writer?.status || null }
  }))
}

async function captureProgramBindings(problemId: number) {
  const programs = await prisma.problemJudgeProgram.findMany({ where: { problemId, status: 'active' }, select: { kind: true, currentVersionId: true } })
  const versions = await prisma.problemJudgeProgramVersion.findMany({ where: { problemId: String(problemId), id: { in: programs.flatMap(item => item.currentVersionId && /^\d+$/.test(item.currentVersionId) ? [Number(item.currentVersionId)] : []) }, lifecycleStatus: 'active', compileStatus: 'passed' }, select: { id: true, sourceSha256: true } })
  const bindings: Record<string, string | null> = {}
  for (const kind of ['standard', 'validator', 'classifier']) {
    const program = programs.find(item => item.kind === kind)
    const version = versions.find(item => item.id === Number(program?.currentVersionId))
    bindings[kind + 'VersionId'] = version?.id == null ? null : String(version.id)
    bindings[`${kind}SourceSha256`] = version?.sourceSha256 ?? null
  }
  return bindings
}

export async function captureEvolvingForPromotion(params:{problemId:number;requestedBy?:string|null;requestId?:string}){
  const captureKey = params.requestId || crypto.randomUUID()
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`promotion:${captureKey}`}, 0))`
    return captureNewEvolvingForPromotion(params, captureKey)
  }, { timeout: 120_000 })
}

async function captureNewEvolvingForPromotion(params:{problemId:number;requestedBy?:string|null}, captureKey:string){
  const acquired=await acquireTestSetReader({problemId:params.problemId,slot:'EVOLVING',ownerType:'PROMOTION_CAPTURE',ownerId:captureKey})
  const snapshot=promotionSnapshotDirectory(params.problemId,captureKey)
  let jobId:number|null=null
  try{
    const spec=await loadTestSetSlotSpec(params.problemId,'EVOLVING')
    if(!spec)throw new Error('Evolving 数据不存在')
    await fs.promises.mkdir(path.dirname(snapshot),{recursive:true})
    await fs.promises.cp(testSetSlotAbsolutePath(params.problemId,acquired.slot),snapshot,{recursive:true,force:true})
    await fs.promises.writeFile(path.join(snapshot,'.promotion-manifest.json'),JSON.stringify({
      problemId:params.problemId,graphHash:acquired.slot.graphHash,fencingToken:acquired.slot.fencingToken,judgeConfig:acquired.slot.judgeConfig,spec,
      programs:await captureProgramBindings(params.problemId),
    }),'utf8')
    const job=await prisma.problemTestSetPromotionJob.create({data:{problemId:params.problemId,status:'captured',evolvingGraphHash:acquired.slot.graphHash,evolvingFencingToken:acquired.slot.fencingToken,requestedBy:params.requestedBy == null ? null : String(params.requestedBy)}})
    jobId=job.id
    const jobSnapshot=promotionSnapshotDirectory(params.problemId,String(job.id))
    await fs.promises.rename(snapshot,jobSnapshot)
    return{jobId:String(job.id),snapshotPath:jobSnapshot,graphHash:acquired.slot.graphHash,fencingToken:acquired.slot.fencingToken}
  }catch(error){
    await fs.promises.rm(snapshot,{recursive:true,force:true}).catch(()=>{})
    if(jobId!==null){
      await fs.promises.rm(promotionSnapshotDirectory(params.problemId,String(jobId)),{recursive:true,force:true}).catch(()=>{})
      await prisma.problemTestSetPromotionJob.delete({where:{id:jobId}}).catch(()=>{})
    }
    throw error
  }finally{
    await releaseTestSetReader(acquired.reader.id)
  }
}

export async function loadPromotionCapture(problemId: number, jobId: string) {
  const job = await prisma.problemTestSetPromotionJob.findFirst({ where: { id: Number(jobId), problemId } })
  if (!job || !['captured', 'validation_failed', 'validated', 'waiting_stable_barrier'].includes(job.status)) throw Object.assign(new Error('正式更新任务不存在或已结束'), { statusCode: 404, code: 'PROMOTION_NOT_FOUND' })
  const directory = promotionSnapshotDirectory(problemId, jobId)
  const captured = JSON.parse(await fs.promises.readFile(path.join(directory, '.promotion-manifest.json'), 'utf8')) as { problemId: number; graphHash: string; fencingToken: number; judgeConfig: string; spec: TestSetSlotSpec; programs: Record<string, string | null> }
  if (captured.problemId !== problemId || captured.graphHash !== job.evolvingGraphHash || captured.fencingToken !== job.evolvingFencingToken || stableHash(captured.spec) !== captured.graphHash) throw Object.assign(new Error('正式更新数据快照校验失败'), { statusCode: 409, code: 'PROMOTION_CAPTURE_INVALID' })
  return { job, ...captured, materializedPath: path.relative(problemRoot(problemId), directory) }
}

export async function promoteCapturedEvolving(params:{
  jobId:string
  validationReport:Prisma.InputJsonValue
  validatorPassed:boolean
  standardPassed:boolean
  acceptedReplayPassed:boolean
  knownWrongReplaySummary?:Prisma.InputJsonValue
  requestedBy?:string|null
}){
  const job=await prisma.problemTestSetPromotionJob.findUnique({where:{id:Number(params.jobId)}})
  if(!job)throw new Error('Promotion 任务不存在')
  if(job.status==='succeeded'){
    const writer=await prisma.problemTestSetWriter.findFirst({where:{problemId:job.problemId,slot:'STABLE',sourceType:'promotion',sourceId:String(job.id)},orderBy:{requestedAt:'desc'}})
    if(!writer)throw new Error('Promotion 已完成但缺少写入记录')
    return writer
  }
  if(!['captured','validation_failed'].includes(job.status))throw new Error('Promotion 任务当前不可验证')
  if(!params.validatorPassed||!params.standardPassed||!params.acceptedReplayPassed){
    await prisma.problemTestSetPromotionJob.update({where:{id:job.id},data:{
      status:'validation_failed',validationReport:params.validationReport,
      validatorPassed:params.validatorPassed,standardPassed:params.standardPassed,acceptedReplayPassed:params.acceptedReplayPassed,
      knownWrongReplaySummary:params.knownWrongReplaySummary,failureReason:'Promotion 必需验证未全部通过',startedAt:job.startedAt||new Date(),finishedAt:new Date(),
    }})
    throw new Error('Promotion 必需验证未全部通过')
  }
  const snapshot=promotionSnapshotDirectory(job.problemId,String(job.id))
  const captured=JSON.parse(await fs.promises.readFile(path.join(snapshot,'.promotion-manifest.json'),'utf8')) as {graphHash:string;fencingToken:number;judgeConfig:string;spec:TestSetSlotSpec}
  if(captured.graphHash!==job.evolvingGraphHash||captured.fencingToken!==job.evolvingFencingToken)throw new Error('Promotion 临时快照校验失败')
  await prisma.problemTestSetPromotionJob.update({where:{id:job.id},data:{
    status:'validated',validationReport:params.validationReport,validatorPassed:true,standardPassed:true,acceptedReplayPassed:true,
    knownWrongReplaySummary:params.knownWrongReplaySummary,startedAt:job.startedAt||new Date(),finishedAt:null,failureReason:null,
  }})
  const writer=await replaceTestSetSlot({problemId:job.problemId,slot:'STABLE',source:'promotion',sourceId:String(job.id),requestedBy:params.requestedBy||job.requestedBy,baseConfigText:captured.judgeConfig,spec:captured.spec})
  await prisma.problemTestSetPromotionJob.update({where:{id:job.id},data:{status:writer.status==='SUCCEEDED'?'succeeded':'waiting_stable_barrier',finishedAt:writer.status==='SUCCEEDED'?new Date():null}})
  if(writer.status==='SUCCEEDED'){
    await fs.promises.rm(snapshot,{recursive:true,force:true}).catch(()=>{})
    await settleProblemPendingContributions(job.problemId).catch(()=>{})
  }
  return writer
}

export async function promoteCapturedEvolvingFromQuality(params:{problemId:number;jobId:string;qualitySnapshotId:string;requestedBy:string}){
  const job=await prisma.problemTestSetPromotionJob.findFirst({where:{id:Number(params.jobId),problemId:params.problemId}})
  if(!job)throw Object.assign(new Error('正式更新任务不存在'),{statusCode:404,code:'PROMOTION_NOT_FOUND'})
  if (['succeeded', 'waiting_stable_barrier', 'validated'].includes(job.status)) {
    const report = job.validationReport as any
    if (report?.qualitySnapshotId !== params.qualitySnapshotId) throw new Error('本次更新已使用其他质量证据，不能重复发起')
    const writer = await prisma.problemTestSetWriter.findFirst({ where: { problemId: job.problemId, slot: 'STABLE', sourceType: 'promotion', sourceId: String(job.id) }, orderBy: { requestedAt: 'desc' } })
    if (writer) return writer
    throw new Error('正式更新正在确认，请稍后读取原任务')
  }
  const snapshot=await prisma.testSetQualitySnapshot.findFirst({where:{
    id:Number(params.qualitySnapshotId),problemId:job.problemId,slot:'EVOLVING',graphHash:job.evolvingGraphHash,qualityStatus:'READY',
  },include:{EvaluationJob:true}})
  if(!snapshot)throw new Error('没有与该演进数据匹配的质量验证')
  const captured = JSON.parse(await fs.promises.readFile(path.join(promotionSnapshotDirectory(job.problemId,String(job.id)),'.promotion-manifest.json'),'utf8'))
  const evaluation = snapshot.EvaluationJob
  const input = evaluation.inputSnapshot as any
  if (evaluation.problemId !== job.problemId || evaluation.status !== 'SUCCEEDED' || evaluation.verificationStatus !== 'complete' || (evaluation.verificationReport as any)?.outcome !== 'passed'
    || Number(input?.problemId) !== Number(job.problemId) || String(input?.promotionJobId) !== String(job.id) || input?.testSet?.slot !== 'EVOLVING'
    || input?.testSet?.graphHash !== job.evolvingGraphHash || input?.testSet?.fencingToken !== job.evolvingFencingToken
    || evaluation.judgeConfigHash !== sha256(captured.judgeConfig) || input?.testSet?.judgeConfigHash !== evaluation.judgeConfigHash
    || !captured.programs || Object.entries(captured.programs).some(([key,value]) => (input?.programs?.[key] ?? null) !== value)) {
    throw new Error('本次更新的数据、配置或程序与质量证据不一致，请重新检查')
  }
  const config = yaml.load(captured.judgeConfig) as Record<string, any>
  const kind = String(config.checker_type ?? config.checkerType ?? 'default').toLowerCase()
  const configuredName = typeof config.checker === 'string' ? config.checker : config.checker?.file
  let asset: { fileName: string; sha256: string; size: number } | null = null
  if (configuredName) {
    const fileName = safeLogicalName(configuredName)
    const bytes = await fs.promises.readFile(path.join(promotionSnapshotDirectory(job.problemId,String(job.id)),fileName))
    asset = { fileName, sha256: sha256(bytes), size: bytes.length }
  }
  const checkerHash = hashQualityEvidence({ kind, config: config.checker ?? null, asset })
  if ((!['default', 'strict'].includes(kind) && !asset) || !input?.checker
    || input.checker.kind !== kind || input.checker.hash !== checkerHash || evaluation.checkerHash !== checkerHash
    || hashQualityEvidence(input.checker.asset ?? null) !== hashQualityEvidence(asset)) {
    throw new Error('本次更新的答案检查程序与质量证据不一致')
  }
  const evidence=(snapshot.evidence&&typeof snapshot.evidence==='object'&&!Array.isArray(snapshot.evidence)?snapshot.evidence:{}) as Record<string,any>
  const gates=(evidence.gates&&typeof evidence.gates==='object'?evidence.gates:{}) as Record<string,any>
  const validatorPassed=gates.validatorReady===true
  const standardPassed=gates.standardReady===true&&gates.checkerReady===true
  const acceptedReplayPassed=gates.acceptedReplayPassed===true
  return promoteCapturedEvolving({
    jobId:String(job.id),requestedBy:params.requestedBy,validatorPassed,standardPassed,acceptedReplayPassed,
    validationReport:{qualitySnapshotId:String(snapshot.id),qualityStatus:snapshot.qualityStatus,overallScore:snapshot.overallScore,gates} as Prisma.InputJsonValue,
    knownWrongReplaySummary:{evaluationCoverage:snapshot.evaluationCoverage,holdoutCoverage:snapshot.holdoutCoverage} as Prisma.InputJsonValue,
  })
}

export async function reconcilePromotionWriters() {
  const jobs=await prisma.problemTestSetPromotionJob.findMany({where:{status:'waiting_stable_barrier'},orderBy:{createdAt:'asc'},take:100})
  let succeeded=0,failed=0
  for(const job of jobs){
    const writer=await prisma.problemTestSetWriter.findFirst({where:{problemId:job.problemId,slot:'STABLE',sourceType:'promotion',sourceId:String(job.id)},orderBy:{requestedAt:'desc'}})
    if(writer?.status==='SUCCEEDED'){
      await prisma.problemTestSetPromotionJob.updateMany({where:{id:job.id,status:'waiting_stable_barrier'},data:{status:'succeeded',finishedAt:new Date(),failureReason:null}})
      await fs.promises.rm(promotionSnapshotDirectory(job.problemId,String(job.id)),{recursive:true,force:true}).catch(()=>{})
      await settleProblemPendingContributions(job.problemId).catch(()=>{})
      succeeded++
    }else if(writer?.status==='FAILED'||writer?.status==='CANCELLED'){
      await prisma.problemTestSetPromotionJob.updateMany({where:{id:job.id,status:'waiting_stable_barrier'},data:{status:'failed',finishedAt:new Date(),failureReason:writer.errorMessage||writer.errorCode||'Stable 写入失败'}})
      await fs.promises.rm(promotionSnapshotDirectory(job.problemId,String(job.id)),{recursive:true,force:true}).catch(()=>{})
      failed++
    }
  }
  return{scanned:jobs.length,succeeded,failed}
}

export async function transitionJudgeMode(params:{problemId:number;targetMode:'acm'|'oi';slot?:TestSetSlot;expectedFencingToken:number;updatedBy:string;requestId?:string}){
  const slot=params.slot||'STABLE'
  const currentRow=await prisma.problemTestSetSlot.findUnique({where:{problemId_slot:{problemId:params.problemId,slot}}})
  if(!currentRow)throw new Error('题目尚无测试数据')
  if(currentRow.fencingToken!==params.expectedFencingToken)throw new TestSetSlotFenceConflict()
  if(currentRow.mode===params.targetMode)throw Object.assign(new Error('当前数据已是目标赛制，请重新读取后核对'),{statusCode:409,code:'JUDGE_MODE_ALREADY_APPLIED'})
  const current=await loadTestSetSlotSpec(params.problemId,slot)
  if(!current)throw new Error('当前测试数据不存在')
  let spec:TestSetSlotSpec
  if(params.targetMode==='oi'){
    const cases=current.mode==='acm'?current.cases||[]:[]
    if(!cases.length)throw new Error('ACM 数据没有可转换的测试点')
    spec={mode:'oi',subtasks:[{id:1,score:100,if:[],groups:[
      {key:'official-1',name:'官方测试组',kind:'official',score:100,type:'min',cases},
      {key:'hack-gate',name:'Hack 得分门槛',kind:'hack_gate',score:0,type:'min',cases:[]},
    ]}]}
  }else{
    const unique=new Map<string,SlotCaseSpec>()
    for(const item of (current.subtasks||[]).flatMap(subtask=>subtask.groups.flatMap(group=>group.cases)))unique.set(item.inputObjectId+'\0'+item.outputObjectId,item)
    const cases=[...unique.values()]
    if(!cases.length)throw new Error('OI 数据没有可转换的测试点')
    spec={mode:'acm',cases}
  }
  return replaceTestSetSlot({problemId:params.problemId,slot,source:'mode_transition',sourceId:params.requestId,requestedBy:params.updatedBy,baseConfigText:currentRow.judgeConfig,spec,expectedFencingToken:params.expectedFencingToken})
}
