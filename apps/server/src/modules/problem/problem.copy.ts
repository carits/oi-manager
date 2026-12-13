import crypto from 'crypto'
import { prisma } from '../../prisma'
import type { Prisma } from '@prisma/client'
import { fileService } from '../../lib/storage'
import { problemLibraryKey } from './problem.access'

type CopyOptions = { admissionId: string; frozenSource: any; leaseToken: string; assets: Map<string, { fileId: number; url: string; result: any }>; saveAssets: () => Promise<void> }
const assetCheckpoints = new WeakMap<Map<string, { fileId: number; url: string; result: any }>, () => Promise<void>>()

function fileIdFromUrl(url?: string | null): number | null {
  if (!url) return null
  const value = url.match(/^\/api\/files\/([^/]+)\/(?:public|download)$/)?.[1]
  const id = value ? Number(value) : NaN
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

async function findManagedFile(url: string | null) {
  if (!url) return null
  const fileId = fileIdFromUrl(url)
  if (fileId) return fileService.getFile(fileId)
  const uploaded = url.match(/^\/uploads\/(.+)\/([^/]+)$/)
  if (!uploaded) return null
  return prisma.file.findFirst({
    where: {
      relativePath: decodeURIComponent(uploaded[1]),
      fileName: decodeURIComponent(uploaded[2]),
      status: 'active',
    },
  })
}

async function cloneManagedFile(
  url: string | null,
  ownerId: string,
  sourceOwnerId: string,
  fallbackCategory: 'pdf' | 'attachment' | 'image',
  cache: Map<string, { fileId: number; url: string; result: any }>,
) {
  if (!url) return null
  const cached = cache.get(url)
  if (cached) return cached
  const sourceFile = await findManagedFile(url)
  if (!sourceFile || sourceFile.ownerType !== 'problem' || sourceFile.ownerId !== sourceOwnerId || sourceFile.status !== 'active' || !['attachment','image','pdf'].includes(sourceFile.category)) return null
  const category = ['pdf', 'attachment', 'image'].includes(sourceFile.category)
    ? sourceFile.category as 'pdf' | 'attachment' | 'image'
    : fallbackCategory
  const fileId = sourceFile.id
  const source = await fileService.download(fileId)
  const cloned = await fileService.upload(source.buffer, {
    category,
    ownerType: 'problem',
    ownerId,
    originalName: source.originalName,
    mimeType: source.mimeType,
    isPublic: false,
  })
  const result = { fileId: cloned.id, url: `/api/files/${cloned.id}/download`, result: cloned }
  cache.set(url, result)
  await assetCheckpoints.get(cache)?.()
  return result
}

async function allocatePlatformInternalProblemId(tx: Prisma.TransactionClient, libraryKey: string, platform: 'local' | 'carits', preferred: string): Promise<string> {
  const existingPreferred = await tx.problem.findUnique({
    where: { libraryKey_platform_problemId: { libraryKey, platform, problemId: preferred } },
    select: { id: true },
  })
  if (!existingPreferred) return preferred
  const existingRows = await tx.problem.findMany({
    where: { libraryKey, platform },
    select: { problemId: true },
  })
  const used = new Set(existingRows.map(item => item.problemId))
  if (platform === 'carits') {
    let maxNumber = 1000
    for (const id of used) {
      const parsed = Number(id)
      if (Number.isSafeInteger(parsed) && parsed >= maxNumber) maxNumber = parsed + 1
    }
    while (used.has(String(maxNumber))) maxNumber += 1
    return String(maxNumber)
  }
  let maxNumber = 1000
  for (const id of used) {
    const match = id.match(/^P(\d+)$/i)
    if (match) {
      const parsed = Number(match[1])
      if (Number.isSafeInteger(parsed) && parsed >= maxNumber) maxNumber = parsed + 1
    }
  }
  while (used.has(`P${maxNumber}`)) maxNumber += 1
  return `P${maxNumber}`
}

export async function copySchoolProblemToPlatform(sourceId: string, userId: string, options: CopyOptions) {
  const numericSourceId = Number(sourceId)
  const numericUserId = Number(userId)
  if (![numericSourceId, numericUserId].every(value => Number.isSafeInteger(value) && value > 0)) return null
  const source = options.frozenSource
  if (!source || source.id !== numericSourceId || !['school', 'personal'].includes(source.libraryScope)) return null
  const libraryKey = problemLibraryKey('platform')
  const candidate = await prisma.platformAdmissionCandidate.findUnique({ where: { admissionId: options.admissionId } })
  const existingByTarget = candidate?.targetProblemId
    ? await prisma.problem.findUnique({ where: { id: candidate.targetProblemId } })
    : null
  const existingByKey = existingByTarget || await prisma.problem.findUnique({
    where: { libraryKey_platform_problemId: { libraryKey, platform: source.platform, problemId: source.problemId } },
  })
  const canAutoAllocateInternal = source.platform === 'local' || source.platform === 'carits'
  if (existingByKey && candidate?.targetProblemId !== existingByKey.id && !canAutoAllocateInternal) {
    return { existing: existingByKey, created: null, skippedFiles: [] as string[] }
  }

  const target = existingByTarget || await prisma.$transaction(async tx => {
    {
      await tx.$queryRaw`SELECT "admissionId" FROM "PlatformAdmissionCandidate" WHERE "admissionId" = ${options.admissionId} FOR UPDATE`
      const locked = await tx.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId: options.admissionId } })
      if (locked.leaseToken !== options.leaseToken || !locked.leaseExpiresAt || locked.leaseExpiresAt <= new Date()) throw new Error('ADMISSION_COPY_LEASE_LOST')
      if (locked.targetProblemId) return tx.problem.findUniqueOrThrow({ where: { id: locked.targetProblemId } })
    }
    const targetProblemId = canAutoAllocateInternal
      ? await allocatePlatformInternalProblemId(tx, libraryKey, source.platform as 'local' | 'carits', source.problemId)
      : source.problemId
    const created = await tx.problem.create({
      data: {
        platform: source.platform,
        problemId: targetProblemId,
        title: source.title,
        description: source.description,
        statementType: source.statementType,
        solutionType: source.solutionType,
        solutionMarkdown: source.solutionMarkdown,
        solutionVisible: false,
        difficulty: source.difficulty,
        ...(source.difficultyExternalRatings !== null && source.difficultyExternalRatings !== undefined ? { difficultyExternalRatings: source.difficultyExternalRatings } : {}),
        difficultyStatus: source.difficulty ? 'CONFIRMED' : 'PENDING',
        difficultyRevision: 0,
        timeLimit: source.timeLimit,
        memoryLimit: source.memoryLimit,
        judgeConfig: source.judgeConfig,
        problemType: source.problemType,
        visibility: 'private',
        ownerType: 'admin',
        createdByUserId: numericUserId,
        ownerId: numericUserId,
        libraryScope: 'platform',
        libraryKey,
        organizationId: null,
        sourceProblemId: source.id,
        status: 'draft',
        allowedLanguages: source.allowedLanguages,
        ojBindings: source.ojBindings,
      },
    })
    await tx.platformAdmissionCandidate.update({ where: { admissionId: options.admissionId }, data: { targetProblemId: created.id } })
    return created
  })
  const skippedFiles: string[] = []
  const assets = options.assets
  assetCheckpoints.set(assets, options.saveAssets)
  const write = async <T>(action: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT "admissionId" FROM "PlatformAdmissionCandidate" WHERE "admissionId" = ${options.admissionId} FOR UPDATE`
    const locked = await tx.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId: options.admissionId } })
    if (locked.leaseToken !== options.leaseToken || !locked.leaseExpiresAt || locked.leaseExpiresAt <= new Date()) throw new Error('ADMISSION_COPY_LEASE_LOST')
    return action(tx)
  })
  try {
    for (const statement of source.ProblemStatement) {
      const clonedFile = statement.fileUrl ? await cloneManagedFile(statement.fileUrl, String(target.id), String(source.id), 'pdf', assets) : null
      if (statement.fileUrl && !clonedFile) skippedFiles.push(statement.fileUrl)
      const statementId = crypto.createHash('sha256').update(options.admissionId + ':' + statement.id).digest('hex')
      const data = {
          problemId: target.id, type: statement.type, format: statement.format,
          language: statement.language, content: await cloneContentAssets(statement.content, String(target.id), String(source.id), assets),
          fileUrl: clonedFile?.url || null, isVisible: statement.isVisible,
      }
      await write(tx => tx.problemStatement.upsert({ where: { id: statementId }, create: { id: statementId, ...data }, update: data }))
    }
    for (const attachment of source.ProblemAttachment) {
      const clonedFile = await cloneManagedFile(attachment.fileUrl, String(target.id), String(source.id), 'attachment', assets)
      if (!clonedFile) { skippedFiles.push(attachment.fileUrl); continue }
      await write(async tx => {
        if (await tx.problemAttachment.findFirst({ where: { problemId: target.id, fileName: attachment.fileName, fileUrl: clonedFile.url } })) return
        await tx.problemAttachment.create({ data: { problemId: target.id, fileName: attachment.fileName, fileSize: clonedFile.result.fileSize, fileUrl: clonedFile.url, description: attachment.description } })
      })
    }
    const statementPdf = source.statementPdfUrl ? await cloneManagedFile(source.statementPdfUrl, String(target.id), String(source.id), 'pdf', assets) : null
    const solutionPdf = source.solutionPdfUrl ? await cloneManagedFile(source.solutionPdfUrl, String(target.id), String(source.id), 'pdf', assets) : null
    if (source.statementPdfUrl && !statementPdf) skippedFiles.push(source.statementPdfUrl)
    if (source.solutionPdfUrl && !solutionPdf) skippedFiles.push(source.solutionPdfUrl)
    const description = await cloneContentAssets(source.description, String(target.id), String(source.id), assets)
    const solutionMarkdown = await cloneContentAssets(source.solutionMarkdown, String(target.id), String(source.id), assets)
    await write(async tx => {
      await tx.problem.update({ where: { id: target.id }, data: { description, solutionMarkdown, statementPdfUrl: statementPdf?.url || null, solutionPdfUrl: solutionPdf?.url || null } })
      const frozenTags = Array.isArray(source.TagAssignments) ? source.TagAssignments : []
      for (const tagRow of frozenTags) {
        if (!tagRow?.tagId || !tagRow?.taxonomyId || !tagRow?.scopeKey || !tagRow?.role || !tagRow?.source) continue
        await tx.problemTagAssignment.upsert({
          where: { problemId_tagId_scopeKey: { problemId: target.id, tagId: Number(tagRow.tagId), scopeKey: String(tagRow.scopeKey) } },
          create: {
            problemId: target.id,
            tagId: Number(tagRow.tagId),
            scopeKey: String(tagRow.scopeKey),
            role: tagRow.role,
            source: tagRow.source,
            confidence: tagRow.confidence ?? null,
            evidence: (tagRow.evidence ?? { copiedFromProblemId: source.id, admissionId: options.admissionId }) as Prisma.InputJsonValue,
            status: tagRow.status === 'APPROVED' ? 'APPROVED' : 'PROPOSED',
            taxonomyId: Number(tagRow.taxonomyId),
            proposedBy: numericUserId,
            reviewedBy: tagRow.status === 'APPROVED' ? numericUserId : null,
            reviewedAt: tagRow.status === 'APPROVED' ? new Date() : null,
          },
          update: {},
        })
      }
    })
    return { existing: null, created: await prisma.problem.findUniqueOrThrow({ where: { id: target.id } }), skippedFiles, testdataOperationId: null }
  } finally {
    assetCheckpoints.delete(assets)
  }
}

async function cloneContentAssets(
  content: string | null,
  ownerId: string,
  sourceOwnerId: string,
  cache: Map<string, { fileId: number; url: string; result: any }>,
) {
  if (!content) return content
  const urls = new Set<string>()
  const pattern = /\/api\/files\/[^\s)'"<>]+\/(?:public|download)|\/uploads\/[^\s)'"<>]+/g
  for (const match of content.matchAll(pattern)) urls.add(match[0])
  let rewritten = content
  for (const url of urls) {
    const cloned = await cloneManagedFile(url, ownerId, sourceOwnerId, 'image', cache)
    if (cloned) rewritten = rewritten.split(url).join(cloned.url)
    else if (assetCheckpoints.has(cache)) throw new Error('ADMISSION_CONTENT_ASSET_MISSING')
  }
  return rewritten
}
