import { canManageTransferAssets } from '../../problem/problem-transfer-candidate'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { inspectTestdataPairs, testdataFileRole } from '@oi-manager/contracts'
import yaml from 'js-yaml'
import { replaceTestSetSlot, resolveConfigSpec, TestSetSlotConflict } from '../../problem/problem.testset-slot.service'
import { canModifyProblem, canViewProblemAsync } from '../../problem/problem.access'
import { upsertTestdataObjectRecord } from './testdata-domain.service'
import { parseContributorUserId, resolveProblemTestdataContributors } from './testdata-contributor.service'
import { prisma } from '../../../prisma'
import { getTestdataBlobStore, problemBlobKey } from '../../storage/blob-store'
import { judgeLocalDataMode } from '../../judge/application/judge-data-replica.service'
import { invalidateProblemDataStatusProjection } from '../../problem/problem-data-status-projection.service'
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
  testdataFileMatches,
  testdataFilePath,
  unmatchedTestdataFiles,
  type StagedTestdataFile,
  type TestdataPackageManifest,
} from '../testdata-storage'

type AuthUser = NonNullable<Express.Request['user']>
export type TestdataWriteGuard = (tx:import('@prisma/client').Prisma.TransactionClient)=>Promise<void>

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

/**
 * A fixed-Judge delete keeps the database row and its logical name until the
 * remote delete has acknowledged.  Keep the operation name occupied through
 * the finalization window as well, otherwise a late retry could target a new
 * file which reused the same numeric name.
 */
async function pendingDeleteNames(tx: any, problemId: number) {
  const operations = await tx.testdataOperation.findMany({
    where: {
      problemId,
      kind: 'DELETE',
      state: { in: ['REQUESTED', 'DB_COMMITTED', 'REMOTE_APPLIED', 'UNCERTAIN', 'RECONCILE_REQUIRED'] },
    },
    select: { metadata: true },
  })
  return operations.flatMap((operation: { metadata: unknown }) => {
    const metadata = operation.metadata && typeof operation.metadata === 'object' && !Array.isArray(operation.metadata)
      ? operation.metadata as Record<string, unknown>
      : null
    return typeof metadata?.filename === 'string' ? [metadata.filename] : []
  })
}

export async function authorizeTestdata(user: AuthUser, problemId: string, action: 'manage' | 'read' = 'manage') {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const problem = await prisma.problem.findUnique({ where: { id: numericProblemId } })
  if (!problem) fail(404)
  if (problem.targetPendingTransferId && await canManageTransferAssets(user,problem)) return problem
  if (!await canViewProblemAsync(user, problem)) fail(404)
  if (action === 'read' && problem.libraryScope === 'personal' && problem.personalOwnerUserId === user.userId) return problem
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
  const [objects, contributors] = await Promise.all([
    prisma.testdataObject.findMany({ where: { id: { in: objectIds } }, select: { id: true, sha256: true } }),
    resolveProblemTestdataContributors(numericProblemId, files, testcases),
  ])
  const objectSha = new Map(objects.map(item => [item.id, item.sha256]))
  const currentCases = [...flatCases, ...groupedCases]
  const testcaseByPair = new Map(testcases.map(item => [
    `${item.inputFileId}\0${item.outputFileId}`,
    item,
  ] as const))
  const detectedPairs = autoDetectTestdataPairs(files.map(file => file.filename)).map(pair => {
    const input = files.find(file => file.filename === pair.input)
    const output = files.find(file => file.filename === pair.output)
    const tc = input && output ? testcaseByPair.get(`${input.id}\0${output.id}`) : undefined
    const source: 'official' | 'sample' | 'hack' = tc?.source === 'sample' ? 'sample' : tc?.source === 'hack' ? 'hack' : 'official'
    const contributor = contributors.forPair(input?.id, output?.id, tc?.id)
    return { ...pair, source, contributor }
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
        contributor: contributors.forFile(file.id),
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
  if (files.some(file => file.pendingDeleteAt)) fail(409, '所选测试数据正在删除，请刷新后重试', 'TESTDATA_DELETE_PENDING')
  const selectedTestcases = await prisma.problemTestcase.findMany({
    where: { problemId: numericProblemId, inputFileId: { in: ids }, outputFileId: { in: ids } },
    select: { inputFileId: true, outputFileId: true, source: true },
  })
  const testcaseSourceByPair = new Map(selectedTestcases.map(item => [`${item.inputFileId}:${item.outputFileId}`, item.source]))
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
    return { input: source.filename, output: answer.filename, source: testcaseSourceByPair.get(key) === 'sample' ? 'sample' as const : 'official' as const }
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
  options?: { preserveVerifiedHome?: boolean; keepReservedOnDuplicate?: boolean; preserveReservedIdentity?: boolean; guard?: TestdataWriteGuard; actorUserId?: number | string | null },

) {
  if (!files.length) fail(400, 'Testdata operation failed', 'TESTDATA_EMPTY')
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const contributorUserId = parseContributorUserId(options?.actorUserId)
  const uploaded = await prisma.$transaction(async tx => {
    await options?.guard?.(tx)
    await lockProblem(tx, problemId)
    const operationRequestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, files, replace: _replace, source, reservedFileId: reservedFileId ?? null })).digest('hex')
    const home = await tx.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { homeEpoch: true } })
    await tx.testdataOperation.upsert({
      where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash } },
      update: { state: 'VERIFYING', errorCode: null, ...(contributorUserId ? { actorUserId: String(contributorUserId) } : {}) },
      create: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash, ...(contributorUserId ? { actorUserId: String(contributorUserId) } : {}), source: 'judge-local-upload', homeEpoch: home?.homeEpoch, state: 'VERIFYING', metadata: { files: files.map(file => ({ filename: file.filename, sha256: file.sha256, size: file.size })) } },
    })
    const existing = await tx.testdataFile.findMany({ where: { problemId: numericProblemId } })
    if (existing.some(file => file.pendingDeleteAt)) {
      fail(409, '题目存在正在删除的测试数据，请等待删除完成后再上传', 'TESTDATA_DELETE_PENDING')
    }
    const numbered = reservedFileId
      ? files
      : assignNumericTestdataNames(files, existing.map(file => file.filename))
    const byName = new Map(existing.map(file => [file.filename.toLowerCase(), file]))
    const uploaded: Array<{ id: number; filename: string; size: number; sha256: string; status: string }> = []
    for (const file of numbered) {
      if (!/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0) fail(422, 'Testdata metadata invalid', 'TESTDATA_METADATA_INVALID')
      const duplicate = options?.preserveReservedIdentity
        ? undefined
        : existing.find(item => item.id !== reservedFileId && item.sha256 === file.sha256 && testdataContentKey(item.filename, item.sha256) === testdataContentKey(file.filename, file.sha256))
      if (duplicate) {
        // Fixed-Judge uploads may need the reserved row as the durable
        // identity of bytes that were accepted remotely. Keep it until the
        // caller has received a successful remote delete acknowledgement;
        // otherwise an uncertain duplicate cleanup would leave an orphan
        // physical file with no row that can be reconciled.
        if (reservedFileId && !options?.keepReservedOnDuplicate) await tx.testdataFile.delete({ where: { id: reservedFileId } })
        uploaded.push({ id: duplicate.id, filename: duplicate.filename, size: duplicate.size, sha256: duplicate.sha256!, status: 'duplicate' })
        continue
      }
      const current = reservedFileId ? existing.find(item => item.id === reservedFileId) : byName.get(file.filename.toLowerCase())
      if (reservedFileId && (!current || current.filename !== file.filename)) fail(409, 'Testdata reservation expired', 'TESTDATA_RESERVATION_EXPIRED')
      if (current) {
        await tx.testdataFile.update({
          where: { id: current.id },
          data: { filename: file.filename, size: file.size, md5: null, sha256: file.sha256, uploadedAt: new Date(), ...(contributorUserId ? { contributorUserId } : {}) },
        })
        await tx.problemTestcase.updateMany({ where: { inputFileId: current.id }, data: { inputSha256: file.sha256 } })
        await tx.problemTestcase.updateMany({ where: { outputFileId: current.id }, data: { outputSha256: file.sha256 } })
        uploaded.push({ id: current.id, filename: file.filename, size: file.size, sha256: file.sha256, status: 'updated' })
      } else {
        const record = await tx.testdataFile.create({
          data: { problemId: numericProblemId, filename: file.filename, size: file.size, md5: null, sha256: file.sha256, ...(contributorUserId ? { contributorUserId } : {}) },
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
      // A batch reserves both numeric names before the fixed Judge acknowledges its first file.
      if (!input.sha256 || !output.sha256 || input.pendingDeleteAt || output.pendingDeleteAt) continue
      const inputObject = await tx.testdataObject.findUnique({ where: { problemId_sha256: { problemId: numericProblemId, sha256: input.sha256 } } })
      const outputObject = await tx.testdataObject.findUnique({ where: { problemId_sha256: { problemId: numericProblemId, sha256: output.sha256 } } })
      if (!inputObject || !outputObject) continue
      const pairIsInUpload = uploadedNames.has(pair.input) || uploadedNames.has(pair.output)
      const pairContributorId = (pairIsInUpload ? contributorUserId : null) ?? input.contributorUserId ?? output.contributorUserId ?? null
      await tx.problemTestcase.upsert({
        where: { problemId_inputFileId_outputFileId: { problemId: numericProblemId, inputFileId: input.id, outputFileId: output.id } },
        update: { ...(pairIsInUpload ? { source, enabled: true, ...(pairContributorId ? { contributorUserId: pairContributorId } : {}) } : {}), inputSha256: input.sha256, outputSha256: output.sha256 },
        create: { problemId: numericProblemId, inputFileId: input.id, outputFileId: output.id, source: pairIsInUpload ? source : 'official', ...(pairContributorId ? { contributorUserId: pairContributorId } : {}), inputSha256: input.sha256, outputSha256: output.sha256, orderIndex: nextOrder++ },
      })
    }
    // A single-file upload only proves that the Judge accepted that file. It
    // does not prove that the current Home contains the complete inventory.
    // The authenticated home_inventory snapshot is the only transition to
    // READY; keep the Home explicitly in VERIFYING until that arrives.
    //
    // Receipt reconciliation is different: it runs *after* an authenticated,
    // complete inventory has already proved the exact bytes and volume. In
    // that case clearing the evidence here would create a false regression
    // (READY -> VERIFYING) and leave the parent import stuck until an
    // unrelated inventory tick. Preserve the verified Home and let the next
    // inventory close the internal upload operation normally.
    if (!options?.preserveVerifiedHome) {
      await tx.problemJudgeHome.updateMany({
        where: { problemId: numericProblemId },
        data: { dataStatus: 'VERIFYING', dataState: 'VERIFYING', dataErrorCode: null, dataVerifiedAt: null, currentInventorySnapshotId: null, dataRevision: { increment: 1n } },
      })
    }
    return uploaded
  })
  // The Judge receipt changes the problem-level data inventory and readiness
  // projection just like a local import does.  Keep the projection invalidated
  // even when the verified Home is preserved; the next inventory reconciliation
  // will settle the operation without leaving consumers on a stale status.
  await invalidateProblemDataStatusProjection(numericProblemId, undefined, 'TESTDATA_UPLOADED').catch(() => undefined)
  return uploaded
}

/**
 * Complete the database half of a fixed-Judge upload after an inventory
 * snapshot proves the remote receipt. This path is intentionally separate
 * from the normal upload request: it only accepts the exact numeric
 * reservation recorded with the receipt, never re-numbers or overwrites a
 * physical file. It restores the import operation to REQUESTED so the user
 * can still explicitly confirm and enable the data.
 */
export async function reconcileJudgeLocalImportReceipt(
  problemId: string,
  files: Array<{ filename: string; size: number; sha256: string; fileId?: number }>,
  source: 'official' | 'sample',
) {
  if (!files.length) fail(422, '固定评测机回执没有文件', 'TESTDATA_RECEIPT_EMPTY')
  const normalized = files.map(file => {
    if (!/^[a-f0-9]{64}$/i.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0 || !/^\d+\.[A-Za-z0-9_-]{1,16}$/.test(file.filename)) {
      fail(422, '固定评测机回执不合法', 'TESTDATA_RECEIPT_INVALID')
    }
    if (!Number.isSafeInteger(file.fileId) || Number(file.fileId) <= 0) {
      fail(409, '固定评测机回执缺少数据库预留编号，请管理员对账', 'TESTDATA_RECEIPT_RESERVATION_MISSING')
    }
    return { filename: file.filename, size: file.size, sha256: file.sha256, fileId: Number(file.fileId) }
  })
  for (const file of normalized) {
    // The inventory has already proved these exact bytes still exist under
    // the reserved logical name. Preserve that identity even when the
    // content matches another object; deleting the reservation here would
    // leave a physically present file with no database row to reconcile.
    await recordJudgeLocalTestdata(problemId, [{ filename: file.filename, size: file.size, sha256: file.sha256 }], false, source, file.fileId, { preserveVerifiedHome: true, preserveReservedIdentity: true })
  }
  return normalized
}

/** Reserve the next numeric name before streaming bytes to a fixed judge node. */
export async function reserveNumericTestdataFile(problemId: string, requestedFilename: string, preserveNumericName = false, actorUserId?: number | string | null) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const contributorUserId = parseContributorUserId(actorUserId)
  return prisma.$transaction(async tx => {
    await lockProblem(tx, problemId)
    const existing = await tx.testdataFile.findMany({ where: { problemId: numericProblemId } })
    const occupied = [...existing.map(file => file.filename), ...await pendingDeleteNames(tx, numericProblemId)]
    const requested = String(requestedFilename).replace(/\\/g, '/')
    const numericName = /^[1-9][0-9]*\.(?:in|out)$/i.test(requested) && !occupied.some(name => name.toLowerCase() === requested.toLowerCase())
    const [numbered] = preserveNumericName && numericName
      ? [{ filename: requested }]
      : assignNumericTestdataNames([{ filename: requestedFilename }], occupied)
    const record = await tx.testdataFile.create({ data: { problemId: numericProblemId, filename: numbered.filename, size: 0, sha256: null, ...(contributorUserId ? { contributorUserId } : {}) } })
    return { id: record.id, filename: record.filename }
  })
}

/**
 * Reserve a whole upload batch in one transaction.  Pair discovery happens
 * before numeric storage names are assigned, so `1.in` and `1.out` from the
 * same batch keep the same logical index even when the Judge relay receives
 * the bytes as separate HTTP streams.
 */
export async function reserveNumericTestdataBatch(problemId: string, requestedFilenames: string[], transaction?:import('@prisma/client').Prisma.TransactionClient, actorUserId?: number | string | null) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId) || requestedFilenames.length === 0) fail(404)
  const contributorUserId = parseContributorUserId(actorUserId)
  const reserve=async(tx:import('@prisma/client').Prisma.TransactionClient)=>{
    await lockProblem(tx, problemId)
    const existing = await tx.testdataFile.findMany({ where: { problemId: numericProblemId }, select: { filename: true } })
    const occupied = [...existing.map(file => file.filename), ...await pendingDeleteNames(tx, numericProblemId)]
    const requested = requestedFilenames.map(filename => String(filename).replace(/\\/g, '/'))
    const preserveSingleNumeric = requested.length === 1
      && /^[1-9][0-9]*\.(?:in|out)$/i.test(requested[0])
      && !occupied.some(name => name.toLowerCase() === requested[0].toLowerCase())
    const numbered = preserveSingleNumeric
      ? [{ filename: requested[0] }]
      : assignNumericTestdataNames(requestedFilenames.map(filename => ({ filename })), occupied)
    const reservations: Array<{ requestedFilename: string; id: number; filename: string }> = []
    for (const [index, file] of numbered.entries()) {
      const row = await tx.testdataFile.create({ data: { problemId: numericProblemId, filename: file.filename, size: 0, sha256: null, ...(contributorUserId ? { contributorUserId } : {}) } })
      reservations.push({ requestedFilename: requestedFilenames[index], id: row.id, filename: row.filename })
    }
    return reservations
  }
  return transaction?reserve(transaction):prisma.$transaction(reserve)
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

/**
 * Roll back reservations created for one fixed-Judge upload batch. A relay
 * can accept the first stream and fail on a later one. The stream path may
 * have already auto-registered a complete pair, so removing only the file
 * rows would leave a database testcase pointing at bytes that no longer
 * exist. Only the exact rows allocated by the caller are considered. A pair
 * is removed only while it is unprotected and has not entered a score graph
 * or an active slot; anything already adopted is kept for reconciliation.
 */
export async function discardReservedNumericTestdataBatch(problemId: string, fileIds: number[]) {
  const numericProblemId = Number(problemId)
  const ids = [...new Set(fileIds.filter(Number.isSafeInteger))]
  if (!Number.isSafeInteger(numericProblemId) || ids.length === 0) return { deleted: 0 }
  return prisma.$transaction(async tx => {
    await lockProblem(tx, problemId)
    const files = await tx.testdataFile.findMany({ where: { problemId: numericProblemId, id: { in: ids } }, select: { id: true } })
    const references = await tx.problemTestcase.findMany({
      where: { problemId: numericProblemId, OR: [{ inputFileId: { in: ids } }, { outputFileId: { in: ids } }] },
      select: {
        id: true, isProtected: true, protectedUntil: true,
        GroupLinks: { select: { id: true } },
        SlotCases: { select: { id: true } },
        SlotGroupCases: { select: { id: true } },
      },
    })
    const deletableTestcaseIds = references
      .filter(reference => !reference.isProtected
        && !(reference.protectedUntil && reference.protectedUntil > new Date())
        && !reference.GroupLinks.length && !reference.SlotCases.length && !reference.SlotGroupCases.length)
      .map(reference => reference.id)
    if (deletableTestcaseIds.length) await tx.problemTestcase.deleteMany({ where: { id: { in: deletableTestcaseIds }, problemId: numericProblemId } })
    let deleted = 0
    for (const file of files) {
      const references = await tx.problemTestcase.count({ where: { problemId: numericProblemId, OR: [{ inputFileId: file.id }, { outputFileId: file.id }] } })
      if (references) continue
      const changed = await tx.testdataFile.deleteMany({ where: { id: file.id, problemId: numericProblemId } })
      deleted += changed.count
    }
    return { deleted }
  })
}

export async function uploadTestdata(
  problemId: string,
  staged: StagedTestdataFile[],
  _replace: boolean,
  stagingDir: string,
  source: 'official' | 'sample' = 'official',
  packageManifest?: TestdataPackageManifest,
  guard?: TestdataWriteGuard,
  actorUserId?: number | string | null,
) {
  if (!staged.length) fail(400)
  const contributorUserId = parseContributorUserId(actorUserId)
  const inspection = inspectTestdataPairs(staged.map(file => file.filename))
  // 完整创作包可以包含未入槽的单个输入或答案；只有受目标任务事务守卫的独立文件允许归档。
  const singleFrozenFile = Boolean(guard && staged.length === 1 && inspection.issues.every(issue => issue.kind === 'missing_input' || issue.kind === 'missing_output'))
  if (inspection.issues.length && !singleFrozenFile) {
    const first = inspection.issues[0]
    const detail = first.kind === 'ambiguous' ? '存在多个答案，无法自动判断配对' : first.kind === 'missing_input' ? '缺少输入文件' : '缺少答案文件'
    fail(422, `${detail}：${first.filenames.join('、')}`, 'TESTDATA_PAIR_INCOMPLETE', { issues: inspection.issues })
  }
  const rollback: Array<{ promotedFilename: string; originalFilename: string; backup: string | null }> = []
  try {
    const result = await prisma.$transaction(async tx => {
      await guard?.(tx)
      await lockProblem(tx, problemId)
      const numericProblemId = Number(problemId)
      if (!Number.isSafeInteger(numericProblemId)) fail(404)
      const operationRequestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, files: staged.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256 })), replace: _replace, source })).digest('hex')
      const home = await tx.problemJudgeHome.findUnique({ where: { problemId: numericProblemId }, select: { homeEpoch: true } })
      await tx.testdataOperation.upsert({
        where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash } },
        update: { state: 'REQUESTED', errorCode: null, ...(contributorUserId ? { actorUserId: String(contributorUserId) } : {}) },
        create: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash, ...(contributorUserId ? { actorUserId: String(contributorUserId) } : {}), source: 'local-upload', homeEpoch: home?.homeEpoch, state: 'REQUESTED', metadata: { files: staged.map(file => ({ filename: file.filename, sha256: file.sha256, size: file.size })) } },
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
        const record = await tx.testdataFile.create({ data: { problemId: numericProblemId, filename: file.filename, size: file.size, md5: null, sha256: file.sha256, ...(contributorUserId ? { contributorUserId } : {}) } })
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
        const normalizePackageName = (value: string) => value.replace(/\\/g, '/').replace(/^data\//i, '')
        const manifestPair = packageManifest?.cases.find(item => normalizePackageName(item.input) === normalizePackageName(pair.input) && normalizePackageName(item.output) === normalizePackageName(pair.output))
        const pairSource = manifestPair?.source === 'sample' || manifestPair?.source === 'hack' ? manifestPair.source : source
        const pairContributorId = (pairIsInUpload ? contributorUserId : null) ?? input.contributorUserId ?? output.contributorUserId ?? null
        await tx.problemTestcase.upsert({
          where: { problemId_inputFileId_outputFileId: { problemId: numericProblemId, inputFileId: input.id, outputFileId: output.id } },
          update: pairIsInUpload ? { source: pairSource, ...(pairContributorId ? { contributorUserId: pairContributorId } : {}) } : {},
          create: { problemId: numericProblemId, inputFileId: input.id, outputFileId: output.id, source: pairIsInUpload ? pairSource : 'official', ...(pairContributorId ? { contributorUserId: pairContributorId } : {}), inputSha256: input.sha256, outputSha256: output.sha256, orderIndex: nextOrder++ },
        })
      }
      await tx.testdataOperation.updateMany({ where: { problemId: numericProblemId, kind: 'UPLOAD', requestHash: operationRequestHash }, data: { state: judgeLocalDataMode() ? 'VERIFYING' : 'SUCCEEDED' } })
      return [...uploaded, ...duplicateResults]
    })
    // Legacy uploads remain supported, but they still participate in the
    // same problem-level status projection as orchestrated imports.
    await invalidateProblemDataStatusProjection(Number(problemId), undefined, 'TESTDATA_UPLOADED').catch(() => undefined)
    return result
  } catch (error) {
    for (const item of rollback.reverse()) {
      removeTestdataFile(problemId, item.promotedFilename)
      if (item.backup) restoreTestdataBackup(problemId, item.originalFilename, item.backup)
    }
    throw error
  }
}

/** Apply per-pair usage from an exported package after a fixed Judge relay
 * has registered the files. The physical upload endpoint only knows the
 * batch-wide source, so this small reconciliation keeps sample/formal usage
 * identical across local and fixed-Judge imports. */
export async function applyTestdataPackageSources(problemId: number, packageManifest?: TestdataPackageManifest) {
  if (!packageManifest?.cases?.length) return
  const normalizePackageName = (value: string) => value.replace(/\\/g, '/').replace(/^data\//i, '')
  const manifestFiles = new Map(packageManifest.files.map(file => [normalizePackageName(file.filename), file.sha256.toLowerCase()]))
  const sourceByPairHash = new Map(packageManifest.cases.map(item => {
    const inputHash = manifestFiles.get(normalizePackageName(item.input))
    const outputHash = manifestFiles.get(normalizePackageName(item.output))
    return [
      inputHash && outputHash ? `${inputHash}\0${outputHash}` : '',
      item.source === 'sample' || item.source === 'hack' ? item.source : 'official',
    ] as const
  }).filter(([key]) => Boolean(key)))
  const rows = await prisma.problemTestcase.findMany({
    where: { problemId },
    include: {
      InputFile: { select: { filename: true, sha256: true } },
      OutputFile: { select: { filename: true, sha256: true } },
    },
  })
  await prisma.$transaction(async tx => {
    for (const row of rows) {
      const inputHash = row.inputSha256 || row.InputFile.sha256
      const outputHash = row.outputSha256 || row.OutputFile.sha256
      const source = inputHash && outputHash ? sourceByPairHash.get(`${inputHash.toLowerCase()}\0${outputHash.toLowerCase()}`) : undefined
      if (source && row.source !== source) await tx.problemTestcase.update({ where: { id: row.id }, data: { source } })
    }
  })
}

export async function deleteTestdata(problemId: string, fileId: string, stagingDir: string, options: { deferPhysicalCommit?: boolean } = {}) {
  const rollback: { moved?: { filename: string; backup: string | null } } = {}
  try {
    const result = await prisma.$transaction(async tx => {
      await lockProblem(tx, problemId)
      const numericProblemId = Number(problemId)
      const numericFileId = Number(fileId)
      if (!Number.isSafeInteger(numericProblemId) || !Number.isSafeInteger(numericFileId)) fail(404)
      const file = await tx.testdataFile.findUnique({ where: { id: numericFileId } })
      if (!file || file.problemId !== numericProblemId) fail(404)
      const fixedJudgeDelete = Boolean(options.deferPhysicalCommit)
      if (file.pendingDeleteAt) {
        const requestHash = crypto.createHash('sha256').update(JSON.stringify({ problemId: numericProblemId, fileId: numericFileId, kind: 'DELETE' })).digest('hex')
        const intent = await tx.testdataOperation.findUnique({ where: { problemId_kind_requestHash: { problemId: numericProblemId, kind: 'DELETE', requestHash } } })
        if (!intent) fail(409, '测试数据删除状态异常，请联系管理员对账', 'TESTDATA_DELETE_RECONCILE_REQUIRED')
        return { filename: file.filename, id: file.id, deferred: fixedJudgeDelete, idempotent: true }
      }
      const references = await tx.problemTestcase.findMany({
        where: { problemId: numericProblemId, OR: [{ inputFileId: file.id }, { outputFileId: file.id }] },
        include: { GroupLinks: { include: { Group: { include: { Subtask: true } } } } },
      })
      const protectedItems = references.filter(item => item.isProtected || Boolean(item.protectedUntil && item.protectedUntil > new Date()))
      if (protectedItems.length) fail(409, '测试点仍在保护期内，不能删除其文件', 'TESTDATA_PROTECTED')
      const slotReferences = await tx.problemTestSetSlotCase.count({ where: { problemId: numericProblemId, OR: [{ inputName: file.filename }, { outputName: file.filename }] } })
      const groupedReferences = await tx.problemTestSetSlotGroupCase.count({ where: { problemId: numericProblemId, OR: [{ inputName: file.filename }, { outputName: file.filename }] } })
      if (slotReferences || groupedReferences) fail(409, '文件仍被当前评测数据使用，请先应用移除该测试点的数据安排', 'TESTDATA_IN_USE')
      // Current slot references protect the active graph. An active reader
      // additionally protects an older graph, contest snapshot, export, or
      // evaluation that is still in flight. The durable delete intent is
      // written only after both checks pass, so a remote delete cannot race
      // an already-held reader.
      const activeReaders = await tx.problemTestSetReader.count({ where: { problemId: numericProblemId, status: 'ACTIVE' } })
      if (activeReaders) fail(409, '测试数据仍被正在运行的评测或导出使用，请等待相关任务完成后重试', 'TESTDATA_READER_ACTIVE', { activeReaders })
      const pendingWriter = await tx.problemTestSetWriter.findFirst({
        where: { problemId: numericProblemId, status: { in: ['QUEUED', 'REPLICATING', 'DRAINING', 'APPLYING'] } },
        select: { id: true, slot: true },
      })
      if (pendingWriter) fail(409, '测试数据正在更新，暂不能删除文件，请等待更新完成后重试', 'TESTDATA_WRITE_PENDING', { writerId: pendingWriter.id, slot: pendingWriter.slot })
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
      if (!fixedJudgeDelete) rollback.moved = { filename: file.filename, backup: moveTestdataToBackup(problemId, file.filename, stagingDir) }
      if (fixedJudgeDelete) {
        await tx.testdataFile.update({ where: { id: file.id }, data: { pendingDeleteAt: new Date() } })
        await tx.testdataOperation.updateMany({ where: { problemId: numericProblemId, kind: 'DELETE', requestHash }, data: { state: 'DB_COMMITTED' } })
        return { filename: file.filename, id: file.id, deferred: true, idempotent: false }
      }
      if (references.length) {
        await tx.problemTestcase.deleteMany({ where: { id: { in: references.map(reference => reference.id) } } })
      }
      await tx.testdataFile.delete({ where: { id: file.id } })
      await tx.testdataOperation.updateMany({ where: { problemId: numericProblemId, kind: 'DELETE', requestHash }, data: { state: 'DB_COMMITTED' } })
      return { filename: file.filename, id: file.id, deferred: false, idempotent: false }
    })
    await invalidateProblemDataStatusProjection(Number(problemId), undefined, 'TESTDATA_DELETED').catch(() => undefined)
    return result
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

export async function resolveTestdataDownload(problemId: string, selector: { fileId?: string; filename?: string }, options: { allowRemotePhysicalFile?: boolean } = {}) {
  const numericProblemId = Number(problemId)
  if (!Number.isSafeInteger(numericProblemId)) fail(404)
  const file = selector.fileId
    ? await prisma.testdataFile.findUnique({ where: { id: Number(selector.fileId) } })
    : await prisma.testdataFile.findUnique({
        where: { problemId_filename: { problemId: numericProblemId, filename: selector.filename! } },
      })
  // In fixed-Judge mode the authoritative bytes live behind the controlled
  // relay, so the API host must not require a local filesystem copy. Callers
  // that set allowRemotePhysicalFile still validate the row ownership here;
  // the relay performs the physical existence and digest check.
  if (!file || file.problemId !== numericProblemId) fail(404)
  if (!options.allowRemotePhysicalFile) {
    // A local download is itself a read of the evaluation dataset. Require
    // the same size/SHA and no-symlink evidence used by readiness and export;
    // checking only the pathname would let a changed file be served as if it
    // were the registered object.
    const verified = await testdataFileMatches(problemId, file)
    if (!verified) fail(409, '测试数据文件与登记摘要不一致，请先重新核对数据', 'TESTDATA_PHYSICAL_MISMATCH')
  }
  return file
}
