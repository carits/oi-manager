import type { ContributionTask } from '@oi-manager/contracts'
import { canExecuteContributorJob } from '../../problem/problem-contributor-background'
import { prisma } from '../../../prisma'

type TaskKey = { id: number; kind: 'generation' | 'hack' | 'program'; createdAt: Date }
const problemFields = { id: true, title: true, platform: true, problemId: true, status: true, visibility: true, libraryScope: true, personalOwnerUserId: true, transferWriteFence: true, targetPendingTransferId: true, migratedToProblemId: true, organizationId: true, ownerId: true } as const

export async function listMyContributionTasks(userId: string, pagination: { page: number; pageSize: number; problemId?: string }, selectedKeys?: TaskKey[]) {
  const skip = (pagination.page - 1) * pagination.pageSize
  const numericUserId = Number(userId)
  const problemId = pagination.problemId ? Number(pagination.problemId) : null
  // 先对源任务分页，再关联处理事实；尚未生成贡献事件的任务也保留。
  const [keys, totals] = await Promise.all([
    selectedKeys ? Promise.resolve(selectedKeys) : prisma.$queryRaw<TaskKey[]>`SELECT id, kind, "createdAt" FROM (
      SELECT id, 'generation' AS kind, "createdAt" FROM "ProblemDataGenerationJob" WHERE "createdBy" = ${userId} AND contribution = true AND (${problemId}::text IS NULL OR "problemId" = ${problemId})
      UNION ALL
      SELECT id, 'hack' AS kind, "createdAt" FROM "ProblemHackAttempt" WHERE "userId" = ${numericUserId} AND (${problemId}::text IS NULL OR "problemId" = ${problemId})
      UNION ALL
      SELECT id, 'program' AS kind, "createdAt" FROM "ProblemJudgeProgramVersion" WHERE "createdBy" = ${userId} AND (${problemId}::text IS NULL OR "problemId" = ${problemId}::text)
    ) AS tasks ORDER BY "createdAt" DESC, kind ASC, id DESC LIMIT ${pagination.pageSize} OFFSET ${skip}`,
    selectedKeys ? Promise.resolve([{ total: BigInt(selectedKeys.length) }]) : prisma.$queryRaw<Array<{ total: bigint }>>`SELECT (
      (SELECT COUNT(*) FROM "ProblemDataGenerationJob" WHERE "createdBy" = ${userId} AND contribution = true AND (${problemId}::text IS NULL OR "problemId" = ${problemId})) +
      (SELECT COUNT(*) FROM "ProblemHackAttempt" WHERE "userId" = ${numericUserId} AND (${problemId}::text IS NULL OR "problemId" = ${problemId})) +
      (SELECT COUNT(*) FROM "ProblemJudgeProgramVersion" WHERE "createdBy" = ${userId} AND (${problemId}::text IS NULL OR "problemId" = ${problemId}::text))
    ) AS total`,
  ])
  const generationIds = keys.filter(key => key.kind === 'generation').map(key => Number(key.id))
  const hackIds = keys.filter(key => key.kind === 'hack').map(key => Number(key.id))
  const programIds = keys.filter(key => key.kind === 'program').map(key => Number(key.id))
  const [generation, hacks] = await Promise.all([
    prisma.problemDataGenerationJob.findMany({
      where: { id: { in: generationIds }, createdBy: userId, contribution: true },
      select: { id: true, status: true, createdAt: true, finishedAt: true, Problem: { select: problemFields }, ContributionOrganization: { select: { name: true } }, Cases: { orderBy: { orderIndex: 'asc' }, select: { id: true, name: true, status: true, failureStage: true, candidateId: true } } },
    }),
    prisma.problemHackAttempt.findMany({
      where: { id: { in: hackIds }, userId: Number(userId) },
      select: { id: true, status: true, failureStage: true, createdAt: true, finishedAt: true, Problem: { select: problemFields }, ContributionOrganization: { select: { name: true } }, Candidate: { select: { id: true } } },
    }),
  ])
  const programRows = await prisma.problemJudgeProgramVersion.findMany({
    where: { id: { in: programIds }, createdBy: userId },
    include: { Program: { include: { Problem: { select: problemFields } } },
      Reviews: { include: { AttributionOrganization: { select: { name: true } } } },
      VerificationJobs: { orderBy: { createdAt: 'desc' }, take: 1 } },
  })
  const candidateIds = [...generation.flatMap(job => job.Cases.flatMap(item => item.candidateId ? [item.candidateId] : [])), ...hacks.flatMap(hack => hack.Candidate ? [hack.Candidate.id] : [])]
  const dataWorks = candidateIds.length && prisma.dataContributionWork?.findMany
    ? await prisma.dataContributionWork.findMany({
        where: { contributorUserId: numericUserId, sourceRef: { in: candidateIds } },
        select: { id: true, sourceRef: true },
      })
    : []
  const workIds = dataWorks.map(work => work.id)
  const workCandidateMap = new Map(dataWorks.map(work => [work.id, work.sourceRef]))
  const eventSources: Array<{ sourceType: string; sourceId: { in: string[] } }> = [
    { sourceType: 'testcase_candidate', sourceId: { in: candidateIds } },
    { sourceType: 'judge_program_version', sourceId: { in: programIds.map(String) } },
    ...(workIds.length ? [{ sourceType: 'data_contribution_work', sourceId: { in: workIds } }] : []),
  ]
  const [candidates, events] = await Promise.all([
    prisma.testcaseCandidate.findMany({ where: { id: { in: candidateIds }, createdBy: userId }, select: { id: true, problemId: true, status: true, promotedAt: true, inputObjectId: true, outputObjectId: true } }),
    prisma.contributionEvent.findMany({
      where: { actorUserId: Number(userId), OR: eventSources },
      select: { id: true, sourceType: true, sourceId: true, status: true, score: true, acceptedAt: true, revokedAt: true, RewardDelivery: { select: { status: true, userCarits: true, postedAt: true, reversedAt: true,
        Transaction: { select: { status: true, postedAt: true, Entries: { where: { Account: { ownerType: 'USER', userId: numericUserId } }, select: { amount: true } } } },
      } } },
    }),
  ])
  const objectIds = [...new Set(candidates.flatMap(item => item.inputObjectId ? [item.inputObjectId] : []))]
  const candidateProblems = [...new Set(candidates.map(item => item.problemId))]
  const membershipWhere = { problemId: { in: candidateProblems }, inputObjectId: { in: objectIds } }
  const [flatMemberships, groupedMemberships] = await Promise.all([
    prisma.problemTestSetSlotCase.findMany({ where: membershipWhere, select: { problemId: true, slot: true, inputObjectId: true, outputObjectId: true } }),
    prisma.problemTestSetSlotGroupCase.findMany({ where: membershipWhere, select: { problemId: true, slot: true, inputObjectId: true, outputObjectId: true } }),
  ])
  const memberships = [...flatMemberships, ...groupedMemberships]
  const usageFor = (candidate: (typeof candidates)[number] | undefined) => {
    if (!candidate) return 'unknown' as const
    const current = memberships.filter(item => item.problemId === candidate.problemId && item.inputObjectId === candidate.inputObjectId && item.outputObjectId === candidate.outputObjectId)
    if (current.some(item => item.slot === 'STABLE')) return 'formal' as const
    if (current.some(item => item.slot === 'EVOLVING')) return 'evolving' as const
    return candidate.promotedAt ? 'retired' as const : 'not_adopted' as const
  }
  const matchesSourceEvent = (event: (typeof events)[number], ids: string[], sourceType: string) => {
    if (event.sourceType === sourceType && ids.includes(event.sourceId)) return true
    if (sourceType === 'testcase_candidate' && event.sourceType === 'data_contribution_work') {
      const linkedCandidateId = workCandidateMap.get(event.sourceId)
      return Boolean(linkedCandidateId && ids.includes(linkedCandidateId))
    }
    return false
  }
  const facts = (ids: string[], sourceType = 'testcase_candidate') => ({
    data: ids.map(id => { const row = candidates.find(item => item.id === id); return { status: row?.status || 'UNKNOWN', adoptedAt: row?.promotedAt?.toISOString() || null, usage: usageFor(row) } }),
    recognition: events.filter(event => matchesSourceEvent(event, ids, sourceType)).map(event => ({ status: event.status, score: event.status === 'accepted' && !event.revokedAt ? event.score : null })),
    rewards: events.filter(event => matchesSourceEvent(event, ids, sourceType)).map(event => {
      const delivery = event.RewardDelivery
      const transaction = delivery?.Transaction
      const ledgerPosted = Boolean(delivery && transaction?.status === 'posted' && transaction.postedAt &&
        transaction.Entries.length === 1 && transaction.Entries[0].amount === delivery.userCarits)
      const status = !delivery ? 'not_created' : delivery.reversedAt ? 'reversed' : event.revokedAt && delivery.status === 'posted' ? 'reversing'
        : delivery.status === 'posted' && !ledgerPosted ? 'unconfirmed' : delivery.status
      const posted = status === 'posted' && ledgerPosted && event.status === 'accepted' && !event.revokedAt
      return { status, amount: posted ? delivery!.userCarits.toString() : null, postedAt: posted ? transaction!.postedAt!.toISOString() : null }
    }),
  })
  const problemRows = [...generation.map(row => row.Problem), ...hacks.map(row => row.Problem), ...programRows.map(row => row.Program.Problem)]
  const accessible = new Set<number>()
  for (const problem of new Map(problemRows.map(problem => [problem.id, problem])).values()) {
    if (await canExecuteContributorJob(prisma, numericUserId, problem.id, 'problem.view.contributor', { organizationId: problem.organizationId ?? undefined })) accessible.add(problem.id)
  }
  const publicProblem = (problem: (typeof generation)[number]['Problem']) => accessible.has(problem.id)
    ? { id: String(problem.id), title: problem.title, platform: problem.platform, problemId: problem.problemId } : null
  const items = keys.flatMap<ContributionTask>(key => {
    if (key.kind === 'program') {
      const version = programRows.find(row => row.id === key.id)
      if (!version) return []
      const review = version.Reviews[0]
      const verification = version.VerificationJobs[0]
      const currentlyActive = version.Program.status === 'active' && version.lifecycleStatus === 'active' && version.Program.currentVersionId === String(version.id)
      const programFacts = facts([String(version.id)], 'judge_program_version')
      return [{ id: String(version.id), kind: 'program', createdAt: version.createdAt.toISOString(),
        finishedAt: verification?.finishedAt?.toISOString() ?? null, technicalStatus: verification?.status ?? version.compileStatus,
        problem: publicProblem(version.Program.Problem), organizationName: review?.AttributionOrganization?.name ?? null,
        program: { name: version.Program.name, kind: version.Program.kind, compileStatus: version.compileStatus,
          validationStatus: version.verifiedAt ? 'passed' : verification?.mode === 'preflight' ? verification.status : 'not_started',
          reviewStatus: review?.status ?? 'not_submitted', currentlyActive,
          everActivated: Boolean(version.activatedAt) || programFacts.recognition.length > 0 },
        checks: [{ name: '程序编译', status: version.compileStatus, failureStage: null },
          { name: '程序验证', status: version.verifiedAt ? 'passed' : verification?.mode === 'preflight' ? verification.status : 'not_started', failureStage: null }],
        ...programFacts, data: [],
      }]
    }
    if (key.kind === 'generation') {
      const job = generation.find(item => item.id === key.id)
      if (!job) return []
      return [{ id: String(job.id), kind: key.kind, createdAt: job.createdAt.toISOString(), finishedAt: job.finishedAt?.toISOString() || null, technicalStatus: job.status, problem: publicProblem(job.Problem), organizationName: job.ContributionOrganization?.name || null, checks: job.Cases.map(item => ({ name: item.name, status: item.status, failureStage: item.failureStage })), ...facts(job.Cases.flatMap(item => item.candidateId ? [item.candidateId] : [])) }]
    }
    const hack = hacks.find(item => item.id === key.id)
    if (!hack) return []
    return [{ id: String(hack.id), kind: key.kind, createdAt: hack.createdAt.toISOString(), finishedAt: hack.finishedAt?.toISOString() || null, technicalStatus: hack.status, problem: publicProblem(hack.Problem), organizationName: hack.ContributionOrganization?.name || null, checks: [{ name: 'Hack 检查', status: hack.status, failureStage: hack.failureStage }], ...facts(hack.Candidate ? [hack.Candidate.id] : []) }]
  })
  const total = Number(totals[0]?.total || 0)
  return { items, total, page: pagination.page, pageSize: pagination.pageSize, totalPages: Math.ceil(total / pagination.pageSize) }
}

export async function getMyContributionTask(userId: string, kind: 'generation' | 'hack' | 'program', id: string) {
  const isNumericId = /^[1-9]\d*$/.test(id)
  const source = kind === 'program'
    ? (isNumericId ? await prisma.problemJudgeProgramVersion.findFirst({ where: { id: Number(id), createdBy: userId }, select: { id: true, createdAt: true, source: true, language: true } }) : null)
    : kind === 'generation'
    ? await prisma.problemDataGenerationJob.findFirst({
        where: isNumericId
          ? { id: Number(id), createdBy: userId, contribution: true }
          : { createdBy: userId, contribution: true, config: { path: ['clientRequestId'], equals: id } },
        select: { id: true, createdAt: true, config: true, Cases: { orderBy: { orderIndex: 'asc' }, select: { name: true, inputPreview: true, outputPreview: true, status: true } } },
      })
    : await prisma.problemHackAttempt.findFirst({
        where: isNumericId
          ? { id: Number(id), userId: Number(userId) }
          : { requestId: id, userId: Number(userId) },
        select: { id: true, createdAt: true, inputData: true, generatorSource: true, generatorLanguage: true, hackSource: true, hackLanguage: true },
      })
  if (!source) return null
  const page = await listMyContributionTasks(userId, { page: 1, pageSize: 1 }, [{ id: Number(source.id), kind, createdAt: source.createdAt }])
  const task = page.items[0]
  if (!task) return null
  if ('source' in source) return { task, programSource: source.source, programLanguage: source.language, inputData: null, generatorSource: null, generatorLanguage: null, hackSource: null, hackLanguage: null, cases: [] }
  if ('config' in source) {
    const config = source.config && typeof source.config === 'object' && !Array.isArray(source.config) ? source.config as Record<string, any> : {}
    const generator = config.generator && typeof config.generator === 'object' ? config.generator : {}
    return { task, inputData: config.sourceMode === 'input' && Array.isArray(config.cases) && typeof config.cases[0]?.inputData === 'string' ? config.cases[0].inputData.slice(0, 8192) : null, generatorSource: typeof generator.source === 'string' ? generator.source : null, generatorLanguage: typeof generator.language === 'string' ? generator.language : null, hackSource: null, hackLanguage: null, cases: source.Cases.map(item => ({ name: item.name, input: item.inputPreview?.slice(0, 8192) || null, output: item.outputPreview?.slice(0, 8192) || null, status: item.status })) }
  }
  return { task, inputData: source.inputData, generatorSource: source.generatorSource, generatorLanguage: source.generatorLanguage, hackSource: source.hackSource, hackLanguage: source.hackLanguage, cases: [] }
}