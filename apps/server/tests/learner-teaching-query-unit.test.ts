import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ recipients: vi.fn(), participants: vi.fn(), assignmentPolicy: vi.fn(), trainingPolicy: vi.fn() }))
vi.mock('../src/prisma', () => ({ prisma: { assignmentRecipient: { findMany: mocks.recipients }, trainingSessionParticipant: { findMany: mocks.participants } } }))
vi.mock('../src/modules/assignment/assignment.policy', () => ({ canManageAssignmentResource: mocks.assignmentPolicy }))
vi.mock('../src/modules/training-engine/training-engine.service', () => ({ canManageSession: mocks.trainingPolicy }))
import { getLearnerTeachingActivities } from '../src/modules/organization/application/learner-teaching-query'

const dueAt = new Date('2026-10-27T12:00:00Z')
const assignment = (id: number, creatorUserId = 10, organizationId = 2) => ({
  status: 'ACTIVE', dueAtEffective: dueAt,
  Assignment: { id, title: `作业${id}`, status: 'OPEN', organizationId, teamId: null, CreatorMembership: { userId: creatorUserId } },
})
const training = (id: number, createdBy = '10', organizationId = 2) => ({ Session: {
  id, title: `训练${id}`, createdBy, organizationId, teamId: null,
  Rounds: [{ id: id + 100, name: '已确认阶段', lifecycle: 'RUNNING', Members: [{ groupId: id + 200 }] }],
} })

describe('学员档案教学行动的资源域边界', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.recipients.mockResolvedValue([])
    mocks.participants.mockResolvedValue([])
    mocks.assignmentPolicy.mockResolvedValue(false)
    mocks.trainingPolicy.mockResolvedValue(false)
  })
  it('档案可见不放开其他教师的作业和训练，逐项重用领域策略', async () => {
    mocks.recipients.mockResolvedValue([assignment(1), assignment(2, 20), assignment(3, 10, 9)])
    mocks.participants.mockResolvedValue([training(4), training(5, '20'), training(6, '10', 9)])
    mocks.assignmentPolicy.mockImplementation(async (_viewer: number, resource: { creatorUserId: number }) => resource.creatorUserId === 10)
    mocks.trainingPolicy.mockImplementation(async (_viewer: number, resource: { createdBy: string }) => resource.createdBy === '10')
    const result = await getLearnerTeachingActivities(10, 2, 30)
    expect(result.assignments).toEqual([{ id: 1, title: '作业1', status: 'OPEN', learnerStatus: 'ACTIVE', dueAt: dueAt.toISOString() }])
    expect(result.trainings).toEqual([{ id: 4, title: '训练4', stageId: 104, stageName: '已确认阶段', stageStatus: 'RUNNING', groupId: 204 }])
    expect(mocks.assignmentPolicy).toHaveBeenCalledTimes(2)
    expect(mocks.assignmentPolicy).toHaveBeenCalledWith(10, { organizationId: 2, teamId: null, creatorUserId: 20 })
    expect(mocks.trainingPolicy).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(result)).not.toMatch(/作业2|训练5|score|result|submissionCount|assignmentCount/)
  })
  it('撤销后的领域拒绝即时生效，不缓存上次许可或返回未过滤总数', async () => {
    mocks.recipients.mockResolvedValue([assignment(1)])
    mocks.participants.mockResolvedValue([training(2)])
    mocks.assignmentPolicy.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    mocks.trainingPolicy.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect((await getLearnerTeachingActivities(10, 2, 30)).assignments).toHaveLength(1)
    expect(await getLearnerTeachingActivities(10, 2, 30)).toEqual({ assignments: [], trainings: [] })
  })
  it('只查询目标组织有效学员事实，以有限近期窗口生成行动而不是虚假总数', async () => {
    mocks.recipients.mockResolvedValue(Array.from({ length: 10 }, (_, index) => assignment(index + 1)))
    mocks.participants.mockResolvedValue(Array.from({ length: 10 }, (_, index) => training(index + 1)))
    mocks.assignmentPolicy.mockResolvedValue(true)
    mocks.trainingPolicy.mockResolvedValue(true)
    const result = await getLearnerTeachingActivities(10, 2, 30)
    expect(result.assignments.map(item => item.id)).toEqual([1, 2, 3, 4, 5])
    expect(result.trainings).toHaveLength(5)
    expect(mocks.recipients).toHaveBeenCalledWith(expect.objectContaining({ take: 40, where: expect.objectContaining({ userId: 30, status: { not: 'REMOVED' }, Assignment: expect.objectContaining({ organizationId: 2 }) }) }))
    expect(mocks.participants).toHaveBeenCalledWith(expect.objectContaining({ take: 40, where: { userId: 30, status: 'active', accessRevokedAt: null, Session: { organizationId: 2 } } }))
    const selection = mocks.participants.mock.calls[0][0].select.Session.select
    expect(selection.Rounds.where.Members.some).toEqual({ status: 'confirmed', Participant: { userId: 30 } })
  })
  it('未参加已确认阶段的参与者不产生训练入口，不用整场当前阶段冒充本人安排', async () => {
    mocks.participants.mockResolvedValue([{ Session: { ...training(1).Session, Rounds: [] } }])
    mocks.trainingPolicy.mockResolvedValue(true)
    expect((await getLearnerTeachingActivities(10, 2, 30)).trainings).toEqual([])
    expect(mocks.trainingPolicy).not.toHaveBeenCalled()
  })
})
