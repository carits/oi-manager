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
  fallbackCategory: 'pdf' | 'attachment' | 'image',
  cache: Map<string, { fileId: number; url: string; result: any }>,
) {
  if (!url) return null
  const cached = cache.get(url)
  if (cached) return cached
  const sourceFile = await findManagedFile(url)
  if (!sourceFile || sourceFile.category === 'testdata') return null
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

export async function copySchoolProblemToPlatform(sourceId: string, userId: string, options: CopyOptions) {
  const numericSourceId = Number(sourceId)
  const numericUserId = Number(userId)
  if (![numericSourceId, numericUserId].every(value => Number.isSafeInteger(value) && value > 0)) return null
  const source = options.frozenSource
  if (!source || source.libraryScope !== 'school') return null
  const libraryKey = problemLibraryKey('platform')
  const existing = await prisma.problem.findUnique({
    where: { libraryKey_platform_problemId: { libraryKey, platform: source.platform, problemId: source.problemId } },
  })
  const candidate = await prisma.platformAdmissionCandidate.findUnique({ where: { admissionId: options.admissionId } })
  if (existing && candidate?.targetProblemId !== existing.id) return { existing, created: null, skippedFiles: [] as string[] }

  const targetData = {
    data: {
      platform: source.platform,
      problemId: source.problemId,
      title: source.title,
      description: source.description,
      statementType: source.statementType,
      solutionType: source.solutionType,
      solutionMarkdown: source.solutionMarkdown,
      solutionVisible: false,
      difficulty: source.difficulty,
      difficultyLegacy: source.difficultyLegacy ?? source.difficulty,
      ...(source.difficultyExternalRatings !== null ? { difficultyExternalRatings: source.difficultyExternalRatings } : {}),
      difficultyStatus: 'PENDING',
      difficultyRevision: 0,
      timeLimit: source.timeLimit,
      memoryLimit: source.memoryLimit,
      judgeConfig: source.judgeConfig,
      problemType: source.problemType,
      visibility: 'public',
      ownerType: 'admin',
      ownerId: numericUserId,
      libraryScope: 'platform',
      libraryKey,
      organizationId: null,
      sourceProblemId: source.id,
      status: 'draft',
      allowedLanguages: source.allowedLanguages,
      ojBindings: source.ojBindings,
    },
  }
  const target = existing || await prisma.$transaction(async tx => {
    {
      await tx.$queryRaw`SELECT "admissionId" FROM "PlatformAdmissionCandidate" WHERE "admissionId" = ${options.admissionId} FOR UPDATE`
      const locked = await tx.platformAdmissionCandidate.findUniqueOrThrow({ where: { admissionId: options.admissionId } })
      if (locked.leaseToken !== options.leaseToken || !locked.leaseExpiresAt || locked.leaseExpiresAt <= new Date()) throw new Error('ADMISSION_COPY_LEASE_LOST')
      if (locked.targetProblemId) return tx.problem.findUniqueOrThrow({ where: { id: locked.targetProblemId } })
    }
    const created = await tx.problem.create(targetData)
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
      const clonedFile = statement.fileUrl ? await cloneManagedFile(statement.fileUrl, String(target.id), 'pdf', assets) : null
      if (statement.fileUrl && !clonedFile) skippedFiles.push(statement.fileUrl)
      const statementId = crypto.createHash('sha256').update(options.admissionId + ':' + statement.id).digest('hex')
      const data = {
          problemId: target.id, type: statement.type, format: statement.format,
          language: statement.language, content: await cloneContentAssets(statement.content, String(target.id), assets),
          fileUrl: clonedFile?.url || null, isVisible: statement.isVisible,
      }
      await write(tx => tx.problemStatement.upsert({ where: { id: statementId }, create: { id: statementId, ...data }, update: data }))
    }
    for (const attachment of source.ProblemAttachment) {
      const clonedFile = await cloneManagedFile(attachment.fileUrl, String(target.id), 'attachment', assets)
      if (!clonedFile) { skippedFiles.push(attachment.fileUrl); continue }
      await write(async tx => {
        if (await tx.problemAttachment.findFirst({ where: { problemId: target.id, fileName: attachment.fileName, fileUrl: clonedFile.url } })) return
        await tx.problemAttachment.create({ data: { problemId: target.id, fileName: attachment.fileName, fileSize: clonedFile.result.fileSize, fileUrl: clonedFile.url, description: attachment.description } })
      })
    }
    const statementPdf = source.statementPdfUrl ? await cloneManagedFile(source.statementPdfUrl, String(target.id), 'pdf', assets) : null
    const solutionPdf = source.solutionPdfUrl ? await cloneManagedFile(source.solutionPdfUrl, String(target.id), 'pdf', assets) : null
    if (source.statementPdfUrl && !statementPdf) skippedFiles.push(source.statementPdfUrl)
    if (source.solutionPdfUrl && !solutionPdf) skippedFiles.push(source.solutionPdfUrl)
    const description = await cloneContentAssets(source.description, String(target.id), assets)
    const solutionMarkdown = await cloneContentAssets(source.solutionMarkdown, String(target.id), assets)
    await write(tx => tx.problem.update({ where: { id: target.id }, data: { description, solutionMarkdown, statementPdfUrl: statementPdf?.url || null, solutionPdfUrl: solutionPdf?.url || null } }))
    return { existing: null, created: await prisma.problem.findUniqueOrThrow({ where: { id: target.id } }), skippedFiles, testdataOperationId: null }
  } finally {
    assetCheckpoints.delete(assets)
  }
}

async function cloneContentAssets(
  content: string | null,
  ownerId: string,
  cache: Map<string, { fileId: number; url: string; result: any }>,
) {
  if (!content) return content
  const urls = new Set<string>()
  const pattern = /\/api\/files\/[^\s)'"<>]+\/(?:public|download)|\/uploads\/[^\s)'"<>]+/g
  for (const match of content.matchAll(pattern)) urls.add(match[0])
  let rewritten = content
  for (const url of urls) {
    const cloned = await cloneManagedFile(url, ownerId, 'image', cache)
    if (cloned) rewritten = rewritten.split(url).join(cloned.url)
    else if (assetCheckpoints.has(cache)) throw new Error('ADMISSION_CONTENT_ASSET_MISSING')
  }
  return rewritten
}

export async function copyPlatformProblemToSchool(sourceId: string, userId: string, organizationId: string) {
  const numericSourceId = Number(sourceId)
  const numericUserId = Number(userId)
  const numericOrganizationId = Number(organizationId)
  if (![numericSourceId, numericUserId, numericOrganizationId].every(value => Number.isSafeInteger(value) && value > 0)) return null
  const source = await prisma.problem.findUnique({
    where: { id: numericSourceId },
    include: {
      ProblemStatement: true,
      ProblemAttachment: true,
      TestdataFile: true,
    },
  })
  if (!source || source.libraryScope !== 'platform' || source.status !== 'published') return null

  const libraryKey = problemLibraryKey('school', numericOrganizationId)
  const existing = await prisma.problem.findUnique({
    where: { libraryKey_platform_problemId: { libraryKey, platform: source.platform, problemId: source.problemId } },
  })
  if (existing) return { existing, created: null, skippedFiles: [] as string[] }

  const target = await prisma.problem.create({
    data: {
      platform: source.platform,
      problemId: source.problemId,
      title: source.title,
      description: source.description,
      statementType: source.statementType,
      solutionType: source.solutionType,
      solutionMarkdown: source.solutionMarkdown,
      solutionVisible: false,
      difficulty: source.difficulty,
      difficultyLegacy: source.difficultyLegacy ?? source.difficulty,
      ...(source.difficultyExternalRatings !== null ? { difficultyExternalRatings: source.difficultyExternalRatings } : {}),
      difficultyStatus: 'PENDING',
      difficultyRevision: 0,
      timeLimit: source.timeLimit,
      memoryLimit: source.memoryLimit,
      judgeConfig: source.judgeConfig,
      problemType: source.problemType,
      visibility: 'private',
      ownerType: 'teacher',
      ownerId: numericUserId,
      libraryScope: 'school',
      libraryKey,
      organizationId: numericOrganizationId,
      sourceProblemId: source.id,
      status: 'draft',
      allowedLanguages: source.allowedLanguages,
      ojBindings: source.ojBindings,
    },
  })
  const targetId = target.id

  const skippedFiles: string[] = []
  const operationRequestHash = crypto.createHash('sha256').update(JSON.stringify({ sourceProblemId: source.id, targetProblemId: targetId, files: source.TestdataFile.map(file => ({ filename: file.filename, size: file.size, sha256: file.sha256 })) })).digest('hex')
  const sourceHome = await prisma.problemJudgeHome.findUnique({ where: { problemId: source.id }, select: { homeEpoch: true, currentInventorySnapshotId: true } })
  const copyOperation = await prisma.testdataOperation.create({
    data: {
      problemId: targetId,
      sourceProblemId: source.id,
      kind: 'IMPORT',
      requestHash: operationRequestHash,
      source: 'problem-copy',
      state: 'REQUESTED',
      homeEpoch: sourceHome?.homeEpoch,
      metadata: { sourceInventorySnapshotId: sourceHome?.currentInventorySnapshotId ?? null, fileCount: source.TestdataFile.length },
    },
  })
  const clonedFiles = new Map<string, { fileId: number; url: string; result: any }>()
  try {
    for (const statement of source.ProblemStatement) {
      const clonedFile = statement.fileUrl
        ? await cloneManagedFile(statement.fileUrl, String(targetId), 'pdf', clonedFiles)
        : null
      if (statement.fileUrl && !clonedFile) skippedFiles.push(statement.fileUrl)
      await prisma.problemStatement.create({
        data: {
          id: crypto.randomUUID(),
          problemId: targetId,
          type: statement.type,
          format: statement.format,
          language: statement.language,
          content: await cloneContentAssets(statement.content, String(targetId), clonedFiles),
          fileUrl: clonedFile?.url || null,
          isVisible: statement.isVisible,
        },
      })
    }

    for (const attachment of source.ProblemAttachment) {
      const clonedFile = await cloneManagedFile(attachment.fileUrl, String(targetId), 'attachment', clonedFiles)
      if (!clonedFile) {
        skippedFiles.push(attachment.fileUrl)
        continue
      }
      await prisma.problemAttachment.create({
        data: {
          problemId: targetId,
          fileName: attachment.fileName,
          fileSize: clonedFile.result.fileSize,
          fileUrl: clonedFile.url,
          description: attachment.description,
        },
      })
    }

    const statementPdf = source.statementPdfUrl
      ? await cloneManagedFile(source.statementPdfUrl, String(targetId), 'pdf', clonedFiles)
      : null
    const solutionPdf = source.solutionPdfUrl
      ? await cloneManagedFile(source.solutionPdfUrl, String(targetId), 'pdf', clonedFiles)
      : null
    if (source.statementPdfUrl && !statementPdf) skippedFiles.push(source.statementPdfUrl)
    if (source.solutionPdfUrl && !solutionPdf) skippedFiles.push(source.solutionPdfUrl)
    await prisma.problem.update({
      where: { id: targetId },
      data: {
        description: await cloneContentAssets(source.description, String(targetId), clonedFiles),
        solutionMarkdown: await cloneContentAssets(source.solutionMarkdown, String(targetId), clonedFiles),
        statementPdfUrl: statementPdf?.url || null,
        solutionPdfUrl: solutionPdf?.url || null,
      },
    })

    if (source.TestdataFile.length > 0) skippedFiles.push(`testdata:ASYNC_IMPORT:${source.TestdataFile.length}`)
    await prisma.testdataOperation.update({ where: { id: copyOperation.id }, data: { state: 'VERIFYING' } })

    return {
      existing: null,
      created: await prisma.problem.findUnique({ where: { id: targetId } }),
      skippedFiles,
      testdataOperationId: copyOperation.id,
    }
  } catch (error) {
    await prisma.testdataOperation.update({ where: { id: copyOperation.id }, data: { state: 'FAILED', errorCode: error instanceof Error ? error.name : 'COPY_FAILED' } }).catch(() => {})
    await prisma.problem.update({ where: { id: targetId }, data: { status: 'archived' } }).catch(() => {})
    throw error
  }
}
