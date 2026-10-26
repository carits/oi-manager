import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  trainingSession: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  user: { findUnique: vi.fn(), findMany: vi.fn() },
  trainingSessionParticipant: { findUnique: vi.fn() },
  trainingSessionGroupChange: { findMany: vi.fn() },
  trainingInvitation: { findMany: vi.fn(), count: vi.fn() },
  submission: { findMany: vi.fn() },
}))
vi.mock('../src/prisma', () => ({ prisma: db }))
vi.mock('../src/lib/storage', () => ({ fileService: { download: vi.fn() } }))
vi.mock('../src/modules/training-engine/training-auth.service', () => ({ isOrganizationMember: vi.fn().mockResolvedValue(true), isTeamMember: vi.fn().mockResolvedValue(true), isOrganizationContestAdmin: vi.fn().mockResolvedValue(false), isTeamAdmin: vi.fn().mockResolvedValue(false) }))
vi.mock('../src/modules/authorization/capabilities', () => ({ resolveOrganizationAuthorization: vi.fn().mockResolvedValue(null), organizationCapabilityScope: vi.fn().mockReturnValue('none') }))

import { downloadTrainingProblemFile, getTrainingReport, listTrainingSessions } from '../src/modules/training-engine/training-engine.service'
import { TrainingReportQuerySchema } from '@oi-manager/contracts'

beforeEach(() => {
  vi.clearAllMocks()
  db.user.findUnique.mockResolvedValue({ role: 'user', status: 'active' })
  db.trainingSessionParticipant.findUnique.mockResolvedValue(null)
  db.trainingSessionGroupChange.findMany.mockResolvedValue([])
  db.submission.findMany.mockResolvedValue([])
  const users = Array.from({ length: 101 }, (_, index) => ({ id: index + 1, username: `student${index}`, avatar: null }))
  db.user.findMany.mockResolvedValue(users)
  const groups = [1, 2].map(id => ({ id, status: 'active', name: `分组${id}`, format: id === 1 ? 'ACM' : 'IOI', Members: users.map(user => ({ status: 'confirmed', participantId: user.id, groupId: id, Participant: { id: user.id, userId: user.id } })) }))
  db.trainingSession.findUnique.mockResolvedValue({
    id: 7, createdBy: '200', organizationId: null, teamId: null, currentRoundId: null,
    Rounds: [1, 2].map(id => ({ id, orderIndex: id, name: `阶段${id}`, lifecycle: 'ENDED', Groups: groups.map(group => ({ ...group, id: id * 10 + group.id })), Assignments: [] })),
  })
})

describe('教师训练报告', () => {
  it('列出两个阶段的全部四组，逐人明细可以翻到第101人', async () => {
    const report = await getTrainingReport(200, 7, { stageId: 1, groupId: 12, page: 3, pageSize: 50 })
    expect(report.groups).toHaveLength(4)
    expect(report.groups.map(group => group.format)).toEqual(['ACM', 'IOI', 'ACM', 'IOI'])
    expect(report.groups.every(group => group.participantCount === 101)).toBe(true)
    expect(report.ranking).toMatchObject({ stageId: 1, groupId: 12, total: 101, page: 3, pageCount: 3 })
    expect(report.ranking!.entries).toHaveLength(1)
  })
  it('不能把跨阶段组号当成有效报告范围', async () => {
    await expect(getTrainingReport(200, 7, { stageId: 1, groupId: 22 })).rejects.toMatchObject({ statusCode: 404 })
  })
  it('普通学员不能读取教师报告', async () => {
    await expect(getTrainingReport(1, 7)).rejects.toMatchObject({ statusCode: 403 })
  })
  it('没有阶段时返回空汇总而不是伪造排名', async () => {
    db.trainingSession.findUnique.mockResolvedValue({ id: 7, createdBy: '200', organizationId: null, teamId: null, Rounds: [] })
    expect(await getTrainingReport(200, 7)).toMatchObject({ groups: [], ranking: null })
  })
  it('报告查询要求阶段与分组同时提供并限制分页', () => {
    expect(TrainingReportQuerySchema.safeParse({ stageId: '1' }).success).toBe(false)
    expect(TrainingReportQuerySchema.safeParse({ pageSize: 101 }).success).toBe(false)
    expect(TrainingReportQuerySchema.safeParse({ stageId: '1', groupId: '12', page: 3 }).success).toBe(true)
  })
  it('非法附件编号在任何数据库访问前拒绝', async () => {
    await expect(downloadTrainingProblemFile(1, 7, 'old-uuid', { stageId: 1, groupId: 12, sessionProblemId: 4 })).rejects.toMatchObject({ statusCode: 400 })
    expect(db.trainingSession.findUnique).not.toHaveBeenCalled()
  })
  it('邀请单独分页，只查询当前用户的有效邀请且不扩大学员课堂访问范围', async () => {
    db.trainingSession.findMany.mockResolvedValue([])
    db.trainingSession.count.mockResolvedValue(0)
    db.trainingInvitation.count.mockResolvedValue(21)
    db.trainingInvitation.findMany.mockResolvedValue([{ id: 'invite-1', sessionId: 7, expiresAt: new Date(), Session: { title: '课堂邀请' } }])
    const result = await listTrainingSessions(1, { organizationId: 42, invitationPage: 3 })
    expect(result.items).toEqual([])
    expect(result.invitations).toMatchObject({ page: 3, pageSize: 10, total: 21, totalPages: 3 })
    expect(db.trainingInvitation.findMany).toHaveBeenCalledWith(expect.objectContaining({
      skip: 20, take: 10, where: expect.objectContaining({ inviteeUserId: 1, status: 'pending', expiresAt: expect.anything(), Session: expect.objectContaining({ AND: expect.arrayContaining([{ organizationId: 42 }]) }) }),
    }))
  })
})
