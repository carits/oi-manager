import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { AssignmentBatchCorrectionBodySchema } from '@oi-manager/contracts'
import { prisma } from '../src/prisma'
import { createTestApp } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestTeam, createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'

const app = createTestApp()
let school: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
let students: Array<Awaited<ReturnType<typeof createTestUser>>>
let assignmentId: number, problemId: number, token: string
let recipientIds: number[]
const post = (path: string, auth = token, organization = school.school.id) => request(app).post('/api/assignments/' + assignmentId + path).set('Cookie', 'oi_session=' + auth).set('X-OI-Organization-ID', String(organization))
const correctionBody = () => ({ requestKey: randomUUID(), expectedRevision: 0, recipientIds, assignmentProblemId: problemId, requiredScore: 70, reason: '请重新检查边界条件' })
const draftBody = () => ({ requestKey: randomUUID(), expectedRevision: 0, recipientIds: [recipientIds[0]], title: '未达标学生巩固', openAt: new Date().toISOString(), dueAt: new Date(Date.now() + 3600000).toISOString(), closeAt: new Date(Date.now() + 3600000).toISOString() })
beforeEach(async () => {
  school = await createTestSchoolWithPrincipal()
  token = generateTestToken({ userId: school.principal.userId, username: school.principal.username, accountRole: 'user', workspaceMode: 'work' })
  students = []
  for (let index = 0; index < 2; index++) students.push(await createTestUser({ organization: { role: 'student', organizationId: school.school.id } }))
  const dueAt = new Date(Date.now() + 3600000)
  const assignment = await prisma.assignment.create({ data: { title: '原作业', organizationId: school.school.id, createdByMembershipId: school.principal.membershipId, status: 'OPEN', openAt: new Date(Date.now() - 60000), dueAt, closeAt: dueAt,
    Recipients: { create: students.map(student => ({ userId: student.user.id, membershipId: student.organization!.membershipId, dueAtEffective: dueAt, closeAtEffective: dueAt })) },
  }, include: { Recipients: { orderBy: { id: 'asc' } } } })
  assignmentId = assignment.id; recipientIds = assignment.Recipients.map(row => row.id)
  const problem = await prisma.problem.create({ data: { title: '订正原题', platform: 'carits', problemId: 'REMEDIATION', ownerId: school.principal.userId, status: 'published' } })
  const ap = await prisma.assignmentProblem.create({ data: { assignmentId, problemId: problem.id, orderIndex: 0, maxScore: 80, targetScore: 60, judgeConfigSnapshot: '{}', judgeConfigHash: 'fixture' } })
  problemId = ap.id
})
describe('教师矩阵批量补救的真实事务', () => {
  it('范围契约要求明确数字名单、版本与幂等键，重复和超量拒绝', () => {
    const body = correctionBody()
    expect(AssignmentBatchCorrectionBodySchema.safeParse(body).success).toBe(true)
    for (const changed of [{ recipientIds: [] }, { recipientIds: [recipientIds[0], recipientIds[0]] }, { recipientIds: Array.from({ length: 101 }, (_, index) => index + 1) }, { recipientIds: [randomUUID()] }, { requestKey: undefined }, { expectedRevision: -1 }, { allStudents: true }]) {
      expect(AssignmentBatchCorrectionBodySchema.safeParse({ ...body, ...changed }).success).toBe(false)
    }
  })
  it('按输入顺序完整回报创建和已存在；不覆盖已有订正分数或说明', async () => {
    await prisma.assignmentCorrection.create({ data: { assignmentId, assignmentProblemId: problemId, recipientId: recipientIds[1], assignedBy: String(school.principal.userId), requiredScore: 50, reason: '原说明' } })
    const response = await post('/corrections/batch').send(correctionBody())
    expect(response.status).toBe(200)
    expect(response.body.data.items).toEqual([{ recipientId: recipientIds[0], status: 'created' }, { recipientId: recipientIds[1], status: 'already_exists' }])
    const rows = await prisma.assignmentCorrection.findMany({ orderBy: { recipientId: 'asc' } })
    expect(rows.map(row => [row.requiredScore, row.reason])).toEqual([[70, '请重新检查边界条件'], [50, '原说明']])
    expect(await prisma.assignmentEvent.count({ where: { type: 'assignment.correction_assigned' } })).toBe(1)
  })
  it('原请求重放在任务已完成后也不重新创建；换内容沿用旧键返回冲突', async () => {
    const body = correctionBody()
    const first = await post('/corrections/batch').send(body)
    expect(first.status).toBe(200)
    await prisma.assignmentCorrection.updateMany({ data: { status: 'CORRECTED' } })
    const replay = await post('/corrections/batch').send(body)
    expect(replay.status).toBe(200); expect(replay.body.data).toEqual(first.body.data)
    expect((await post('/corrections/batch').send({ ...body, reason: '另一个决定' })).status).toBe(409)
    expect(await prisma.assignmentCorrection.count()).toBe(2)
  })
  it('越界、移除、失效身份、错误题目和超出满分均整体拒绝，无部分写入', async () => {
    for (const changed of [{ recipientIds: [recipientIds[0], recipientIds[1] + 999999] }, { assignmentProblemId: problemId + 999999 }, { requiredScore: 81 }, { expectedRevision: 1 }]) {
      const response = await post('/corrections/batch').send({ ...correctionBody(), ...changed })
      expect(response.status).toBe(changed.expectedRevision ? 409 : 422)
      expect(await prisma.assignmentCorrection.count()).toBe(0)
    }
    await prisma.assignmentRecipient.update({ where: { id: recipientIds[1] }, data: { status: 'REMOVED' } })
    expect((await post('/corrections/batch').send(correctionBody())).status).toBe(422)
    await prisma.assignmentRecipient.update({ where: { id: recipientIds[1] }, data: { status: 'ASSIGNED' } })
    await prisma.organizationMembership.update({ where: { id: students[1].organization!.membershipId }, data: { status: 'disabled' } })
    expect((await post('/corrections/batch').send(correctionBody())).status).toBe(422)
    expect(await prisma.assignmentCorrection.count()).toBe(0)
    expect(await prisma.assignmentEvent.count()).toBe(0)
  })
  it('原单人订正仍保留冲突语义，批量与单人共用相同写入规则', async () => {
    const body = correctionBody()
    const single = { ...body, recipientId: recipientIds[0] }
    expect((await post('/corrections').send(single)).status).toBe(201)
    expect((await post('/corrections').send(single)).status).toBe(409)
    expect((await post('/corrections/batch').send(body)).body.data.items[0].status).toBe('already_exists')
    expect(await prisma.assignmentCorrection.count()).toBe(2)
  })
  it('真实 PostgreSQL 并发相同请求最多写入一次；冲突后原键可安全重试', async () => {
    for (let round = 0; round < 3; round++) {
      await prisma.assignmentCorrection.updateMany({ data: { status: 'CORRECTED' } })
      const body = correctionBody()
      const responses = await Promise.all([post('/corrections/batch').send(body), post('/corrections/batch').send(body)])
      expect(responses.filter(row => row.status === 200).length).toBeGreaterThanOrEqual(1)
      expect(responses.every(row => [200, 409].includes(row.status))).toBe(true)
      expect((await post('/corrections/batch').send(body)).status).toBe(200)
      expect(await prisma.assignmentCorrection.count()).toBe((round + 1) * 2)
      expect(await prisma.assignmentEvent.count({ where: { type: 'assignment.remediation_created' } })).toBe(round + 1)
    }
  })
  it('巩固只创建已选名单的快照草稿，不复制旧题、进度、成绩和提交；同键重试同一草稿', async () => {
    const before = await prisma.assignment.findUniqueOrThrow({ where: { id: assignmentId } })
    const body = draftBody()
    const response = await post('/consolidation-draft').send(body)
    expect(response.status).toBe(200)
    const draft = await prisma.assignment.findUniqueOrThrow({ where: { id: response.body.data.assignmentId }, include: { Problems: true, Recipients: true, Progress: true, Submissions: true } })
    expect(draft.status).toBe('DRAFT'); expect(draft.rosterMode).toBe('SNAPSHOT')
    expect(draft.Recipients.map(row => row.userId)).toEqual([students[0].user.id])
    expect([draft.Problems.length, draft.Progress.length, draft.Submissions.length]).toEqual([0, 0, 0])
    expect((await post('/consolidation-draft').send(body)).body.data.assignmentId).toBe(draft.id)
    expect((await post('/consolidation-draft').send({ ...body, title: '不同内容' })).status).toBe(409)
    expect(await prisma.assignment.count()).toBe(2)
    const source = await prisma.assignment.findUniqueOrThrow({ where: { id: assignmentId } })
    expect([source.status, source.statusRevision, source.title]).toEqual([before.status, before.statusRevision, before.title])
    const validation = await request(app).post('/api/assignments/' + draft.id + '/validate').set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', String(school.school.id)).send({})
    expect(validation.body.data.valid).toBe(false)
    expect(validation.body.data.issues.some((item: { code: string }) => item.code === 'PROBLEMS_REQUIRED')).toBe(true)
  })
  it('失效组织名单和团队名单不能进入新草稿，不产生残留草稿', async () => {
    const team = await createTestTeam({ organizationId: school.school.id, ownerId: school.principal.userId })
    await prisma.assignment.update({ where: { id: assignmentId }, data: { teamId: team.id } })
    expect((await post('/consolidation-draft').send(draftBody())).status).toBe(422)
    expect(await prisma.assignment.count()).toBe(1)
    await prisma.assignment.update({ where: { id: assignmentId }, data: { teamId: null } })
    await prisma.organizationMembership.update({ where: { id: students[0].organization!.membershipId }, data: { status: 'disabled' } })
    expect((await post('/consolidation-draft').send(draftBody())).status).toBe(422)
    expect(await prisma.assignment.count()).toBe(1)
  })
  it('学生、非管理教师、跨组织上下文不能读取回执或绕过管理权限', async () => {
    for (const actor of [students[0], await createTestUser({ organization: { role: 'teacher', organizationId: school.school.id } })]) {
      const auth = generateTestToken({ userId: actor.user.id, username: actor.user.username, accountRole: 'user', workspaceMode: 'work' })
      expect((await post('/corrections/batch', auth).send(correctionBody())).status).toBe(403)
      expect((await post('/consolidation-draft', auth).send(draftBody())).status).toBe(403)
    }
    const other = await createTestSchoolWithPrincipal()
    const auth = generateTestToken({ userId: other.principal.userId, username: other.principal.username, accountRole: 'user', workspaceMode: 'work' })
    expect((await post('/consolidation-draft', auth, other.school.id).send(draftBody())).status).toBe(404)
    expect(await prisma.assignment.count()).toBe(1)
  })
})
