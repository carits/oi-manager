import { afterEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../src/prisma'
import { getTrainingPeerProgress } from '../src/modules/training-engine/training-engine.service'
import { TrainingPeerProgressSchema } from '@oi-manager/contracts'

afterEach(() => vi.restoreAllMocks())

function scenario() {
  const users = Array.from({ length: 101 }, (_, index) => ({ id: `user-${index}`, username: `student-${String(index).padStart(3, '0')}`, avatar: null }))
  const members = users.map(user => ({ participantId: `participant-${user.id}`, groupId: 'group-a', status: 'confirmed', Participant: { id: `participant-${user.id}`, userId: user.id } }))
  const session = {
    id: 'session', organizationId: null, teamId: null, createdBy: 'coach', currentRoundId: 'stage',
    Rounds: [{ id: 'stage', orderIndex: 0, name: '阶段', Groups: [{ id: 'group-a', name: '基础组', format: 'IOI',
      Members: [...members, { participantId: null, groupId: 'group-a', status: 'invited', Participant: null }] }],
      Assignments: [{ groupId: 'group-a', active: true, sessionProblemId: 'problem-a', orderIndex: 26, alias: '组内别名', SessionProblem: { titleSnapshot: '快照标题' } }] }],
  }
  vi.spyOn(prisma.trainingSession, 'findUnique').mockResolvedValue(session as never)
  vi.spyOn(prisma.user, 'findUnique').mockResolvedValue({ role: 'user', status: 'active' } as never)
  vi.spyOn(prisma.user, 'findMany').mockResolvedValue(users as never)
  vi.spyOn(prisma.trainingSessionParticipant, 'findUnique').mockImplementation(async (query: any) => {
    const id = query.where.sessionId_userId.userId
    return id === 'coach' ? null : { id: `participant-${id}`, userId: id, status: 'active', accessRevokedAt: null } as never
  })
  vi.spyOn(prisma.submission, 'findMany').mockResolvedValue(users.map((user, index) => ({
    id: index + 1, userId: user.id, trainingSessionProblemId: 'problem-a', trainingRoundId: 'stage',
    trainingElapsedSeconds: 10, createdAt: new Date('2026-10-07T00:00:00Z'),
    CurrentJudgeRun: { status: 'FINALIZED', result: index === 100 ? 'Wrong Answer' : 'Accepted', score: index === 100 ? 30 : 100 },
  })) as never)
}

describe('训练本人状态与整组完成统计', () => {
  it('returns own cells at rank 101 even when search and pagination omit that user', async () => {
    scenario()
    const result = await getTrainingPeerProgress('user-100', 'session', { stageId: 'stage', groupId: 'group-a', keyword: 'student-000', pageSize: 1 })
    expect(result.currentUserRank).toBe(101)
    expect(result.entries.map(entry => entry.user.id)).toEqual(['user-0'])
    expect(result.viewerCells).toEqual([expect.objectContaining({ score: 30, state: 'PARTIAL' })])
    expect(result.problems[0]).toMatchObject({ orderIndex: 26, alias: '组内别名', currentFullCount: 100 })
    expect(result.total).toBe(101)
    expect(result.matchedCount).toBe(1)
    expect(TrainingPeerProgressSchema.safeParse(result).success).toBe(true)
  })
  it('does not invent teacher own cells and excludes pending invitees from totals', async () => {
    scenario()
    const result = await getTrainingPeerProgress('coach', 'session', { stageId: 'stage', groupId: 'group-a', pageSize: 1 })
    expect(result.viewerCells).toBeNull()
    expect(result.total).toBe(101)
    expect(result.problems[0].currentFullCount).toBe(100)
    expect(result.entries).toHaveLength(1)
  })
})
