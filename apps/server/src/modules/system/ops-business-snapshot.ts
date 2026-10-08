interface OperationalCounts {
  generatedAt: string
  queues: {
    judgeRuns: Record<string, number>
    judgeAttempts: Record<string, number>
    rejudgeBatches: Record<string, number>
    hackAttempts: Record<string, number>
    testcaseCandidates: Record<string, number>
    ojFetchJobs: Record<string, number>
  }
  backlog: { queuedRuns: number; activeAttempts: number; pendingHacks: number; pendingOjFetch: number }
  recentFailures: { judgeInfrastructure: number; rejudgeBatches: number; hackAttempts: number;
    testcaseCandidates: number; ojFetchJobs: number }
  database: { connections: number | null; maxConnections: number | null; longTransactions: number | null;
    idleTransactions: number | null; lockWaits: number | null; databaseBytes: number | null }
}

const RUN_STATES = ['QUEUED', 'RUNNING', 'FINALIZED', 'CANCELLED'] as const
const ATTEMPT_STATES = ['QUEUED', 'CLAIMED', 'COMPILING', 'RUNNING', 'FINALIZING', 'SUCCEEDED', 'USER_ERROR', 'INFRA_ERROR', 'CANCELLED'] as const
const BATCH_STATES = ['CREATED', 'QUEUING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const
const HACK_STATES = ['queuing', 'judging', 'finalizing', 'accepted', 'rejected', 'system_error', 'stale'] as const
const CANDIDATE_STATES = ['VALIDATED', 'PROMOTING', 'PROMOTED', 'REDUNDANT', 'REJECTED', 'FAILED', 'STALE',
  'UPLOADED', 'ADMITTED', 'VALIDATING', 'EVALUATING_L1', 'EVALUATING_L2', 'EVALUATING_HOLDOUT',
  'ELIGIBLE', 'SELECTED', 'EXPIRED', 'ELIGIBLE_NOT_SELECTED', 'WAITING_REPLACEMENT'] as const
const OJ_FETCH_STATES = ['pending', 'fetching', 'success', 'failed'] as const
export const OPS_BUSINESS_TTL_SECONDS = 360

function count(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('OPS_BUSINESS_COUNT_INVALID')
  return value
}

function fixedStates<const T extends readonly string[]>(source: Record<string, number>, states: T): Record<T[number], number> {
  const allowed = new Set<string>(states)
  if (Object.keys(source).some(key => !allowed.has(key))) throw new Error('OPS_BUSINESS_UNKNOWN_STATE')
  return Object.fromEntries(states.map(state => [state, count(source[state] ?? 0)])) as Record<T[number], number>
}

function fact<T>(value: T, observedAt: string) {
  return { source: 'postgresql' as const, sourceObservedAt: observedAt, quality: 'available' as const, value }
}

// 固定白名单；缺少独立来源的业务窗口保持缺项，不能拿通用队列计数冒充。
export function opsBusinessSnapshot(source: OperationalCounts, nodeId: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(nodeId)) throw new Error('OPS_BUSINESS_NODE_ID_INVALID')
  const sourceTime = Date.parse(source.generatedAt)
  if (!Number.isFinite(sourceTime) || sourceTime > Date.now() + 5_000
    || Date.now() - sourceTime > 30_000) throw new Error('OPS_BUSINESS_SOURCE_TIME_INVALID')
  const missing = [
    'queue.oldestWaitingSeconds', 'stable.readerWriter', 'evolving.readerWriter',
    'generation.independent', 'promotion.independent', 'contribution.independent',
    'rewards.independent', 'judge.results.persistedAck',
  ]
  const db = source.database
  const database = [db.connections, db.maxConnections, db.longTransactions, db.idleTransactions,
    db.lockWaits, db.databaseBytes].some(value => value === null) ? null : {
    connections: count(db.connections!), maxConnections: count(db.maxConnections!),
    longTransactions: count(db.longTransactions!), idleTransactions: count(db.idleTransactions!),
    lockWaits: count(db.lockWaits!), databaseBytes: count(db.databaseBytes!),
  }
  if (!database) missing.push('database.health')
  return {
    schemaVersion: 1 as const,
    nodeId,
    environment: 'production' as const,
    observedAt: new Date().toISOString(),
    sourceObservedAt: source.generatedAt,
    ttlSeconds: OPS_BUSINESS_TTL_SECONDS,
    quality: 'partial' as const,
    window: { id: null, startedAt: null, endedAt: null, complete: false, samples: 1, truncated: false },
    facts: {
      queues: fact({
        judgeRuns: fixedStates(source.queues.judgeRuns, RUN_STATES),
        judgeAttempts: fixedStates(source.queues.judgeAttempts, ATTEMPT_STATES),
        rejudgeBatches: fixedStates(source.queues.rejudgeBatches, BATCH_STATES),
        hackAttempts: fixedStates(source.queues.hackAttempts, HACK_STATES),
        testcaseCandidates: fixedStates(source.queues.testcaseCandidates, CANDIDATE_STATES),
        ojFetchJobs: fixedStates(source.queues.ojFetchJobs, OJ_FETCH_STATES),
      }, source.generatedAt),
      backlog: fact({
        queuedRuns: count(source.backlog.queuedRuns), activeAttempts: count(source.backlog.activeAttempts),
        pendingHacks: count(source.backlog.pendingHacks), pendingOjFetch: count(source.backlog.pendingOjFetch),
      }, source.generatedAt),
      recentFailures: fact({
        judgeInfrastructure: count(source.recentFailures.judgeInfrastructure),
        rejudgeBatches: count(source.recentFailures.rejudgeBatches),
        hackAttempts: count(source.recentFailures.hackAttempts),
        testcaseCandidates: count(source.recentFailures.testcaseCandidates),
        ojFetchJobs: count(source.recentFailures.ojFetchJobs),
      }, source.generatedAt),
      database: database ? fact(database, source.generatedAt)
        : { source: 'postgresql' as const, sourceObservedAt: source.generatedAt, quality: 'missing' as const, value: null },
    },
    missing,
  }
}
