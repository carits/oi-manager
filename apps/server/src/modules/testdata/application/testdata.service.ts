import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { testdataFileRole } from '@oi-manager/contracts'
import yaml from 'js-yaml'
import { replaceTestSetSlot, resolveConfigSpec, TestSetSlotConflict } from '../../problem/problem.testset-slot.service'
import { canModifyProblem, canViewProblem } from '../../problem/problem.access'
import { upsertTestdataObjectRecord } from './testdata-domain.service'
import { prisma } from '../../../prisma'
import { getTestdataBlobStore, problemBlobKey } from '../../storage/blob-store'
import { judgeLocalDataMode } from '../../judge/application/judge-data-replica.service'
import {
  autoDetectTestdataPairs,
  assignNumericTestdataNames,
  copyTestdataBackup,
  moveTestdataToBackup,
  naturalSortTestdata,
  promoteStagedTestdata,
  removeTestdataFile,
  restoreTestdataBackup,
  testdataFileExists,
  testdataFilePath,
  unmatchedTestdataFiles,
  type StagedTestdataFile,
} from '../testdata-storage'

type AuthUser = NonNullable<Express.Request['user']>

export class TestdataApplicationError extends Error {
  constructor(
    public readonly statusCode: number,
    message = 'Testdata operation failed',
    public readonly code?: string,
    public readonly data?: unknown,
  ) { super(message) }
}

function fail(statusCode: number, message = 'Testdata operation failed', code?: string, data?: unknown): never {
  throw new TestdataApplicationError(statusCode, message, code, data)
}

function testdataContentKey(filename: string, sha256: string) {
  return `${testdataFileRole(filename) || path.extname(filename).toLowerCase()}:${sha256}`
}

/**
 * 普通本地上传和固定评测机上传必须落到同一套对象索引。
 *
 * 固定评测机路径只登记 judge-local 元数据；普通上传路径则把已经发布到
 * TESTDATA_DIR 的字节复制到题目级对象存储后再登记对象。这样 TestdataFile、
 * ProblemTestcase 和 TestdataObject 不会因为入口不同而出现半套记录。
 */
async function persistLocalTestdataObject(
  tx: any,
  problemId: number,
  file: { filename: string; size: number; sha256: string },
) {
  const storageKey = `objects/${file.sha256}`
  const content = fs.readFileSync(testdataFilePath(String(problemId), file.filename))
  await getTestdataBlobStore().put(problemBlobKey(String(problemId), storageKey), content, { ifAbsent: true })
  return upsertTestdataObjectRecord(tx, problemId, file.sha256, file.size, storageKey)
}

async function lockProblem(tx: any, problemId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(CAST(${problemId} AS text), 0)) IS NULL AS locked`
}

export async function authorizeTestdata(user: AuthUser, problemId: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const problem = await prisma.problem.findUnique({ where: { id: numericProblemId } })
  if (!problem || !canViewProblem(user, problem)) fail(404)
  if (!canModifyProblem(user, problem)) fail(403)
  return problem
}

export async function listTestdata(problemId: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const [files, flatCases, groupedCases, testcases] = await Promise.all([
    prisma.testdataFile.findMany({ where: { problemId: numericProblemId }, orderBy: { filename: 'asc' } }),
    prisma.problemTestSetSlotCase.findMany({ where: { problemId: numericProblemId } }),
    prisma.problemTestSetSlotGroupCase.findMany({ where: { problemId: numericProblemId } }),
    prisma.problemTestcase.findMany({ where: { problemId: numericProblemId } }),
  ])
  const objectIds = [...new Set([...flatCases, ...groupedCases].flatMap(item => [item.inputObjectId, item.outputObjectId]))]
  const objects = await prisma.testdataObject.findMany({ where: { id: { in: objectIds } }, select: { id: true, sha256: true } })
  const objectSha = new Map(objects.map(item => [item.id, item.sha256]))
  const currentCases = [...flatCases, ...groupedCases]
  const testcaseSourceByPair = new Map(testcases.map(item => [
    `${item.inputFileId}\0${item.outputFileId}`,
    item.source === 'sample' ? 'sample' : item.source === 'hack' ? 'hack' : 'official',
  ] as const))
  const detectedPairs = autoDetectTestdataPairs(files.map(file => file.filename)).map(pair => {
    const input = files.find(file => file.filename === pair.input)
    const output = files.find(file => file.filename === pair.output)
    const source = input && output ? testcaseSourceByPair.get(`${input.id}\0${output.id}`) || 'official' : 'official'
    return { ...pair, source }
  })
  return {
    files: naturalSortTestdata(files).map(file => {
      const references = testcases.filter(item => item.inputFileId === file.id || item.outputFileId === file.id)
      const uses = currentCases.filter(item => item.inputName === file.filename
        ? objectSha.get(item.inputObjectId) === file.sha256
        : item.outputName === file.filename && objectSha.get(item.outputObjectId) === file.sha256)
      return {
        id: String(file.id), filename: file.filename, size: file.size, md5: file.md5,
        sha256: file.sha256, uploadedAt: file.uploadedAt,
        usedIn: [...new Set(uses.map(item => item.slot))],
        isProtected: references.some(item => item.isProtected || Boolean(item.protectedUntil && item.protectedUntil > new Date())),
        source: references.some(item => item.source === 'sample') ? 'sample' : references.some(item => item.source === 'hack') ? 'hack' : 'official',
      }
    }),
    pairs: detectedPairs,
    samples: detectedPairs.filter(pair => pair.source === 'sample'),
  }
}

export async function applyTestdataSelection(user: AuthUser, problemId: string, input: { requestId?: string; slot: 'STABLE' | 'EVOLVING'; expectedFencingToken: number; pairs: Array<{ inputFileId: string; outputFileId: string }> }) {
  const problem = await authorizeTestdata(user, problemId)
  const numericProblemId = Number(problemId)
  if (!problem.judgeConfig) fail(409, '请先应用评测配置，再选择测试点', 'LOCAL_JUDGE_NOT_CONFIGURED')
  const slot = input.slot
  const current = await prisma.problemTestSetSlot.findUnique({ where: { problemId_slot: { problemId: numericProblemId, slot } } })
  if (!current) fail(409, '请先应用评测配置，再选择测试点', 'TEST_SET_SLOT_REQUIRED')
  if (current.mode !== 'acm') fail(409, 'OI 题请在子任务评分组中安排测试点', 'OI_GROUP_REQUIRED')
  if (current.fencingToken !== input.expectedFencingToken) fail(409, '评测数据已变化，当前选择仍保留，请核对后重新加载', 'TEST_SET_SLOT_STALE')
  const sampleCases = await prisma.problemTestcase.findMany({
    where: { problemId: numericProblemId, source: 'sample', enabled: true },
    include: { InputFile: true, OutputFile: true },
    orderBy: { orderIndex: 'asc' },
  })
  const ids = [...new Set([
    ...input.pairs.flatMap(pair => [Number(pair.inputFileId), Number(pair.outputFileId)]),
    ...sampleCases.flatMap(pair => [pair.inputFileId, pair.outputFileId]),
  ])]
  if (ids.some(id => !Number.isSafeInteger(id))) fail(404, '所选数据不存在或不属于此题', 'TESTDATA_NOT_FOUND')
  const files = await prisma.testdataFile.findMany({ where: { problemId: numericProblemId, id: { in: ids } } })
  if (files.length !== ids.length) fail(404, '所选数据不存在或不属于此题', 'TESTDATA_NOT_FOUND')
  const byId = new Map(files.map(file => [file.id, file]))
  const seen = new Set<string>()
  const cases: Array<{ input: string; output: string; source: 'official' | 'sample' }> = input.pairs.map(pair => {
    const inputFileId = Number(pair.inputFileId)
    const outputFileId = Number(pair.outputFileId)
    const source = byId.get(inputFileId)!
    const answer = byId.get(outputFileId)!
    if (source.id === answer.id || testdataFileRole(source.filename) !== 'input' || testdataFileRole(answer.filename) !== 'output') fail(422, '每个测试点必须包含输入与答案文件', 'INVALID_TESTDATA_PAIR')
    const key = inputFileId + ':' + outputFileId
    if (seen.has(key)) fail(422, '同一测试点不能重复安排', 'DUPLICATE_TESTCASE')
    seen.add(key)
    return { input: source.filename, output: answer.filename, source: 'official' as const }
  })
  // Samples are always part of the active ACM run, but are explicitly marked so
  // the judge/result projection can keep them out of the scored data set.
  const selectedKeys = new Set(cases.map(pair => `${pair.input}\0${pair.output}`))
  for (const sample of sampleCases) {
    const key = `${sample.InputFile.filename}\0${sample.OutputFile.filename}`
    if (!selectedKeys.has(key)) cases.push({ input: sample.InputFile.filename, output: sample.OutputFile.filename, source: 'sample' as const })
  }
  const protectedCases = await prisma.problemTestSetSlotCase.findMany({ where: { problemId: numericProblemId, slot, Testcase: { OR: [{ isProtected: true }, { protectedUntil: { gt: new Date() } }] } } })
  if (protectedCases.some(item => !cases.some(pair => pair.input === item.inputName && pair.output === item.outputName))) fail(409, '当前数据包含受保护测试点，不能从评测中移除', 'TESTDATA_PROTECTED')
  try {
    const config = yaml.load(current.judgeConfig) as Record<string, unknown>
    const spec = await resolveConfigSpec(numericProblemId, yaml.dump({ ...config, mode: 'acm', cases }))
    return await replaceTestSetSlot({ problemId: numericProblemId, slot, source: 'admin_edit', sourceId: input.requestId, requestedBy: String(user.userId), expectedFencingToken: input.expectedFencingToken, baseConfigText: current.judgeConfig, spec })
  } catch (error) {
    if (error instanceof TestSetSlotConflict) fail(409, '评测数据已变化，请核对后重新应用', 'TEST_SET_SLOT_STALE')
    throw error
  }
}


export async function recordJudgeLocalTestdata(
  problemId: string,
  files: Array<{ filename: string; size: number; sha256: string }>,
  _replace: boolean,
  source: 'official' | 'sample' = 'official',
  reservedFileId?: number,
) {
  if (!files.length) fail(400, 'Testdata operation failed', 'TESTDATA_EMPTY')
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  return prisma.$transaction(async tx => {
    await lockProblem(tx, problemId)
    const operationRequestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, files, replace: _replace, source, reservedFileId: reservedFileId ?? null })).digest('hex')
    const home = await tx.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { homeEpoch: true } })
    await tx.testdataOperation.upsert({
      where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash } },
      update: { state: 'VERIFYING', errorCode: null },
      create: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash, source: 'judge-local-upload', homeEpoch: home?.homeEpoch, state: 'VERIFYING', metadata: { files: files.map(file => ({ filename: file.filename, sha256: file.sha256, size: file.size })) } },
    })
    const existing = await tx.testdataFile.findMany({ where: { problemId: numericProblemId } })
    const numbered = reservedFileId
      ? files
      : assignNumericTestdataNames(files, existing.map(file => file.filename))
    const byName = new Map(existing.map(file => [file.filename.toLowerCase(), file]))
    const uploaded: Array<{ id: number; filename: string; size: number; sha256: string; status: string }> = []
    for (const file of numbered) {
      if (!/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0) fail(422, 'Testdata metadata invalid', 'TESTDATA_METADATA_INVALID')
      const duplicate = existing.find(item => item.id !== reservedFileId && item.sha256 === file.sha256 && testdataContentKey(item.filename, item.sha256) === testdataContentKey(file.filename, file.sha256))
      if (duplicate) {
        if (reservedFileId) await tx.testdataFile.delete({ where: { id: reservedFileId } })
        uploaded.push({ id: duplicate.id, filename: duplicate.filename, size: duplicate.size, sha256: duplicate.sha256!, status: 'duplicate' })
        continue
      }
      const current = reservedFileId ? existing.find(item => item.id === reservedFileId) : byName.get(file.filename.toLowerCase())
      if (reservedFileId && (!current || current.filename !== file.filename)) fail(409, 'Testdata reservation expired', 'TESTDATA_RESERVATION_EXPIRED')
      if (current) {
        await tx.testdataFile.update({
          where: { id: current.id },
          data: { filename: file.filename, size: file.size, md5: null, sha256: file.sha256, uploadedAt: new Date() },
        })
        await tx.problemTestcase.updateMany({ where: { inputFileId: current.id }, data: { inputSha256: file.sha256 } })
        await tx.problemTestcase.updateMany({ where: { outputFileId: current.id }, data: { outputSha256: file.sha256 } })
        uploaded.push({ id: current.id, filename: file.filename, size: file.size, sha256: file.sha256, status: 'updated' })
      } else {
        const record = await tx.testdataFile.create({
          data: { problemId: numericProblemId, filename: file.filename, size: file.size, md5: null, sha256: file.sha256 },
        })
        uploaded.push({ id: record.id, filename: file.filename, size: file.size, sha256: file.sha256, status: 'created' })
      }
      await upsertTestdataObjectRecord(tx, numericProblemId, file.sha256, file.size, 'judge-local/' + file.sha256)
    }
    const currentFiles = await tx.testdataFile.findMany({ where: { problemId: numericProblemId }, orderBy: { filename: 'asc' } })
    const currentByName = new Map(currentFiles.map(file => [file.filename, file]))
    const maxOrder = await tx.problemTestcase.aggregate({ where: { problemId: numericProblemId }, _max: { orderIndex: true } })
    let nextOrder = (maxOrder._max?.orderIndex ?? -1) + 1
    const uploadedNames = new Set(numbered.map(file => file.filename))
    for (const pair of autoDetectTestdataPairs(currentFiles.map(file => file.filename))) {
      const input = currentByName.get(pair.input)!, output = currentByName.get(pair.output)!
      const inputObject = await tx.testdataObject.findUnique({ where: { problemId_sha256: { problemId: numericProblemId, sha256: input.sha256! } } })
      const outputObject = await tx.testdataObject.findUnique({ where: { problemId_sha256: { problemId: numericProblemId, sha256: output.sha256! } } })
      if (!inputObject || !outputObject) continue
      const pairIsInUpload = uploadedNames.has(pair.input) || uploadedNames.has(pair.output)
      await tx.problemTestcase.upsert({
        where: { problemId_inputFileId_outputFileId: { problemId: numericProblemId, inputFileId: input.id, outputFileId: output.id } },
        update: { enabled: true, ...(pairIsInUpload ? { source } : {}), inputSha256: input.sha256, outputSha256: output.sha256 },
        create: { problemId: numericProblemId, inputFileId: input.id, outputFileId: output.id, source: pairIsInUpload ? source : 'official', inputSha256: input.sha256, outputSha256: output.sha256, orderIndex: nextOrder++ },
      })
    }
    // A single-file upload only proves that the Judge accepted that file. It
    // does not prove that the current Home contains the complete inventory.
    // The authenticated home_inventory snapshot is the only transition to
    // READY; keep the Home explicitly in VERIFYING until that arrives.
    await tx.problemJudgeHome.updateMany({
      where: { problemId: numericProblemId },
      data: { dataStatus: 'VERIFYING', dataState: 'VERIFYING', dataErrorCode: null, dataVerifiedAt: null, currentInventorySnapshotId: null, dataRevision: { increment: 1n } },
    })
    return uploaded
  })
}

/** Reserve the next numeric name before streaming bytes to a fixed judge node. */
export async function reserveNumericTestdataFile(problemId: string, requestedFilename: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  return prisma.$transaction(async tx => {
    await lockProblem(tx, problemId)
    const existing = await tx.testdataFile.findMany({ where: { problemId: numericProblemId } })
    const [numbered] = assignNumericTestdataNames([{ filename: requestedFilename }], existing.map(file => file.filename))
    const record = await tx.testdataFile.create({ data: { problemId: numericProblemId, filename: numbered.filename, size: 0, sha256: null } })
    return { id: record.id, filename: record.filename }
  })
}

export async function releaseReservedNumericTestdataFile(problemId: string, fileId: number) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(fileId)) return
  await prisma.$transaction(async tx => {
    await lockProblem(tx, problemId)
    const file = await tx.testdataFile.findUnique({ where: { id: fileId } })
    if (!file || file.problemId !== numericProblemId || file.sha256) return
    const references = await tx.problemTestcase.count({ where: { problemId: numericProblemId, OR: [{ inputFileId: file.id }, { outputFileId: file.id }] } })
    if (!references) await tx.testdataFile.delete({ where: { id: file.id } })
  })
}

export async function uploadTestdata(
  problemId: string,
  staged: StagedTestdataFile[],
  _replace: boolean,
  stagingDir: string,
  source: 'official' | 'sample' = 'official',
) {
  if (!staged.length) fail(400)
  const rollback: Array<{ promotedFilename: string; originalFilename: string; backup: string | null }> = []
  try {
    return await prisma.$transaction(async tx => {
      await lockProblem(tx, problemId)
      const numericProblemId = Number(problemId)
      if (!Number.isSafeInteger(numericProblemId)) fail(404)
      const operationRequestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, files: staged.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256 })), replace: _replace, source })).digest('hex')
      const home = await tx.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { homeEpoch: true } })
      await tx.testdataOperation.upsert({
        where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash } },
        update: { state: 'REQUESTED', errorCode: null },
        create: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash, source: 'local-upload', homeEpoch: home?.homeEpoch, state: 'REQUESTED', metadata: { files: staged.map(file => ({ filename: file.filename, sha256: file.sha256, size: file.size })) } },
      })
      const existing = await tx.testdataFile.findMany({ where: { problemId: numericProblemId } })
      const existingCases = await tx.problemTestcase.findMany({
        where: { problemId: numericProblemId },
        select: {
          inputSha256: true, outputSha256: true,
          InputFile: { select: { id: true, filename: true, size: true, sha256: true } },
          OutputFile: { select: { id: true, filename: true, size: true, sha256: true } },
        },
      })
      const existingPairFiles = new Map<string, [{ id: number; filename: string; size: number; sha256: string | null }, { id: number; filename: string; size: number; sha256: string | null }]>()
      for (const item of existingCases) {
        const inputSha256 = item.inputSha256 || item.InputFile.sha256
        const outputSha256 = item.outputSha256 || item.OutputFile.sha256
        if (inputSha256 && outputSha256) existingPairFiles.set(`${inputSha256}:${outputSha256}`, [item.InputFile, item.OutputFile])
      }
      const existingContentFiles = new Map(existing.filter(file => file.sha256).map(file => [testdataContentKey(file.filename, file.sha256!), file]))
      const stagedByName = new Map(staged.map(file => [file.filename, file]))
      const stagedPairs = autoDetectTestdataPairs(staged.map(file => file.filename))
      const skipNames = new Set<string>()
      const duplicateResults: Array<{ id: number; filename: string; size: number; sha256: string; status: string }> = []
      const pairedNames = new Set(stagedPairs.flatMap(pair => [pair.input, pair.output]))
      const seenPairHashes = new Set<string>()
      for (const pair of stagedPairs) {
        const input = stagedByName.get(pair.input)!, output = stagedByName.get(pair.output)!
        const pairHash = `${input.sha256}:${output.sha256}`
        if (seenPairHashes.has(pairHash)) {
          skipNames.add(pair.input); skipNames.add(pair.output)
          continue
        }
        seenPairHashes.add(pairHash)
        const existingPair = existingPairFiles.get(pairHash)
        if (existingPair) {
          skipNames.add(pair.input); skipNames.add(pair.output)
          duplicateResults.push(
            { id: existingPair[0].id, filename: existingPair[0].filename, size: existingPair[0].size, sha256: existingPair[0].sha256!, status: 'duplicate' },
            { id: existingPair[1].id, filename: existingPair[1].filename, size: existingPair[1].size, sha256: existingPair[1].sha256!, status: 'duplicate' },
          )
        }
      }
      const seenStandaloneHashes = new Set<string>()
      for (const file of staged) {
        if (skipNames.has(file.filename) || pairedNames.has(file.filename)) continue
        const key = testdataContentKey(file.filename, file.sha256)
        if (seenStandaloneHashes.has(key)) { skipNames.add(file.filename); continue }
        seenStandaloneHashes.add(key)
        const existingFile = existingContentFiles.get(key)
        if (existingFile) {
          skipNames.add(file.filename)
          duplicateResults.push({ id: existingFile.id, filename: existingFile.filename, size: existingFile.size, sha256: existingFile.sha256!, status: 'duplicate' })
        }
      }
      const numbered = assignNumericTestdataNames(staged.filter(file => !skipNames.has(file.filename)), existing.map(file => file.filename))
      if (judgeLocalDataMode()) {
        const physicalConflicts = numbered.filter(file => testdataFileExists(problemId, file.filename))
        if (physicalConflicts.length) {
          fail(409, '目标测试数据文件已存在，为避免覆盖已拒绝本次上传', 'TESTDATA_STORAGE_CONFLICT', {
            filenames: physicalConflicts.map(file => file.filename),
          })
        }
      }
      const uploaded: Array<{ id: number; filename: string; size: number; sha256: string; status: string }> = []
      for (const file of numbered) {
        rollback.push({ promotedFilename: file.filename, originalFilename: file.filename, backup: null })
        promoteStagedTestdata(problemId, file)
        const record = await tx.testdataFile.create({ data: { problemId: numericProblemId, filename: file.filename, size: file.size, md5: null, sha256: file.sha256 } })
        await persistLocalTestdataObject(tx, numericProblemId, file)
        uploaded.push({ id: record.id, filename: file.filename, size: file.size, sha256: file.sha256, status: 'created' })
      }
      // 唯一同名配对随上传进入测试点池；评分组和正式数据仍由管理者明确应用。
      const currentFiles = await tx.testdataFile.findMany({ where: { problemId: numericProblemId }, orderBy: { filename: 'asc' } })
      const currentByName = new Map(currentFiles.map(file => [file.filename, file]))
      const maxOrder = await tx.problemTestcase.aggregate({ where: { problemId: numericProblemId }, _max: { orderIndex: true } })
      let nextOrder = (maxOrder._max?.orderIndex ?? -1) + 1
      const uploadedNames = new Set(numbered.map(file => file.filename))
      for (const pair of autoDetectTestdataPairs(currentFiles.map(file => file.filename))) {
        const input = currentByName.get(pair.input)!, output = currentByName.get(pair.output)!
        const pairIsInUpload = uploadedNames.has(pair.input) || uploadedNames.has(pair.output)
        await tx.problemTestcase.upsert({
          where: { problemId_inputFileId_outputFileId: { problemId: numericProblemId, inputFileId: input.id, outputFileId: output.id } },
          update: pairIsInUpload ? { source } : {},
          create: { problemId: numericProblemId, inputFileId: input.id, outputFileId: output.id, source: pairIsInUpload ? source : 'official', inputSha256: input.sha256, outputSha256: output.sha256, orderIndex: nextOrder++ },
        })
      }
      await tx.testdataOperation.updateMany({ where: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash }, data: { state: judgeLocalDataMode() ? 'VERIFYING' : 'SUCCEEDED' } })
      return [...uploaded, ...duplicateResults]
    })
  } catch (error) {
    for (const item of rollback.reverse()) {
      removeTestdataFile(problemId, item.promotedFilename)
      if (item.backup) restoreTestdataBackup(problemId, item.originalFilename, item.backup)
    }
    throw error
  }
}

export async function deleteTestdata(problemId: string, fileId: string, stagingDir: string) {
  const rollback: { moved?: { filename: string; backup: string | null } } = {}
  try {
    return await prisma.$transaction(async tx => {
      await lockProblem(tx, problemId)
      const numericProblemId = Number(problemId)
      const numericFileId = Number(fileId)
      if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(numericFileId)) fail(404)
      const file = await tx.testdataFile.findUnique({ where: { id: numericFileId } })
      if (!file || file.problemId !== numericProblemId) fail(404)
      const references = await tx.problemTestcase.findMany({
        where: { problemId: numericProblemId, OR: [{ inputFileId: file.id }, { outputFileId: file.id }] },
        include: { GroupLinks: { include: { Group: { include: { Subtask: true } } } } },
      })
      const protectedItems = references.filter(item => item.isProtected || Boolean(item.protectedUntil && item.protectedUntil > new Date()))
      if (protectedItems.length) fail(409, '测试点仍在保护期内，不能删除其文件', 'TESTDATA_PROTECTED')
      const slotReferences = await tx.problemTestSetSlotCase.count({ where: { problemId: numericProblemId, OR: [{ inputName: file.filename }, { outputName: file.filename }] } })
      const groupedReferences = await tx.problemTestSetSlotGroupCase.count({ where: { problemId: numericProblemId, OR: [{ inputName: file.filename }, { outputName: file.filename }] } })
      if (slotReferences || groupedReferences) fail(409, '文件仍被当前评测数据使用，请先应用移除该测试点的数据安排', 'TESTDATA_IN_USE')
      const used = references.filter(reference => reference.GroupLinks.length > 0)
      if (used.length) {
        const locations = new Map(used.flatMap(reference => reference.GroupLinks.map(link => {
          const location = {
            testcaseId: reference.id, subtaskId: link.Group.Subtask.subtaskId,
            groupId: link.Group.id, groupName: link.Group.name, groupKind: link.Group.kind,
          }
          return [`${location.testcaseId}\0${location.groupId}`, location] as const
        })))
        fail(409, `${file.filename} 已被 Test Graph 引用，请先从对应 Official Group 移除测试点`, 'TESTDATA_IN_USE', {
          testcaseIds: used.map(reference => reference.id), references: [...locations.values()],
        })
      }
      const requestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, fileId: numericFileId, kind: 'DELETE' })).digest('hex')
      const home = await tx.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { homeEpoch: true } })
      await tx.testdataOperation.upsert({
        where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'DELETE', requestHash } },
        update: {},
        create: { problemId: numericProblemId, kind: 'DELETE', requestHash, source: judgeLocalDataMode() ? 'judge-local-delete' : 'local-delete', homeEpoch: home?.homeEpoch, state: 'REQUESTED', metadata: { fileId: numericFileId, filename: file.filename } },
      })
      if (!judgeLocalDataMode()) rollback.moved = { filename: file.filename, backup: moveTestdataToBackup(problemId, file.filename, stagingDir) }
      if (references.length) {
        await tx.problemTestcase.deleteMany({ where: { id: { in: references.map(reference => reference.id) } } })
      }
      await tx.testdataFile.delete({ where: { id: file.id } })
      await tx.testdataOperation.updateMany({ where: { problemId: numericProblemId, kind: 'DELETE', requestHash }, data: { state: 'DB_COMMITTED' } })
      return { filename: file.filename }
    })
  } catch (error) {
    if (rollback.moved) restoreTestdataBackup(problemId, rollback.moved.filename, rollback.moved.backup)
    throw error
  }
}

export async function detectTestdataPairs(problemId: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const files = await prisma.testdataFile.findMany({ where: { problemId: numericProblemId }, orderBy: { filename: 'asc' } })
  const filenames = files.map(file => file.filename)
  const pairs = autoDetectTestdataPairs(filenames)
  return { pairs, unmatched: unmatchedTestdataFiles(filenames, pairs) }
}

export async function getTestdataExport(problemId: string) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const files = naturalSortTestdata(await prisma.testdataFile.findMany({
    where: { problemId: numericProblemId }, orderBy: { filename: 'asc' },
  }))
  return { files, pairs: autoDetectTestdataPairs(files.map(file => file.filename)) }
}

export async function resolveTestdataDownload(problemId: string, selector: { fileId?: string; filename?: string }) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const file = selector.fileId
    ? await prisma.testdataFile.findUnique({ where: { id: Number(selector.fileId) } })
    : await prisma.testdataFile.findUnique({
        where: { problemId_filename: { problemId: numericProblemId, filename: selector.filename! } },
      })
  if (!file || file.problemId !== numericProblemId || !testdataFileExists(problemId, file.filename)) fail(404)
  return file
}
