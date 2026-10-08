import { describe, expect, it } from 'vitest'
import { opsBusinessSnapshot } from '../src/modules/system/ops-business-snapshot'

describe('Ops 业务白名单快照', () => {
  it('只投影固定聚合，并明确标记尚无来源的关键事实', () => {
    const source = {
      generatedAt: '2026-10-09T00:00:00.000Z',
      queues: { judgeRuns: { QUEUED: 2 }, judgeAttempts: { RUNNING: 1 }, rejudgeBatches: {},
        hackAttempts: {}, testcaseCandidates: {}, ojFetchJobs: {} },
      backlog: { queuedRuns: 2, activeAttempts: 1, pendingHacks: 0, pendingOjFetch: 0 },
      recentFailures: { judgeInfrastructure: 0, rejudgeBatches: 0, hackAttempts: 0,
        testcaseCandidates: 0, ojFetchJobs: 0 },
      database: { connections: 2, maxConnections: 100, longTransactions: 0,
        idleTransactions: 0, lockWaits: 0, databaseBytes: 1024 },
      accidentalSecret: 'never-include',
    }
    const snapshot = opsBusinessSnapshot(source, 'main-aliyun')
    expect(snapshot).toMatchObject({ schemaVersion: 1, nodeId: 'main-aliyun', quality: 'partial',
      sourceObservedAt: source.generatedAt, window: { complete: false, samples: 1 } })
    expect(snapshot.facts.backlog.queuedRuns).toBe(2)
    expect(snapshot.missing).toContain('judge.results.persistedAck')
    expect(JSON.stringify(snapshot)).not.toContain('never-include')
  })
})
