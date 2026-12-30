import { canReferencePersonalProblem } from './problem.authorization'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, promises as fs } from 'node:fs'
import path from 'node:path'
import type { Prisma, ProblemTestSetSlot } from '@prisma/client'
import { judgeLocalDataMode, replicatedJudgeData } from '../judge/application/judge-data-replica.service'
import {
  acquireProblemMutationLock, assertTestSetSlotIntegrity, testSetSlotAbsolutePath,
} from './problem.testset-slot.service'

type Tx = Prisma.TransactionClient
type Activity = 'assignment' | 'training_engine' | 'contest'
type Binding = { activityType: Activity; referenceId: number; problemId: number }
async function captureContent(tx: Tx, problemId: number) {
  const problem = await tx.problem.findUniqueOrThrow({ where: { id: problemId }, select: {
    title: true, description: true, statementPdfUrl: true, statementType: true, allowedLanguages: true,
    timeLimit: true, memoryLimit: true, platform: true, problemId: true,
    ProblemStatement: { where: { type: 'statement', isVisible: true }, orderBy: [{ language: 'asc' }, { createdAt: 'asc' }] },
    ProblemAttachment: { orderBy: { id: 'asc' } },
  } })
  const urls = [problem.description, problem.statementPdfUrl, ...problem.ProblemStatement.flatMap(item => [item.content, item.fileUrl]),
    ...problem.ProblemAttachment.map(item => item.fileUrl)]
  const fileIds = [...new Set(urls.flatMap(value => Array.from((value ?? '').matchAll(/\/api\/files\/([1-9]\d*)\/download\b/g),
    match => Number(match[1]))))].sort((a, b) => a - b)
  for (const fileId of fileIds) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${fileId}::int, 7139) IS NULL AS locked`
    const file = await tx.file.findFirst({ where: {
      id: fileId, ownerType: 'problem', ownerId: String(problemId), status: 'active', deletedAt: null,
      category: { in: ['attachment', 'pdf', 'image'] },
    }, select: { id: true } })
    if (!file) throw new Error('题面文件缺失或不属于当前题目')
  }
  return { ...problem, fileIds }
}

type Snapshot = Pick<ProblemTestSetSlot, 'slot' | 'fencingToken' | 'graphHash' | 'judgeConfig' |
  'judgeConfigHash' | 'datasetManifestHash' | 'materializedPath'> & {
  content: Awaited<ReturnType<typeof captureContent>>
  digest: string | null
  allowedLanguages: string | null
}
type Reference = {
  submitScope: string
  problemInternalId: string | null
  trainingRoundId?: number | null
  assignmentProblemId?: number | null
  canonicalContestId?: number | null
}

async function directoryDigest(directory: string) {
  const hash = createHash('sha256')
  if (!(await fs.lstat(directory)).isDirectory()) throw new Error('活动评测目录无效')
  for (const name of (await fs.readdir(directory)).sort()) {
    const filename = path.join(directory, name)
    const info = await fs.lstat(filename)
    if (!info.isFile()) throw new Error('评测快照仅允许普通文件')
    hash.update(JSON.stringify([name, info.size]))
    for await (const chunk of createReadStream(filename)) hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function readActivityEvaluation(tx: Tx, binding: Binding) {
  const { activityType, referenceId, problemId } = binding
  const [row] = await tx.$queryRaw<Array<{ snapshot: Snapshot }>>`
    SELECT snapshot FROM "ActivityEvaluationSnapshot"
    WHERE "activityType" = ${activityType} AND "referenceId" = ${referenceId} AND "problemId" = ${problemId}`
  return row?.snapshot ?? null
}

export async function submissionEvaluation(tx: Tx, submission: Reference) {
  const referenceId = submission.submitScope === 'assignment' ? submission.assignmentProblemId
    : submission.submitScope === 'training_engine' ? submission.trainingRoundId
    : submission.submitScope === 'contest' ? submission.canonicalContestId : null
  if (!referenceId || !submission.problemInternalId) return null
  return readActivityEvaluation(tx, { activityType: submission.submitScope as Activity, referenceId,
    problemId: Number(submission.problemInternalId) })
}

export function matchesEvaluation(snapshot: Snapshot, current: Pick<Snapshot, 'slot' | 'fencingToken' | 'graphHash' | 'judgeConfigHash' | 'datasetManifestHash'>) {
  return snapshot.slot === current.slot && snapshot.fencingToken === current.fencingToken
    && snapshot.graphHash === current.graphHash && snapshot.judgeConfigHash === current.judgeConfigHash
    && snapshot.datasetManifestHash === current.datasetManifestHash
}

export async function verifyActivityFiles(problemId: number, snapshot: Snapshot) {
  if (!snapshot.digest || judgeLocalDataMode() || replicatedJudgeData()
    || await directoryDigest(testSetSlotAbsolutePath(problemId, snapshot)) !== snapshot.digest) {
    throw new Error('活动评测快照不可用或文件已变化')
  }
}

/** 与槽位切换共用事务锁。固定本地槽的全部物化文件，独立于可变测试对象和原题目录下的程序。 */
export async function freezeActivityEvaluation(tx: Tx, binding: Binding, expectedToken?: number | null) {
  const { activityType, referenceId, problemId } = binding
  await acquireProblemMutationLock(tx, problemId)
  const existing = await readActivityEvaluation(tx, binding)
  if (existing) return existing
  const slots = await tx.problemTestSetSlot.findMany({ where: { problemId } })
  const current = (activityType === 'training_engine' && slots.find(row => row.slot === 'EVOLVING'))
    || slots.find(row => row.slot === 'STABLE')
  if (!current || current.writerGateClosed || (expectedToken != null && expectedToken !== current.fencingToken)) {
    throw new Error('评测数据已变化或正在切换，请刷新后重试')
  }
  const content = await captureContent(tx, problemId)
  const { slot, fencingToken, graphHash, judgeConfig, judgeConfigHash, datasetManifestHash } = current
  const snapshot: Snapshot = { slot, fencingToken, graphHash, judgeConfig, judgeConfigHash, datasetManifestHash,
    content, allowedLanguages: content.allowedLanguages, materializedPath: current.materializedPath, digest: null }
  // 节点托管数据仍由原有分发服务管理，只允许完全匹配的版本执行。
  if (!judgeLocalDataMode() && !replicatedJudgeData()) {
    await assertTestSetSlotIntegrity(problemId, current)
    const source = testSetSlotAbsolutePath(problemId, current)
    const digest = await directoryDigest(source)
    snapshot.materializedPath = path.join('.activity-snapshots', digest)
    const target = testSetSlotAbsolutePath(problemId, snapshot)
    await fs.mkdir(path.dirname(target), { recursive: true })
    if (!await fs.stat(target).catch(() => null)) {
      const temp = target + '.' + randomUUID()
      try {
        await fs.cp(source, temp, { recursive: true, force: false, errorOnExist: true })
        if (await directoryDigest(temp) !== digest) throw new Error('活动评测快照复制失败')
        await fs.rename(temp, target)
      } finally {
        await fs.rm(temp, { recursive: true, force: true })
      }
    }
    snapshot.digest = digest
    await verifyActivityFiles(problemId, snapshot)
  }
  await tx.$executeRaw`INSERT INTO "ActivityEvaluationSnapshot" ("activityType", "referenceId", "problemId", snapshot)
    VALUES (${activityType}, ${referenceId}, ${problemId}, ${JSON.stringify(snapshot)}::jsonb)`
  return JSON.parse(JSON.stringify(snapshot)) as Snapshot
}

export async function assertNewPersonalReference(tx: Tx, problemId: number, userId: number) {
  await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR SHARE`
  const current = await tx.problem.findUniqueOrThrow({ where: { id: problemId }, select: {
    libraryScope: true, personalOwnerUserId: true, organizationId: true, status: true, visibility: true,
    targetPendingTransferId: true, migratedToProblemId: true, transferWriteFence: true,
  } })
  if (current.libraryScope === 'personal' && !canReferencePersonalProblem(userId, current)) {
    throw new Error('个人题目已不可引用，请刷新选题列表')
  }
}

export async function freezeAssignmentProblems(tx: Tx, assignmentId: number, userId: number, ids?: number[]) {
  const rows = await tx.assignmentProblem.findMany({
    where: { assignmentId, removedAt: null, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, problemId: true, settings: true, stableFencingToken: true, stableGraphHash: true, judgeConfigHash: true },
    orderBy: { problemId: 'asc' },
  })
  for (const row of rows) {
    await assertNewPersonalReference(tx, row.problemId, userId)
    const snapshot = await freezeActivityEvaluation(tx,
      { activityType: 'assignment', referenceId: row.id, problemId: row.problemId }, row.stableFencingToken)
    if (snapshot.graphHash !== row.stableGraphHash || snapshot.judgeConfigHash !== row.judgeConfigHash) {
      throw new Error('活动正式数据已变化，请重新选择题目')
    }
    const { content } = snapshot
    const settings = row.settings && typeof row.settings === 'object' && !Array.isArray(row.settings) ? row.settings : {}
    const statementsSnapshot = content.ProblemStatement.length ? content.ProblemStatement
      : content.statementPdfUrl || content.description ? [{ id: 'original', format: content.statementPdfUrl ? 'pdf' : 'markdown',
          fileUrl: content.statementPdfUrl, content: content.description, language: 'zh' }] : []
    await tx.assignmentProblem.update({ where: { id: row.id }, data: { settings: {
      ...settings, titleSnapshot: content.title, statementsSnapshot, attachmentsSnapshot: content.ProblemAttachment,
      statementCapturedAt: new Date().toISOString(),
    } as unknown as Prisma.InputJsonValue } })
  }
}
