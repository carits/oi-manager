import crypto from 'crypto'
import { externalDifficultyUpdate } from '../../problem/problem-difficulty-policy'
import { invalidateAutomaticProblemTags } from '../../problem/problem-tags-freshness'
import { normalizeOjPlatformKey } from '@oi-manager/shared'
import type { OjProblem } from '../../../oj-adapters'
import { prisma } from '../../../prisma'
import { canModifyProblem, canViewProblem } from '../../problem/problem.access'

export class OjFetcherQueueError extends Error {
  constructor(public readonly statusCode: number, message: string) { super(message) }
}

export async function getOjFetchCookies(platform: string): Promise<Record<string, string>> {
  const canonicalPlatform = normalizeOjPlatformKey(platform)
  if (!canonicalPlatform) return {}
  const config = await prisma.ojPlatformConfig.findUnique({ where: { platform: canonicalPlatform } })
  if (!config?.cookies) return {}
  try {
    const parsed = JSON.parse(config.cookies)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Claim one pending job using a database compare-and-set. Unlike an in-memory
 * mutex, this is safe while blue and green API/worker processes overlap.
 */
export async function claimNextOjFetchJob(platform: string) {
  const canonicalPlatform = normalizeOjPlatformKey(platform)
  if (!canonicalPlatform) return null
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = await prisma.ojFetchJob.findFirst({
      where: { platform: canonicalPlatform, status: 'pending' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    })
    if (!candidate) return null
    const claimed = await prisma.ojFetchJob.updateMany({
      where: { id: candidate.id, status: 'pending' },
      data: { status: 'fetching', message: null, updatedAt: new Date() },
    })
    if (claimed.count === 1) return { ...candidate, status: 'fetching' }
  }
  return null
}

export async function recoverStaleOjFetchJobs(maxAgeMs = 15 * 60_000) {
  const cutoff = new Date(Date.now() - maxAgeMs)
  const recovered = await prisma.ojFetchJob.updateMany({
    where: { status: 'fetching', updatedAt: { lt: cutoff } },
    data: { status: 'pending', message: '后台进程中断，任务已自动重新排队', updatedAt: new Date() },
  })
  return recovered.count
}

export async function touchOjFetchJob(id: string) {
  await prisma.ojFetchJob.updateMany({
    where: { id, status: 'fetching' },
    data: { updatedAt: new Date() },
  })
}

export async function listPendingOjFetchPlatforms() {
  const rows = await prisma.ojFetchJob.findMany({
    where: { status: 'pending' },
    distinct: ['platform'],
    select: { platform: true },
    orderBy: { platform: 'asc' },
  })
  return rows.map(row => row.platform)
}

export async function failOjFetchJob(id: string, message: string) {
  await prisma.ojFetchJob.updateMany({
    where: { id, status: 'fetching' },
    data: { status: 'waiting_user', message: '自动抓取失败，请上传题面：' + message, updatedAt: new Date() },
  })
}

export async function completeOjFetchJob(
  id: string,
  problemId: string,
  hasAttachment: boolean,
  attachmentStatus: string | null = null,
  message: string | null = null,
) {
  await prisma.ojFetchJob.updateMany({
    where: { id, status: 'fetching' },
    data: {
      status: 'success',
      createdProblemId: problemId,
      hasAttachment,
      attachmentStatus,
      message,
      updatedAt: new Date(),
    },
  })
}

export async function updateOjFetchAttachmentStatus(id: string, status: string, message: string | null = null) {
  await prisma.ojFetchJob.updateMany({
    where: { id, status: { in: ['fetching', 'success'] } },
    data: { attachmentStatus: status, message, updatedAt: new Date() },
  })
}

/**
 * A statement can be uploaded through the problem-management API without going
 * through the OJ worker. Reconcile those rows so the corresponding fetch job
 * does not remain pending forever or get fetched a second time.
 */
export async function reconcileExistingOjFetchJobs(limit = 200) {
  const safeLimit = Math.min(500, Math.max(1, Math.floor(Number(limit) || 1)))
  const sql = [
    'SELECT j.id, p.id AS "createdProblemId"',
    'FROM "OjFetchJob" j',
    'JOIN "Problem" p ON p.platform = j.platform',
    '  AND p."problemId" = j."problemId"',
    '  AND p."libraryScope" = \'platform\'',
    'WHERE j.status = \'pending\'',
    // Placeholder Codeforces rows contain a non-empty description, but their
    // title proves they were never successfully parsed from the source page.
    // Keep them in the queue so the adapter can refresh the real title.
    '  AND NOT (j.platform = \'codeforces\' AND p.title ~ \'^CF[0-9]+[A-Za-z0-9]* 题目$\')',
    '  AND (',
    '    COALESCE(BTRIM(p.description), \'\') <> \'\'',
    '    OR p."statementPdfUrl" IS NOT NULL',
    '    OR EXISTS (',
    '      SELECT 1 FROM "ProblemStatement" s',
    '      WHERE s."problemId" = p.id',
    '        AND (COALESCE(BTRIM(s.content), \'\') <> \'\' OR s."fileUrl" IS NOT NULL)',
    '    )',
    '  )',
    'ORDER BY j."createdAt" ASC, j.id ASC',
    'LIMIT $1',
  ].join('\n')
  const matches = await prisma.$queryRawUnsafe<Array<{ id: string; createdProblemId: number }>>(sql, safeLimit)
  if (!matches.length) return { scanned: 0, reconciled: 0 }

  let reconciled = 0
  await prisma.$transaction(async tx => {
    for (const match of matches) {
      const result = await tx.ojFetchJob.updateMany({
        where: { id: match.id, status: 'pending' },
        data: {
          // The problem already has a usable statement, so this fetch job
          // completed successfully even though it did not create a new row.
          status: 'success',
          createdProblemId: String(match.createdProblemId),
          message: '题面已存在，任务已完成',
          updatedAt: new Date(),
        },
      })
      reconciled += result.count
    }
  })
  return { scanned: matches.length, reconciled }
}

function statementRows(problemId: number, problemData: OjProblem) {
  return (problemData.statements || []).map(statement => ({
    id: crypto.randomUUID(),
    problemId,
    type: statement.type,
    format: statement.format,
    language: statement.language || null,
    content: statement.content || null,
    fileUrl: statement.fileUrl || null,
    isVisible: statement.isVisible,
  }))
}

// 只有适配器抓取的结果可首次入库。人工补题面在同一事务中检查已有记录，禁止回退到创建。
export function persistFetchedProblem(platform: string, remoteProblemId: string, problemData: OjProblem) {
  return saveOjStatement(platform, remoteProblemId, problemData, 'sync')
}

export function updateExistingOjStatement(platform: string, remoteProblemId: string, problemData: OjProblem) {
  return saveOjStatement(platform, remoteProblemId, problemData, 'manual')
}

async function saveOjStatement(platform: string, remoteProblemId: string, problemData: OjProblem, origin: 'sync' | 'manual') {
  const canonicalPlatform = normalizeOjPlatformKey(platform)
  if (!canonicalPlatform || canonicalPlatform === 'carits'
    || normalizeOjPlatformKey(problemData.source.platform) !== canonicalPlatform
    || problemData.source.problemId !== remoteProblemId) {
    throw new OjFetcherQueueError(400, '外部题目来源与同步任务不一致')
  }
  return prisma.$transaction(async tx => {
    let existing = await tx.problem.findFirst({
      where: { libraryScope: 'platform', platform: canonicalPlatform, problemId: remoteProblemId },
    })
    if (existing) {
      await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${existing.id} FOR UPDATE`
      existing = await tx.problem.findUnique({ where: { id: existing.id } })
    }
    const pdfStatement = problemData.statements?.find(statement => statement.format === 'pdf' && statement.fileUrl)
    const common = {
      title: problemData.title,
      description: problemData.description,
      statementType: pdfStatement ? 'pdf' : 'markdown',
      statementPdfUrl: pdfStatement?.fileUrl || null,
      timeLimit: problemData.timeLimit,
      memoryLimit: problemData.memoryLimit,
      ...externalDifficultyUpdate(existing, canonicalPlatform, problemData.difficulty),
      allowedLanguages: problemData.allowedLanguages ? JSON.stringify(problemData.allowedLanguages) : null,
    }

    let problemId: number
    let created = false
    if (existing) {
      problemId = existing.id
      await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR UPDATE`
      await tx.problem.update({ where: { id: problemId }, data: common })
      if (existing.description !== common.description || existing.statementType !== common.statementType || existing.statementPdfUrl !== common.statementPdfUrl) await invalidateAutomaticProblemTags(tx, problemId)
    } else {
      if (origin !== 'sync') throw new OjFetcherQueueError(409, '请先通过系统同步原题，人工补充题面不能创建外部题目')
      const owner = await tx.user.findFirst({
        where: { role: { in: ['super_admin', 'platform_admin'] }, status: 'active' },
        orderBy: { createdAt: 'asc' },
      })
      if (!owner) throw new Error('没有可用的管理员用户作为题目所有者')
      created = true
      const createdProblem = await tx.problem.create({
        data: {
          platform: canonicalPlatform,
          problemId: remoteProblemId,
          ...common,
          ojBindings: JSON.stringify([{ platform: canonicalPlatform, problemId: remoteProblemId, url: problemData.source.url }]),
          visibility: 'public',
          ownerType: 'admin',
          ownerId: owner.id,
          libraryScope: 'platform',
          libraryKey: 'platform',
          organizationId: null,
          status: 'published',
          publishedAt: new Date(),
        },
      })
      problemId = createdProblem.id
    }

    const statements = statementRows(problemId, problemData)
    // 同内容刷新保留官方版本身份，避免先删后建使有效评价无故失效。
    const previousStatements = created ? [] : await tx.problemStatement.findMany({ where: { problemId } })
    const keptIds: string[] = []
    for (const statement of statements) {
      const previous = previousStatements.find(item => item.type === statement.type && item.format === statement.format && item.language === statement.language)
      if (previous) {
        keptIds.push(previous.id)
        if (previous.content !== statement.content || previous.fileUrl !== statement.fileUrl || previous.isVisible !== statement.isVisible) {
          await tx.problemStatement.update({ where: { id: previous.id }, data: {
            content: statement.content, fileUrl: statement.fileUrl, isVisible: statement.isVisible,
          } })
        }
      } else {
        keptIds.push(statement.id)
        await tx.problemStatement.create({ data: statement })
      }
    }
    if (!created) await tx.problemStatement.deleteMany({ where: { problemId, id: { notIn: keptIds } } })
    const oldImageIds = created ? [] : (await tx.file.findMany({
      where: { ownerType: 'problem', ownerId: String(problemId), category: 'image' },
      select: { id: true },
    })).map(file => file.id)
    return { problemId, created, oldImageIds, statementCount: statements.length }
  })
}

export async function getProblemStatementsForImageProcessing(problemId: number) {
  return prisma.problemStatement.findMany({ where: { problemId } })
}

export async function updateFetchedProblemDescription(problemId: number, description: string) {
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${problemId} FOR UPDATE`
    const previous = await tx.problem.findUnique({ where: { id: problemId }, select: { description: true } })
    await tx.problem.update({ where: { id: problemId }, data: { description } })
    if (previous?.description !== description) await invalidateAutomaticProblemTags(tx, problemId)
  })
}

export async function updateFetchedStatementContent(statementId: string, content: string) {
  await prisma.$transaction(async tx => {
    const statement = await tx.problemStatement.findUnique({ where: { id: statementId } })
    if (!statement) throw new OjFetcherQueueError(404, '题面不存在')
    await tx.$queryRaw`SELECT id FROM "Problem" WHERE id = ${statement.problemId} FOR UPDATE`
    await tx.problemStatement.update({ where: { id: statementId }, data: { content } })
    if (statement.isVisible && statement.content !== content) await invalidateAutomaticProblemTags(tx, statement.problemId)
  })
}

export async function requireModifiableProblem(user: any, problemId: number) {
  const problem = await prisma.problem.findUnique({ where: { id: problemId } })
  if (!problem || !canViewProblem(user, problem)) throw new OjFetcherQueueError(404, '题目不存在')
  if (!canModifyProblem(user, problem)) throw new OjFetcherQueueError(403, '没有权限修改该题目')
  return problem
}

export async function replaceProblemAttachment(
  problemId: number,
  filename: string,
  fileSize: number,
  fileUrl: string,
  description: string,
) {
  return prisma.$transaction(async tx => {
    const existing = await tx.problemAttachment.findFirst({ where: { problemId, fileName: filename } })
    if (existing) await tx.problemAttachment.delete({ where: { id: existing.id } })
    const attachment = await tx.problemAttachment.create({
      data: { problemId, fileName: filename, fileSize, fileUrl, description },
    })
    return {
      attachment,
      oldFileId: existing?.fileUrl?.startsWith('/api/files/') ? existing.fileUrl.split('/')[3] : null,
    }
  })
}

export async function findExistingProblemImage(problemId: number, filename: string) {
  return prisma.file.findFirst({
    where: { ownerType: 'problem', ownerId: String(problemId), category: 'image', originalName: filename },
    select: { id: true },
  })
}
