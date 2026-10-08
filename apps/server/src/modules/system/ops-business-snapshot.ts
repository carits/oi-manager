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
  database: { connections: number; maxConnections: number; longTransactions: number;
    idleTransactions: number; lockWaits: number; databaseBytes: number }
}

// 固定白名单；缺少独立来源的业务窗口保持缺项，不能拿通用队列计数冒充。
export function opsBusinessSnapshot(source: OperationalCounts, nodeId: string) {
  const missing = [
    'queue.oldestWaitingSeconds', 'stable.readerWriter', 'evolving.readerWriter',
    'generation.independent', 'promotion.independent', 'contribution.independent',
    'rewards.independent', 'judge.results.persistedAck',
  ]
  return {
    schemaVersion: 1 as const,
    nodeId,
    environment: 'production' as const,
    observedAt: new Date().toISOString(),
    sourceObservedAt: source.generatedAt,
    quality: 'partial' as const,
    window: { id: null, startedAt: null, endedAt: null, complete: false, samples: 1, truncated: false },
    facts: {
      queues: source.queues,
      backlog: source.backlog,
      recentFailures: source.recentFailures,
      database: source.database,
    },
    missing,
  }
}
