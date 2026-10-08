import { describe, expect, it, vi } from 'vitest'
import { acquireJudgeClaimAdmission, type JudgeExecutionSession } from '../src/modules/judge/application/judge-home-execution.service'

const session: JudgeExecutionSession = {
  judgeId: 'judge-a', connectionId: 'connection-a', processBootId: 'boot-a', languages: ['cpp17'],
}

function fixture(overrides: Record<string, unknown> = {}) {
  const steps: string[] = []
  const node = { enabled: true, connected: true, draining: false,
    connectionId: 'connection-a', processBootId: 'boot-a', ...overrides }
  const tx = {
    $executeRaw: vi.fn(async () => { steps.push('advisory'); return 1 }),
    $queryRaw: vi.fn(async () => { steps.push('row'); return [{ judgeId: 'judge-a' }] }),
    judgeNode: { findUnique: vi.fn(async () => { steps.push('state'); return node }) },
  }
  return { tx, steps }
}

describe('Judge claim admission', () => {
  it('takes both advisory locks and the node row lock before reading persistent admission', async () => {
    const { tx, steps } = fixture()
    expect(await acquireJudgeClaimAdmission(tx as never, session.judgeId, session)).toBe(true)
    expect(steps).toEqual(['advisory', 'advisory', 'row', 'state'])
  })

  it.each([
    [{ draining: true }, session],
    [{ enabled: false }, session],
    [{ connected: false }, session],
    [{ connectionId: 'replaced' }, session],
    [{ processBootId: 'replaced' }, session],
    [{}, { ...session, judgeId: 'other' }],
  ])('rejects paused or stale sessions', async (node, incoming) => {
    const { tx } = fixture(node)
    expect(await acquireJudgeClaimAdmission(tx as never, session.judgeId, incoming)).toBe(false)
  })
})
