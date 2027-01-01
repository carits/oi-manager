import { verificationCutoff, verificationFilter } from '../../problem/problem.verification-filter'
import { prisma } from '../../../prisma'
import { verificationClaimLimit } from '../../problem/problem.verification-recovery'
import { verificationHomeRequired, testdataInventoryReadyGate } from './judge-home-execution.service'
import { singleHomeMode } from './judge-home-capacity.service'
import { replicaFreshAfter, registeredJudgeLanguages } from './judge-data-replica.service'
import { clusterNodeAvailable } from './judge-cluster.service'
import { attemptFields, attemptTrace, caseVerdicts, visibleTraceSubmissions } from './judge-trace.policy'
import { validNodeName, judgeRegistry } from '../domain/judge-host.policy'

interface LiveCounter {
  connectionId: string | null; consuming: boolean; concurrency: number
  processingCount: number; submissionCount: number
}
let runtime: () => LiveCounter[] = () => []
let cachedHosts: ReturnType<typeof judgeRegistry> | undefined
function runtimeHosts() {
  if (cachedHosts === undefined) cachedHosts = judgeRegistry(process.env)
  return cachedHosts?.hosts
}
export function attachJudgeCounters(read: () => LiveCounter[]) { runtime = read }

const submissionInfo = {
  id: true, problemId: true, language: true, User: { select: { username: true } },
}
const taskFields = {
  ...attemptFields, JudgeRun: { select: { runNumber: true, Submission: { select: submissionInfo } } },
}
const denied = ['MISMATCH', 'DUPLICATE', 'INVALID', 'DENIED', 'REAUTH']
const eventFields = {
  judgeId: true, occurredAt: true, kind: true, hostId: true, hostLabel: true, publicIp: true,
  privateIp: true, peerIp: true, connectionId: true, processBootId: true, version: true, lastSeenAt: true,
}

// 重量统计由管理员按需触发，不进入五秒刷新路径。只统计，不分配、不取消、不消耗重试。
export async function verificationBacklog() {
  const cutoff = verificationCutoff()
  const now = new Date(), since = new Date(now.getTime() - 3_600_000)
  const [groups, errors, nodes, conflicts] = await Promise.all([
    prisma.$queryRaw<{ judgeId: string | null; count: number; problems: number; first: number; examples: number[]; oldest: Date; reason: string }[]>`
      SELECT home."judgeId", count(*)::int AS count, count(DISTINCT job."problemId")::int AS problems,
        (array_agg(job.id ORDER BY job."createdAt", job.id))[1:5] AS examples,
        MIN(job."problemId") AS "first", MIN(job."createdAt") AS oldest,
        CASE WHEN job."attemptCount" >= ${verificationClaimLimit} THEN 'limit'
          WHEN ${cutoff}::timestamp > job."createdAt" THEN 'batch'
          WHEN job.mode NOT IN ('compile','preflight') THEN 'mode'
          WHEN home."judgeId" IS NULL THEN 'unassigned'
          WHEN NOT COALESCE(node.connected AND node.enabled AND NOT node.draining
            AND node."lastSeenAt" >= CURRENT_TIMESTAMP - interval '60 seconds', false) THEN 'offline'
          WHEN ${testdataInventoryReadyGate()} AND (home."dataState" <> 'READY' OR home."dataManifestHash" IS NULL
            OR home."verifiedConnectionId" IS DISTINCT FROM node."connectionId"
            OR home."verifiedProcessBootId" IS DISTINCT FROM node."processBootId"
            OR home."verifiedDataVolumeId" IS DISTINCT FROM COALESCE(node."expectedDataVolumeId", node."reportedDataVolumeId",
               CASE WHEN ${process.env.JUDGE_DATA_MODE === 'single_home_local'} THEN 'legacy-local:' || node."judgeId" END)
            OR inventory.status IS DISTINCT FROM 'VERIFIED' OR NOT inventory.complete) THEN 'data'
          WHEN NOT ${testdataInventoryReadyGate()} AND (home."dataStatus" <> 'READY' OR home."dataManifestHash" IS NULL) THEN 'data'
          ELSE 'assigned' END AS reason
      FROM "ProblemJudgeProgramVerificationJob" job
      LEFT JOIN "ProblemJudgeHome" home ON home."problemId" = job."problemId"
      LEFT JOIN "JudgeNode" node ON node."judgeId" = home."judgeId"
      LEFT JOIN "TestdataInventorySnapshot" inventory ON inventory.id = home."currentInventorySnapshotId"
      WHERE job.status = 'queued' AND job."createdAt" <= ${now}
      GROUP BY home."judgeId", 7 ORDER BY count DESC`,
    prisma.judgeConnectionEvent.groupBy({ by: ['judgeId', 'kind'],
      where: { occurredAt: { gte: since }, kind: { in: ['QUERY_TIMEOUT', 'START_TIMEOUT', 'ABNORMAL_CLOSE'] } },
      _count: true, _max: { occurredAt: true } }),
    prisma.judgeNode.findMany({ select: { judgeId: true, capabilities: true, connected: true, lastSeenAt: true,
      processBootId: true, connectionId: true,
      runtimeVersion: true, enabled: true, draining: true } }),
    prisma.judgeConnectionEvent.findMany({ where: { occurredAt: { gte: since },
      kind: { in: ['QUERY_TIMEOUT', 'START_TIMEOUT', 'ABNORMAL_CLOSE'] } }, orderBy: { id: 'desc' },
      select: { judgeId: true, kind: true, occurredAt: true }, take: 30 }),
  ])
  const inQueue = groups.filter(row => row.reason !== 'limit')
  const total = (items: typeof groups) => items.reduce((sum, group) => sum + group.count, 0)
  const candidates = []
  for (const node of nodes) {
    const languages = registeredJudgeLanguages(node.judgeId, node.connectionId, node.processBootId)
    const available = Boolean(node.enabled && !node.draining && node.connected && node.lastSeenAt
      && node.lastSeenAt >= new Date(now.getTime() - 60_000))
    const online = available && Boolean(node.connectionId && node.processBootId)
    const session = { judgeId: node.judgeId, capabilities: node.capabilities, connectionId: node.connectionId ?? '',
      processBootId: node.processBootId ?? '', languages: languages ?? [] }
    // 和真实领取共用候选 SQL，诊断只读，绝不锁任务。跨节点候选可能重叠，不能相加。
    const [match] = online && languages && node.connectionId ? await prisma.$queryRaw<{ available: number; portable: number }[]>`
      SELECT count(*)::int AS available, count(*) FILTER (WHERE home."judgeId" IS NULL)::int AS portable
      FROM "ProblemJudgeProgramVerificationJob" job
      JOIN "ProblemJudgeProgramVersion" version ON version.id = job."versionId"
      LEFT JOIN "ProblemJudgeHome" home ON home."problemId" = job."problemId"
      ${verificationFilter(node.judgeId, session)} AND job."createdAt" <= ${now}` : []
    candidates.push({
      online, eligible: match?.available ?? (online ? null : 0), flexible: match?.portable ?? (online ? null : 0),
      judgeId: node.judgeId, requiresHome: verificationHomeRequired(node),
      homeCandidates: total(inQueue.filter(g => g.reason === 'assigned' && g.judgeId === node.judgeId)),
    })
  }
  return {
    timestamp: now, total: total(inQueue), unassigned: total(inQueue.filter(g => !g.judgeId)),
    oldest: inQueue.map(g => g.oldest).sort((a,b) => a.getTime() - b.getTime())[0] ?? null,
    groups, candidates, errors: errors.map(e => ({ judgeId: e.judgeId, kind: e.kind, count: e._count, time: e._max.occurredAt })),
    recent: conflicts,
  }
}

export async function liveJudges() {
  const now = new Date(), fresh = replicaFreshAfter(now)
  const [nodes, queued, reservations, inventory, incidents, tasks] = await Promise.all([
    prisma.judgeNode.findMany({ orderBy: { judgeId: 'asc' } }),
    prisma.judgeAttempt.count({ where: { state: 'QUEUED', CurrentForRun: { CurrentForSubmission: { isNot: null } } } }),
    prisma.problemTestSetReplica.groupBy({ by: ['judgeId'], where: { reservationState: { in: ['HELD', 'SETTLING'] } }, _sum: { reservedBytes: true } }),
    prisma.problemJudgeHome.groupBy({ by: ['judgeId', 'dataState', 'verifiedConnectionId'], _count: true }),
    prisma.judgeConnectionEvent.findMany({ where: { kind: { in: denied }, occurredAt: { gte: new Date(now.getTime() - 86400000) } }, orderBy: { id: 'desc' }, take: 5, select: eventFields }),
    prisma.judgeAttempt.findMany({ where: { state: { in: ['CLAIMED', 'COMPILING', 'RUNNING', 'FINALIZING'] },
      JudgeRun: { Submission: visibleTraceSubmissions } }, select: taskFields }),
  ])
  const strict = singleHomeMode() === 'strict'
  const hosts = runtimeHosts()
  const counters = runtime()
  const byId = new Map(nodes.map(n => [n.judgeId, n]))
  const ids = new Set([...byId.keys(), ...(hosts?.keys() ?? [])])
  const reports = await prisma.judgeAttempt.groupBy({
    by: ['judgeId'], where: { judgeId: { in: [...ids] }, resultReceivedAt: { not: null }, claimHostId: { not: null },
      JudgeRun: { Submission: visibleTraceSubmissions } },
    _max: { resultReceivedAt: true },
  })
  const recent = reports.length ? await prisma.judgeAttempt.findMany({
    where: { OR: reports.map(r => ({ judgeId: r.judgeId, resultReceivedAt: r._max.resultReceivedAt })),
      claimHostId: { not: null }, JudgeRun: { Submission: visibleTraceSubmissions } },
    select: taskFields, orderBy: { id: 'desc' },
  }) : []
  const rows = Array.from(ids, judgeId => {
    const latest = recent.find(a => a.judgeId === judgeId)
    const node = byId.get(judgeId)
    const expected = hosts?.get(judgeId)
    const online = Boolean(node?.connected && node.lastSeenAt && node.lastSeenAt >= fresh
      && node.lastSeenAt.getTime() >= now.getTime() - 60_000)
    const active = online && node?.connectionId ? counters.find(c => c.connectionId === node.connectionId) : undefined
    const stats = inventory.filter(group => group.judgeId === judgeId)
    const assigned = stats.reduce((sum, group) => sum + group._count, 0)
    const verified = stats.filter(g => g.dataState === 'READY' && online && g.verifiedConnectionId === node?.connectionId)
      .reduce((sum, group) => sum + group._count, 0)
    const abnormal = stats.filter(g => g.dataState === 'ERROR').reduce((sum, g) => sum + g._count, 0)
    const eligible = node && (!expected || expected.hostId === node.hostId) && clusterNodeAvailable({ ...node, assignedProblemCount: assigned,
      reservedBytes: reservations.find(item => item.judgeId === judgeId)?._sum.reservedBytes ?? 0n }, strict, now, fresh)
    const load = active?.processingCount ?? 0
    const status = !online ? '离线' : !node?.enabled ? '停用' : node.draining ? '排空中'
      : !active ? '并发未知' : !active.consuming || !eligible ? '暂停接单'
      : load >= active.concurrency ? '已满' : load > 0 ? '执行中' : '空闲'
    const submissions = tasks.filter(a => online && a.judgeId === judgeId && a.claimConnectionId && a.claimConnectionId === node?.connectionId)
    return {
      judgeId, latest: latest ? attemptTrace(latest) : null, online, status, lastSeenAt: node?.lastSeenAt, expected: expected ?? null,
      hostId: node?.hostId, hostLabel: node?.hostLabel, publicIp: node?.hostPublicIp, privateIp: node?.hostPrivateIp,
      peerIp: node?.peerIp, version: node?.runtimeVersion, connectionId: node?.connectionId, processBootId: node?.processBootId,
      mount: online && node?.reportedConnectionId && node.reportedConnectionId === node.connectionId ? node.reportedDataMount : null,
      writable: online && node?.reportedConnectionId && node.reportedConnectionId === node.connectionId ? node.capacityWritable : null,
      concurrency: active?.concurrency ?? null, occupied: active?.processingCount ?? null,
      auxiliary: active ? load - active.submissionCount : null, submissions: submissions.map(attemptTrace),
      assigned, verified, abnormal, pending: assigned - verified - abnormal,
    }
  })
  return { timestamp: now, queued, nodes: rows, incidents }
}

export async function judgeDetails(id: string, tab: string, page: number, submissionId?: number) {
  if (!validNodeName(id)) return null
  const paging = { skip: (page - 1) * 30, take: 31 }
  const events = tab === 'events' ? await prisma.judgeConnectionEvent.findMany({
    where: { judgeId: id }, orderBy: { id: 'desc' }, ...paging, select: eventFields,
  }) : []
  const attempts = tab === 'attempts' ? await prisma.judgeAttempt.findMany({
    where: { judgeId: id, JudgeRun: { submissionId, Submission: visibleTraceSubmissions } },
    orderBy: [{ claimedAt: 'desc' }, { id: 'desc' }], ...paging, select: taskFields,
  }) : []
  const node = tab === 'data' ? await prisma.judgeNode.findFirst({ where: {
    judgeId: id, connected: true, lastSeenAt: { gte: new Date(Date.now() - 60_000) },
  }, select: { connectionId: true } }) : null
  const problems = tab === 'data' ? await prisma.problemJudgeHome.findMany({
    where: { judgeId: id, OR: [{ dataState: { not: 'READY' } }, { verifiedConnectionId: null },
      { verifiedConnectionId: { not: node?.connectionId ?? null } }] },
    select: { problemId: true, dataState: true, dataErrorCode: true, dataVerifiedAt: true,
      Problem: { select: { problemId: true, title: true } } }, orderBy: { problemId: 'asc' }, ...paging,
  }) : []
  return { more: Math.max(events.length, attempts.length, problems.length) > 30,
    events: events.slice(0, 30), attempts: attempts.slice(0, 30).map(attemptTrace), problems: problems.slice(0, 30) }
}

export async function submissionHistory(id: number) {
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) return null
  const submission = await prisma.submission.findFirst({
    where: { id, ...visibleTraceSubmissions },
    select: {
      id: true, oj: true, currentJudgeRunId: true,
      JudgeRuns: { orderBy: { runNumber: 'desc' }, select: {
        id: true, runNumber: true, result: true, score: true, testSetSlot: true, testSetManifestHash: true,
        Attempts: { select: { ...attemptFields, cases: true }, orderBy: { attemptNumber: 'asc' } },
      } },
    },
  })
  if (!submission) return null
  return { external: submission.oj !== 'carits' && !submission.JudgeRuns.length,
    runs: submission.JudgeRuns.map(run => ({ number: run.runNumber, current: run.id === submission.currentJudgeRunId,
      result: run.result, score: run.score, slot: run.testSetSlot, manifest: run.testSetManifestHash,
      attempts: run.Attempts.map(({ cases, ...attempt }) => ({ ...attemptTrace(attempt), verdicts: caseVerdicts(cases) })) })) }
}
