import { describe, expect, it } from 'vitest'
import { opsBusinessSnapshot } from '../src/modules/system/ops-business-snapshot'

describe('Ops 业务白名单快照', () => {
  it('只投影固定聚合，并明确标记尚无来源的关键事实', () => {
    const source = {
      generatedAt: new Date().toISOString(),
      queues: { judgeRuns: { QUEUED: 2 }, judgeAttempts: { RUNNING: 1 }, rejudgeBatches: {},
        hackAttempts: {}, testcaseCandidates: {}, ojFetchJobs: {} },
      backlog: { queuedRuns: 2, activeAttempts: 1, pendingHacks: 0, pendingOjFetch: 0 },
      recentFailures: { judgeInfrastructure: 0, rejudgeBatches: 0, hackAttempts: 0,
        testcaseCandidates: 0, ojFetchJobs: 0 },
      database: { connections: 2, maxConnections: 100, longTransactions: 0,
        idleTransactions: 0, lockWaits: 0, databaseBytes: 1024, connectionUtilizationPercent: 2 },
      accidentalSecret: 'never-include',
    }
    const snapshot = opsBusinessSnapshot(source, 'main-aliyun')
    expect(snapshot).toMatchObject({ schemaVersion: 1, nodeId: 'main-aliyun', quality: 'partial',
      sourceObservedAt: source.generatedAt, window: { complete: false, samples: 1 } })
    expect(snapshot.ttlSeconds).toBe(360)
    expect(snapshot.facts.backlog).toMatchObject({ source: 'postgresql', quality: 'available',
      sourceObservedAt: source.generatedAt, value: { queuedRuns: 2 } })
    expect(snapshot.facts.queues.value.judgeRuns).toEqual({ QUEUED: 2, RUNNING: 0, FINALIZED: 0, CANCELLED: 0 })
    expect(snapshot.facts.database.value).not.toHaveProperty('connectionUtilizationPercent')
    expect(snapshot.missing).toContain('judge.results.persistedAck')
    expect(JSON.stringify(snapshot)).not.toContain('never-include')
    expect(() => opsBusinessSnapshot({ ...source, queues: { ...source.queues,
      hackAttempts: { unexpected: 1 } } }, 'main-aliyun')).toThrow('OPS_BUSINESS_UNKNOWN_STATE')
    expect(opsBusinessSnapshot({ ...source, database: { ...source.database, connections: null } },
      'main-aliyun')).toMatchObject({ facts: { database: { quality: 'missing', value: null } },
        missing: expect.arrayContaining(['database.health']) })
  })
})
