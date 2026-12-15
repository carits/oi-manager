import request from 'supertest'
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { PersonalLearningFeedSchema } from '@oi-manager/contracts'
import { prisma } from '../src/prisma'
import { getMyLearningTasks } from '../src/modules/dashboard/application/learning-feed.service'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { createTestApp } from './helpers/testRequest'
import { generateTestToken } from './helpers/testToken'

type Fixture = Awaited<ReturnType<typeof createTestUser>>
const app = createTestApp()
let school: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
let student: Fixture
const future = () => new Date(Date.now() + 3600000)
async function assignment(title: string, recipient = true, overrides: Record<string, unknown> = {}) {
  return prisma.assignment.create({ data: {
    title, organizationId: school.school.id, createdByMembershipId: school.principal.membershipId,
    status: 'OPEN', openAt: new Date(Date.now() - 60000), dueAt: future(), closeAt: future(), ...overrides,
    ...(recipient ? { Recipients: { create: { userId: student.user.id, membershipId: student.organization!.membershipId,
      dueAtEffective: future(), closeAtEffective: future() } } } : {}),
  } })
}
async function activeTraining(organizationId: number | null) {
  const session = await prisma.trainingSession.create({ data: { title: '当前训练', organizationId, createdBy: String(school.principal.userId) } })
  const stage = await prisma.trainingSessionRound.create({ data: { sessionId: session.id, name: '阶段', orderIndex: 0, lifecycle: 'RUNNING', startedAt: new Date() } })
  const group = await prisma.trainingSessionGroup.create({ data: { roundId: stage.id, name: '本人分组' } })
  const participant = await prisma.trainingSessionParticipant.create({ data: { sessionId: session.id, userId: student.user.id } })
  const member = await prisma.trainingRoundMember.create({ data: { roundId: stage.id, groupId: group.id, participantId: participant.id, status: 'confirmed' } })
  await prisma.trainingSession.update({ where: { id: session.id }, data: { currentRoundId: stage.id } })
  return { session, stage, group, participant, member }
}
beforeEach(async () => {
  school = await createTestSchoolWithPrincipal()
  student = await createTestUser({ organization: { role: 'student', organizationId: school.school.id } })
})
describe('个人学习任务真实数据库边界', () => {
  it('只显示本人已分配且已发布作业；无需团队成员记录', async () => {
    const visible = await assignment('本人作业')
    await assignment('未分配', false)
    await assignment('未来才发布', true, { status: 'SCHEDULED', publishAt: new Date(Date.now() + 600000), openAt: new Date(Date.now() + 1200000) })
    await assignment('草稿', true, { status: 'DRAFT' })
    const removed = await assignment('已移除')
    await prisma.assignmentRecipient.updateMany({ where: { assignmentId: removed.id }, data: { status: 'REMOVED' } })
    const data = await getMyLearningTasks(student.user.id)
    expect(data.items.map(item => item.resourceId)).toEqual([visible.id])
    expect(PersonalLearningFeedSchema.safeParse(data).success).toBe(true)
    const other = await createTestUser({ organization: { role: 'student', organizationId: school.school.id } })
    expect((await getMyLearningTasks(other.user.id)).items).toEqual([])
    const token = generateTestToken({ userId: student.user.id, username: student.user.username, accountRole: 'user', workspaceMode: 'work' })
    const homeworks = await request(app).get('/api/me/homeworks').set('Cookie', 'oi_session=' + token).set('x-oi-organization-id', String(school.school.id))
    expect(homeworks.status).toBe(200)
    expect(homeworks.body.data.map((item: { id: number }) => item.id)).toEqual([visible.id])
    const organizationFeed = await request(app).get('/api/me/organization-learning-tasks').set('Cookie', 'oi_session=' + token).set('x-oi-organization-id', String(school.school.id))
    expect(organizationFeed.status).toBe(200)
    expect(organizationFeed.body.data.items).toEqual([expect.objectContaining({ kind: 'assignment', resourceId: visible.id, organizationId: school.school.id })])
    const otherToken = generateTestToken({ userId: other.user.id, username: other.user.username, accountRole: 'user', workspaceMode: 'work' })
    const denied = await request(app).get('/api/me/homeworks').set('Cookie', 'oi_session=' + otherToken).set('x-oi-organization-id', String(school.school.id))
    expect(denied.body.data).toEqual([])
  })
  it('开放作业完成全部必做后从个人待办移除，订正仍单独保留', async () => {
    const row = await assignment('已完成作业')
    const problem = await prisma.problem.create({ data: { title: '已完成题', problemId: 'DONE1', platform: 'carits', status: 'published', ownerId: school.principal.userId } })
    const assignmentProblem = await prisma.assignmentProblem.create({ data: { assignmentId: row.id, problemId: problem.id, orderIndex: 0, judgeConfigSnapshot: '{}', judgeConfigHash: createHash('sha256').update('{}').digest('hex') } })
    const recipient = await prisma.assignmentRecipient.findUniqueOrThrow({ where: { assignmentId_userId: { assignmentId: row.id, userId: student.user.id } } })
    await prisma.assignmentProblemProgress.create({ data: { assignmentId: row.id, assignmentProblemId: assignmentProblem.id, recipientId: recipient.id, learningStatus: 'COMPLETED', completedAt: new Date() } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
    await prisma.assignmentCorrection.create({ data: { assignmentId: row.id, assignmentProblemId: assignmentProblem.id, recipientId: recipient.id, assignedBy: String(school.principal.userId), dueAt: future() } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([expect.objectContaining({ kind: 'correction', resourceId: row.id })])
  })
  it('成员失效、组织停用及角色撤销后，旧分配不能泄露任务', async () => {
    await assignment('旧分配')
    await prisma.organizationMembership.update({ where: { id: student.organization!.membershipId }, data: { status: 'disabled' } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
    await prisma.organizationMembership.update({ where: { id: student.organization!.membershipId }, data: { status: 'active' } })
    await prisma.organizationMembershipRole.deleteMany({ where: { membershipId: student.organization!.membershipId } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
    await prisma.organizationMembershipRole.create({ data: { membershipId: student.organization!.membershipId, roleKey: 'student' } })
    await prisma.organization.update({ where: { id: school.school.id }, data: { status: 'disabled' } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
  })
  it('订正独立于常规完成状态，保留原作业题目上下文且不包含他人订正', async () => {
    const row = await assignment('待订正原作业', true, { status: 'REVIEWING' })
    const problem = await prisma.problem.create({ data: { title: '题目', problemId: 'L1', platform: 'carits', status: 'published', ownerId: school.principal.userId } })
    const ap = await prisma.assignmentProblem.create({ data: { assignmentId: row.id, problemId: problem.id, orderIndex: 0, judgeConfigSnapshot: '{}', judgeConfigHash: createHash('sha256').update('{}').digest('hex') } })
    const recipient = await prisma.assignmentRecipient.findUniqueOrThrow({ where: { assignmentId_userId: { assignmentId: row.id, userId: student.user.id } } })
    await prisma.assignmentRecipient.update({ where: { id: recipient.id }, data: { status: 'COMPLETED' } })
    const correction = await prisma.assignmentCorrection.create({ data: { assignmentId: row.id, assignmentProblemId: ap.id,
      recipientId: recipient.id, assignedBy: String(school.principal.userId), dueAt: future() } })
    const data = await getMyLearningTasks(student.user.id)
    expect(data.items).toEqual([expect.objectContaining({ kind: 'correction', resourceId: row.id, problemId: ap.id, organizationId: school.school.id })])
    expect(JSON.stringify(data)).not.toContain('assignedBy')
    await prisma.assignmentCorrection.update({ where: { id: correction.id }, data: { status: 'CORRECTED' } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
  })
  it('已结束作业仍保留有效订正入口，订正完成后才移除', async () => {
    const past = new Date(Date.now() - 60000)
    const row = await assignment('已结束但需订正', true, { status: 'RELEASED', dueAt: past, closeAt: past })
    const recipient = await prisma.assignmentRecipient.findUniqueOrThrow({ where: { assignmentId_userId: { assignmentId: row.id, userId: student.user.id } } })
    await prisma.assignmentRecipient.update({ where: { id: recipient.id }, data: { status: 'COMPLETED', dueAtEffective: past, closeAtEffective: past } })
    const problem = await prisma.problem.create({ data: { title: '结束后订正题', problemId: 'RELEASED-CORRECTION', platform: 'carits', status: 'published', ownerId: school.principal.userId } })
    const assignmentProblem = await prisma.assignmentProblem.create({ data: { assignmentId: row.id, problemId: problem.id, orderIndex: 0, judgeConfigSnapshot: '{}', judgeConfigHash: createHash('sha256').update('{}').digest('hex') } })
    const correction = await prisma.assignmentCorrection.create({ data: { assignmentId: row.id, assignmentProblemId: assignmentProblem.id, recipientId: recipient.id, assignedBy: String(school.principal.userId), dueAt: future() } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([expect.objectContaining({ kind: 'correction', resourceId: row.id, problemId: assignmentProblem.id })])
    await prisma.assignmentCorrection.update({ where: { id: correction.id }, data: { status: 'CORRECTED' } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
  })
  it('个人首页聚合有权的训练，组织首页仅展示该组织当前分组', async () => {
    const other = await createTestSchoolWithPrincipal()
    const membership = await prisma.organizationMembership.create({ data: {
      organizationId: other.school.id, userId: student.user.id, memberRole: 'student', relationType: 'enrolled', status: 'active',
    } })
    await prisma.organizationMembershipRole.create({ data: { membershipId: membership.id, roleKey: 'student' } })
    const personal = await activeTraining(null)
    const a = await activeTraining(school.school.id)
    const b = await activeTraining(other.school.id)
    const expected = (item: typeof a) => expect.objectContaining({
      kind: 'training', resourceId: item.session.id, stageId: item.stage.id, groupId: item.group.id,
    })
    const aggregate = await getMyLearningTasks(student.user.id)
    expect(aggregate.items).toHaveLength(3)
    expect(aggregate.items).toEqual(expect.arrayContaining([expected(personal), expected(a), expected(b)]))
    expect((await getMyLearningTasks(student.user.id, school.school.id)).items).toEqual([expected(a)])
    expect((await getMyLearningTasks(student.user.id, other.school.id)).items).toEqual([expected(b)])
    await prisma.organizationMembership.update({ where: { id: membership.id }, data: { status: 'disabled' } })
    expect((await getMyLearningTasks(student.user.id, other.school.id)).items).toEqual([])
  })
  it('仅聚合当前已确认训练分组，撤权与未启动阶段不显示', async () => {
    const { stage, group, participant, member } = await activeTraining(school.school.id)
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([expect.objectContaining({ kind: 'training', stageId: stage.id, groupId: group.id })])
    await prisma.trainingRoundMember.update({ where: { id: member.id }, data: { status: 'pending' } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
    await prisma.trainingRoundMember.update({ where: { id: member.id }, data: { status: 'confirmed' } })
    await prisma.trainingSessionRound.update({ where: { id: stage.id }, data: { lifecycle: 'PENDING' } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
    await prisma.trainingSessionRound.update({ where: { id: stage.id }, data: { lifecycle: 'RUNNING' } })
    await prisma.trainingSessionParticipant.update({ where: { id: participant.id }, data: { accessRevokedAt: new Date() } })
    expect((await getMyLearningTasks(student.user.id)).items).toEqual([])
  })
  it('端点只允许本人个人上下文，未经登录不能查询', async () => {
    await assignment('本人作业')
    const token = generateTestToken({ userId: student.user.id, username: student.user.username, accountRole: 'user', workspaceMode: 'personal' })
    const response = await request(app).get('/api/me/learning-tasks').set('Cookie', 'oi_session=' + token)
    expect(response.status).toBe(200)
    expect(PersonalLearningFeedSchema.safeParse(response.body.data).success).toBe(true)
    expect(response.body.data.items).toHaveLength(1)
    expect((await request(app).get('/api/me/learning-tasks?organizationId=999').set('Cookie', 'oi_session=' + token)).status).toBe(422)
    expect((await request(app).get('/api/me/learning-tasks')).status).toBe(401)
    const work = generateTestToken({ userId: student.user.id, username: student.user.username, accountRole: 'user', workspaceMode: 'work' })
    expect((await request(app).get('/api/me/learning-tasks').set('Cookie', 'oi_session=' + work).set('x-oi-organization-id', String(school.school.id))).status).toBe(403)
  })
})
