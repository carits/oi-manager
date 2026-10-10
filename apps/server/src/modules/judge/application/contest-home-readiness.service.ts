import { Prisma } from '@prisma/client'
import yaml from 'js-yaml'
import { judgeExecutionRequirements, executionProfileBlocker } from '@carits/oi-manager-judge-protocol'
import { prisma } from '../../../prisma'
import { nodeCapacityEligible, availableWindow } from './judge-home-capacity.policy'
import { registeredJudgeLanguages } from './judge-data-replica.service'
import { parseExecutionHome, currentExecutionProfile } from './judge-home-execution.service'
import { assessContestHomeCapacity, contestCapacityPlanSchema, type ContestCapacityPlan } from './contest-home-capacity.policy'

export class ContestInfrastructureError extends Error {
  constructor(public readonly statusCode: number, message: string) { super(message) }
}

export async function contestHomeReadiness(contestId: number, input?: unknown) {
  const parsed = input === undefined ? undefined : contestCapacityPlanSchema.safeParse(input)
  if (parsed && !parsed.success) throw new ContestInfrastructureError(400, '比赛容量规划参数不正确')
  const plan: ContestCapacityPlan | undefined = parsed?.success ? parsed.data : undefined
  return prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY')
    const contest = await tx.contest.findUnique({ where: { id: contestId }, select: { id: true, status: true, finalizationStatus: true } })
    if (!contest) throw new ContestInfrastructureError(404, '比赛不存在')
    const problems = await tx.contestProblem.findMany({ where: { contestId }, orderBy: { orderIndex: 'asc' }, include: { TestSetReader: true } })
    const problemIds = [...new Set(problems.flatMap(problem => problem.canonicalProblemId ? [problem.canonicalProblemId] : []))]
    const [homes, slots, replicas] = await Promise.all([
      tx.problemJudgeHome.findMany({ where: { problemId: { in: problemIds } }, include: { JudgeNode: true } }),
      tx.problemTestSetSlot.findMany({ where: { problemId: { in: problemIds }, slot: 'STABLE' } }),
      tx.problemTestSetReplica.findMany({ where: { problemId: { in: problemIds }, slot: 'STABLE' } }),
    ])
    const now = new Date()
    const blockers: Array<{ judgeId: string | null; problemId: number | null; code: string }> = []
    const block = (problemId: number | null, judgeId: string | null, code: string) => blockers.push({ problemId, judgeId, code })
    if (!problems.length) block(null, null, 'CONTEST_PROBLEMS_EMPTY')
    const nodeMap = new Map(homes.map(home => [home.judgeId, home.JudgeNode]))
    const knownHomes = new Set(nodeMap.keys())
    if (plan?.homes.some(home => !knownHomes.has(home.judgeId))) throw new ContestInfrastructureError(400, '容量规划包含比赛未使用的评测节点')
    const problemResults = problems.map(problem => {
      const id = problem.canonicalProblemId
      const home = homes.find(item => item.problemId === id)
      const node = home?.JudgeNode
      const slot = slots.find(item => item.problemId === id)
      const judgeId = home?.judgeId ?? null
      const codes: string[] = []
      if (!id) codes.push('CANONICAL_PROBLEM_REQUIRED')
      if (!home) codes.push('HOME_UNASSIGNED')
      if (node && (!node.contestEligible || !node.allowStable)) codes.push('HOME_NOT_CONTEST_ELIGIBLE')
      if (node && (!node.budgetApprovedAt || !nodeCapacityEligible({ ...node, reservedBytes: 0n, assignedProblemCount: 0 }, now, false))) codes.push('HOME_SESSION_OR_CAPACITY_UNAVAILABLE')
      if (!slot?.datasetManifestHash) codes.push('CONTEST_STABLE_MANIFEST_MISSING')
      if (slot && (problem.testSetSlot !== 'STABLE' || !problem.testSetGraphHash || !problem.testSetJudgeConfigHash || problem.testSetFencingToken === null
        || problem.testSetGraphHash !== slot.graphHash || problem.testSetJudgeConfigHash !== slot.judgeConfigHash || problem.testSetFencingToken !== slot.fencingToken)) codes.push('CONTEST_STABLE_CAPTURE_MISMATCH')
      const retained = problem.TestSetReader
      if (contest.finalizationStatus !== 'FINALIZED' && (!retained || retained.status !== 'ACTIVE' || retained.problemId !== id || retained.slot !== 'STABLE'
        || retained.fencingToken !== problem.testSetFencingToken || retained.ownerType !== 'CONTEST_PROBLEM' || retained.ownerId !== String(problem.id))) codes.push('CONTEST_READER_NOT_RETAINED')
      const replica = replicas.find(item => item.judgeId === judgeId && item.problemId === id && item.manifestHash === slot?.datasetManifestHash)
      if (!replica || replica.status !== 'READY' || replica.homeEpoch !== home?.homeEpoch
        || replica.graphHash !== slot?.graphHash || replica.verifiedObjectCount !== replica.expectedObjectCount
        || !replica.readyAt || replica.readyConnectionId !== node?.connectionId || replica.readyProcessBootId !== node?.processBootId
        || replica.readyDataVolumeId !== node?.expectedDataVolumeId || !replica.heartbeatAt
        || replica.heartbeatAt.getTime() > now.getTime() || replica.heartbeatAt.getTime() < now.getTime() - 60_000) codes.push('CONTEST_HOME_STABLE_NOT_READY')
      for (const code of codes) block(id, judgeId, code)
      return { contestProblemId: problem.id, problemId: id, judgeId, homeEpoch: home?.homeEpoch.toString() ?? null,
        manifestHash: slot?.datasetManifestHash ?? null, ready: codes.length === 0, blockers: codes }
    })
    const homeResults = []
    for (const [judgeId, node] of nodeMap) {
      const ids = homes.filter(home => home.judgeId === judgeId).map(home => home.problemId)
      const allHomeProblems = await tx.problemJudgeHome.findMany({ where: { judgeId }, select: { problemId: true } })
      const allIds = allHomeProblems.map(home => home.problemId)
      const [queue, occupied, samples, held] = await Promise.all([
        Promise.all([
          tx.judgeRun.count({ where: { status: 'QUEUED', Submission: { problemInternalId: { in: allIds.map(String) } } } }),
          tx.problemHackAttempt.count({ where: { problemId: { in: allIds }, status: 'queuing' } }),
          tx.problemDataGenerationJob.count({ where: { problemId: { in: allIds }, status: 'queued' } }),
          tx.candidateEvaluationRun.count({ where: { problemId: { in: allIds.map(String) }, status: 'queued' } }),
          tx.problemJudgeProgramVerificationJob.count({ where: { problemId: { in: allIds }, status: 'queued' } }),
          tx.qualityEvaluationJob.count({ where: { problemId: { in: allIds }, verificationStatus: 'pending' } }),
        ]).then(counts => counts.reduce((total, count) => total + count, 0)),
        tx.$queryRaw<Array<{ total: bigint }>>`
          SELECT (
            (SELECT count(*) FROM "JudgeAttempt" WHERE "judgeId" = ${judgeId} AND state IN ('CLAIMED','COMPILING','RUNNING','FINALIZING')) +
            (SELECT count(*) FROM "ProblemHackAttempt" WHERE "judgeId" = ${judgeId} AND status IN ('judging','finalizing')) +
            (SELECT count(*) FROM "ProblemDataGenerationJob" WHERE "judgeId" = ${judgeId} AND status IN ('running','finalizing')) +
            (SELECT count(*) FROM "CandidateEvaluationRun" WHERE "judgeId" = ${judgeId} AND status = 'running') +
            (SELECT count(*) FROM "ProblemJudgeProgramVerificationJob" WHERE "judgeId" = ${judgeId} AND status = 'running') +
            (SELECT count(*) FROM "QualityEvaluationJob" WHERE "verificationJudgeId" = ${judgeId} AND "verificationStatus" = 'running')
          )::bigint AS total
        `,
        tx.judgeAttempt.findMany({ where: { judgeId, state: { in: ['SUCCEEDED', 'USER_ERROR'] }, finalizedAt: { gte: new Date(now.getTime() - 3_600_000) },
          JudgeRun: { Submission: { problemInternalId: { in: ids.map(String) } } } }, orderBy: { finalizedAt: 'desc' }, take: 100,
          select: { startedAt: true, claimedAt: true, finalizedAt: true, homeIdentity: true, JudgeRun: { select: { Submission: { select: { problemInternalId: true } } } } } }),
        tx.problemTestSetReplica.aggregate({ where: { judgeId, reservationState: { in: ['HELD', 'SETTLING'] } }, _sum: { reservedBytes: true } }),
      ])
      const serviceTimesMs = samples.flatMap(sample => {
        const identity = parseExecutionHome(sample.homeIdentity)
        const sampleHome = homes.find(home => home.problemId === Number(sample.JudgeRun.Submission.problemInternalId))
        const start = sample.claimedAt ?? sample.startedAt
        return identity?.connectionId === node.connectionId && identity.processBootId === node.processBootId
          && identity.homeJudgeId === judgeId && identity.homeEpoch === sampleHome?.homeEpoch.toString()
          && identity.dataVolumeId === node.expectedDataVolumeId && start && sample.finalizedAt
          ? [sample.finalizedAt.getTime() - start.getTime()] : []
      })
      const profile = currentExecutionProfile(node, now)
      const runtimeSlots = profile && node.effectiveJudgeSlots ? Math.min(profile.maxConcurrent, node.effectiveJudgeSlots) : node.effectiveJudgeSlots
      const throughput = assessContestHomeCapacity({ slots: runtimeSlots, queue, occupied: Number(occupied[0].total), serviceTimesMs,
        peak: plan?.homes.find(home => home.judgeId === judgeId)?.expectedSubmissionsPerSecond,
        safetyFactor: plan?.safetyFactor ?? 1.3, maxPressure: plan?.maxPressure ?? 0.8 })
      if (throughput.status !== 'pass') block(null, judgeId, throughput.reason!)
      const languages = registeredJudgeLanguages(judgeId, node.connectionId, node.processBootId)
      if (!languages || !plan) block(null, judgeId, 'CONTEST_LANGUAGES_UNASSESSED')
      else if (plan.languages.some(language => !languages.includes(language))) block(null, judgeId, 'CONTEST_LANGUAGE_UNSUPPORTED')
      const resourceBlockers: Array<{ problemId: number; code: string }> = []
      if (!profile || !plan) block(null, judgeId, 'CONTEST_EXECUTION_RESOURCES_UNASSESSED')
      else for (const problemId of ids) {
        const slot = slots.find(item => item.problemId === problemId)
        let code: string | null = null
        try {
          if (!slot) code = 'CONTEST_EXECUTION_CONFIG_UNAVAILABLE'
          else code = executionProfileBlocker(profile, judgeExecutionRequirements(yaml.load(slot.judgeConfig), plan.languages), Number(occupied[0].total))
        } catch { code = 'CONTEST_EXECUTION_CONFIG_INVALID' }
        if (code) { resourceBlockers.push({ problemId, code }); block(problemId, judgeId, code) }
      }
      const capacityNode = { ...node, reservedBytes: held._sum.reservedBytes ?? 0n, assignedProblemCount: ids.length }
      const window = nodeCapacityEligible(capacityNode, now, false) ? availableWindow(capacityNode) : null
      homeResults.push({ judgeId, problemIds: ids, throughput, languages, runtimeSlots,
        executionResources: profile && plan ? resourceBlockers.length ? 'blocked' : 'pass' : 'unassessed', resourceBlockers,
        updateHeadroomBytes: window?.existingProblemBytes.toString() ?? null, reservedBytes: capacityNode.reservedBytes.toString() })
    }
    return { schemaVersion: 2, ready: blockers.length === 0, dataReady: problemResults.length > 0 && problemResults.every(problem => problem.ready),
      assessment: blockers.length ? 'blocked_or_unassessed' : 'pass', blockers, problems: problemResults, homes: homeResults,
      retainedUntilFinalized: contest.finalizationStatus !== 'FINALIZED', planningOnly: true, timestamp: now.toISOString() }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 })
}
