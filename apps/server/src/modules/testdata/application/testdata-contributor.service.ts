import { prisma } from '../../../prisma'

export type TestdataContributorSummary = {
  id: string
  username: string
}

export function parseContributorUserId(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  return null
}

export async function resolveUsersByIds(userIds: Iterable<number | null | undefined>): Promise<Map<number, TestdataContributorSummary>> {
  const unique = [...new Set([...userIds].filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0))]
  if (!unique.length) return new Map()
  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, username: true },
  })
  return new Map(users.map(user => [user.id, { id: String(user.id), username: user.username }]))
}

type FileAttributionInput = {
  id: number
  filename: string
  sha256?: string | null
  contributorUserId?: number | null
}

type TestcaseAttributionInput = {
  id: number
  inputFileId: number
  outputFileId: number
  inputSha256?: string | null
  outputSha256?: string | null
  hackerId?: string | null
  contributorUserId?: number | null
}

function extractOperationFiles(metadata: unknown): Array<{ filename?: string; sha256?: string }> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return []
  const rawFiles = (metadata as Record<string, unknown>).files
  if (!Array.isArray(rawFiles)) return []
  return rawFiles.filter((item): item is { filename?: string; sha256?: string } => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
}

/**
 * 为题目的测试数据文件、配对与测试点统一解析贡献者用户名。
 *
 * 优先级：显式写入的 contributorUserId -> Hack 提交者 -> V2 数据贡献记录 ->
 * 候选数据/生成任务创建者 -> 上传导入操作人 -> 题目创建者/所有者兜底。
 */
export async function resolveProblemTestdataContributors(
  problemId: number,
  files: FileAttributionInput[],
  testcases: TestcaseAttributionInput[],
) {
  const [problem, works, candidates, generationCases, operations] = await Promise.all([
    prisma.problem.findUnique({
      where: { id: problemId },
      select: { createdByUserId: true, personalOwnerUserId: true, ownerId: true },
    }),
    prisma.dataContributionWork.findMany({
      where: { problemId, contributorUserId: { not: null } },
      select: { inputSha256: true, outputSha256: true, contributorUserId: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.testcaseCandidate.findMany({
      where: { problemId },
      select: { promotedTestcaseId: true, inputSha256: true, outputSha256: true, createdBy: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.problemDataGenerationCase.findMany({
      where: { Job: { problemId } },
      select: { promotedTestcaseId: true, inputSha256: true, outputSha256: true, Job: { select: { createdBy: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.testdataOperation.findMany({
      where: { problemId, kind: { in: ['UPLOAD', 'IMPORT'] }, actorUserId: { not: null } },
      select: { actorUserId: true, metadata: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
  ])

  const fallbackUserId = parseContributorUserId(problem?.createdByUserId)
    ?? parseContributorUserId(problem?.personalOwnerUserId)
    ?? parseContributorUserId(problem?.ownerId)

  const byTestcaseId = new Map<number, number>()
  const byPairSha = new Map<string, number>()
  const byFileSha = new Map<string, number>()
  const byFilename = new Map<string, number>()

  for (const work of works) {
    const uid = parseContributorUserId(work.contributorUserId)
    if (!uid) continue
    const key = `${work.inputSha256}:${work.outputSha256}`
    if (!byPairSha.has(key)) byPairSha.set(key, uid)
    if (!byFileSha.has(work.inputSha256)) byFileSha.set(work.inputSha256, uid)
    if (!byFileSha.has(work.outputSha256)) byFileSha.set(work.outputSha256, uid)
  }
  for (const candidate of candidates) {
    const uid = parseContributorUserId(candidate.createdBy)
    if (!uid) continue
    const tcId = parseContributorUserId(candidate.promotedTestcaseId)
    if (tcId && !byTestcaseId.has(tcId)) byTestcaseId.set(tcId, uid)
    const key = `${candidate.inputSha256}:${candidate.outputSha256}`
    if (!byPairSha.has(key)) byPairSha.set(key, uid)
    if (!byFileSha.has(candidate.inputSha256)) byFileSha.set(candidate.inputSha256, uid)
    if (!byFileSha.has(candidate.outputSha256)) byFileSha.set(candidate.outputSha256, uid)
  }
  for (const genCase of generationCases) {
    const uid = parseContributorUserId(genCase.Job?.createdBy)
    if (!uid) continue
    const tcId = parseContributorUserId(genCase.promotedTestcaseId)
    if (tcId && !byTestcaseId.has(tcId)) byTestcaseId.set(tcId, uid)
    if (genCase.inputSha256 && genCase.outputSha256) {
      const key = `${genCase.inputSha256}:${genCase.outputSha256}`
      if (!byPairSha.has(key)) byPairSha.set(key, uid)
      if (!byFileSha.has(genCase.inputSha256)) byFileSha.set(genCase.inputSha256, uid)
      if (!byFileSha.has(genCase.outputSha256)) byFileSha.set(genCase.outputSha256, uid)
    }
  }
  for (const op of operations) {
    const uid = parseContributorUserId(op.actorUserId)
    if (!uid) continue
    for (const file of extractOperationFiles(op.metadata)) {
      if (typeof file.sha256 === 'string' && file.sha256 && !byFileSha.has(file.sha256)) byFileSha.set(file.sha256, uid)
      if (typeof file.filename === 'string' && file.filename && !byFilename.has(file.filename)) byFilename.set(file.filename, uid)
    }
  }

  const fileById = new Map(files.map(file => [file.id, file]))
  const testcaseUserId = new Map<number, number>()
  const fileUserIdFromTestcase = new Map<number, number>()

  for (const tc of testcases) {
    const input = fileById.get(tc.inputFileId)
    const output = fileById.get(tc.outputFileId)
    const inputSha = tc.inputSha256 || input?.sha256 || null
    const outputSha = tc.outputSha256 || output?.sha256 || null
    const pairKey = inputSha && outputSha ? `${inputSha}:${outputSha}` : null
    const uid = parseContributorUserId(tc.contributorUserId)
      ?? parseContributorUserId(tc.hackerId)
      ?? byTestcaseId.get(tc.id)
      ?? (pairKey ? byPairSha.get(pairKey) : undefined)
      ?? parseContributorUserId(input?.contributorUserId)
      ?? parseContributorUserId(output?.contributorUserId)
      ?? (inputSha ? byFileSha.get(inputSha) : undefined)
      ?? (outputSha ? byFileSha.get(outputSha) : undefined)
      ?? (input ? byFilename.get(input.filename) : undefined)
      ?? (output ? byFilename.get(output.filename) : undefined)
      ?? fallbackUserId
    if (uid) {
      testcaseUserId.set(tc.id, uid)
      if (!fileUserIdFromTestcase.has(tc.inputFileId)) fileUserIdFromTestcase.set(tc.inputFileId, uid)
      if (!fileUserIdFromTestcase.has(tc.outputFileId)) fileUserIdFromTestcase.set(tc.outputFileId, uid)
    }
  }

  const fileUserId = new Map<number, number>()
  for (const file of files) {
    const uid = parseContributorUserId(file.contributorUserId)
      ?? fileUserIdFromTestcase.get(file.id)
      ?? (file.sha256 ? byFileSha.get(file.sha256) : undefined)
      ?? byFilename.get(file.filename)
      ?? fallbackUserId
    if (uid) fileUserId.set(file.id, uid)
  }

  const usersById = await resolveUsersByIds([
    ...testcaseUserId.values(),
    ...fileUserId.values(),
    fallbackUserId,
  ])

  const fallbackUser = fallbackUserId ? usersById.get(fallbackUserId) ?? null : null

  return {
    forFile(fileId: number): TestdataContributorSummary | null {
      const uid = fileUserId.get(fileId)
      return (uid ? usersById.get(uid) : null) ?? fallbackUser
    },
    forTestcase(testcaseId: number): TestdataContributorSummary | null {
      const uid = testcaseUserId.get(testcaseId)
      return (uid ? usersById.get(uid) : null) ?? fallbackUser
    },
    forPair(inputFileId?: number, outputFileId?: number, testcaseId?: number | null): TestdataContributorSummary | null {
      if (testcaseId) {
        const fromTc = testcaseUserId.get(testcaseId)
        if (fromTc && usersById.has(fromTc)) return usersById.get(fromTc)!
      }
      if (inputFileId) {
        const fromIn = fileUserId.get(inputFileId)
        if (fromIn && usersById.has(fromIn)) return usersById.get(fromIn)!
      }
      if (outputFileId) {
        const fromOut = fileUserId.get(outputFileId)
        if (fromOut && usersById.has(fromOut)) return usersById.get(fromOut)!
      }
      return fallbackUser
    },
  }
}
