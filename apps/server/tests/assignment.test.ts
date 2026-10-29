import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JUDGE_CAPABILITIES } from '@carits/oi-manager-judge-protocol'
import { registerReplicaNode, disconnectReplicaNode } from '../src/modules/judge/application/judge-data-replica.service'
import { prisma } from '../src/prisma'
import { ensureInitialTestSetSlots } from '../src/modules/problem/problem.testset-slot.service'
import { processDueAssignments, syncAssignmentSubmission } from '../src/modules/assignment/assignment.service'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestUser } from './helpers/testUser'
import { generateTokenFromUser } from './helpers/testToken'
import { isolatedTestTarget } from './helpers/test-database-safety'

const app = createTestApp()
const directories: string[] = []
const judgeConnections: Array<{ judgeId: string; connectionId: string }> = []
const testdataRoot = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR

async function configuredProblem(ownerId: number) {
  const judgeConfig = 'mode: acm\ncases:\n  - input: 1.in\n    output: 1.out\n'
  const problem = await prisma.problem.create({ data: {
    platform: 'carits', problemId: `AS-${crypto.randomUUID().slice(0, 8)}`, title: '独立作业题目', ownerId,
    visibility: 'public', libraryScope: 'platform', libraryKey: 'platform', status: 'published', judgeConfig,
  } })
  const id = problem.id
  const root = path.join(testdataRoot, String(id))
  directories.push(root)
  await fs.promises.mkdir(root, { recursive: true })
  await fs.promises.writeFile(path.join(root, '1.in'), '1 2\n')
  await fs.promises.writeFile(path.join(root, '1.out'), '3\n')
  await prisma.problemStatement.create({ data: {
    id: crypto.randomUUID(), problemId: id, type: 'statement', format: 'markdown', language: 'zh-CN',
    content: '# 题面版本一\n\n计算两个整数的和。', isVisible: true,
  } })
  for (const [filename, content] of [['1.in', '1 2\n'], ['1.out', '3\n']]) {
    await prisma.testdataFile.create({ data: { problemId: id, filename, size: Buffer.byteLength(content), md5: crypto.createHash('md5').update(content).digest('hex'), sha256: crypto.createHash('sha256').update(content).digest('hex') } })
  }
  await ensureInitialTestSetSlots(id, String(ownerId))
  return problem
}

afterEach(async () => {
  for (const node of judgeConnections.splice(0)) await disconnectReplicaNode(node.judgeId, node.connectionId)
  for (const directory of directories.splice(0)) {
    // 只能清理本测试创建的数字题目子目录，不能删除根目录或沿符号链接越界。
    if (path.dirname(directory) !== testdataRoot || !/^[1-9]\d*$/.test(path.basename(directory))) throw new Error('作业夹具清理路径越界')
    const [realRoot, realDirectory] = await Promise.all([fs.promises.realpath(testdataRoot), fs.promises.realpath(directory)])
    if (realDirectory !== directory || !realDirectory.startsWith(realRoot + path.sep)) throw new Error('作业夹具存在符号链接或越界引用')
    await fs.promises.rm(directory, { recursive: true, force: true })
  }
})

describe('independent assignment domain', () => {
  let teacher: Awaited<ReturnType<typeof createTestUser>>
  let student: Awaited<ReturnType<typeof createTestUser>>
  let outsider: Awaited<ReturnType<typeof createTestUser>>
  let problem: Awaited<ReturnType<typeof configuredProblem>>
  let organizationId: number

  beforeEach(async () => {
    teacher = await createTestUser({ organization: { role: 'teacher' } })
    student = await createTestUser({ organization: { role: 'student', organizationId: teacher.organization!.organizationId } })
    outsider = await createTestUser({ organization: { role: 'student' } })
    organizationId = teacher.organization!.organizationId
    problem = await configuredProblem(teacher.user.id)
    const judgeId = 'assignment-test-' + crypto.randomUUID()
    const connectionId = await registerReplicaNode({ judgeId, judgeVersion: '3.0.6', protocolVersion: 3,
      processBootId: crypto.randomUUID(), capabilities: [...JUDGE_CAPABILITIES], languages: ['cpp17', 'cpp20', 'c11', 'python3'] }, () => {})
    judgeConnections.push({ judgeId, connectionId })
  })

  it('按真实提交筛选并在分页前统计，排队和评测中不误判为未提交', async () => {
    const peer = await createTestUser({ organization: { role: 'student', organizationId } })
    const idle = await createTestUser({ organization: { role: 'student', organizationId } })
    const otherProblem = await configuredProblem(teacher.user.id)
    const request = createAuthenticatedRequest(app, generateTokenFromUser(teacher.user))
    const now = Date.now()
    const created = await request.post('/api/assignments').send({ organizationId: String(organizationId), title: '提交范围验收',
      openAt: new Date(now - 60_000), dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000) })
    expect(created.status).toBe(201)
    const id = created.body.data.id as number
    const added = await request.put(`/api/assignments/${id}/problems`).send({ expectedRevision: 0,
      problems: [problem, otherProblem].map(item => ({ problemId: item.id, maxScore: 100, targetScore: 100 })) })
    expect(added.status).toBe(200)
    const [first, second] = added.body.data.Problems as Array<{ id: number }>
    expect((await request.put(`/api/assignments/${id}/roster`).send({ expectedRevision: 1, userIds: [student.user.id, peer.user.id, idle.user.id] })).status).toBe(200)
    expect((await request.post(`/api/assignments/${id}/publish`).send({ expectedRevision: 2 })).status).toBe(200)
    const empty = await request.get(`/api/assignments/${id}/progress?participation=submitted`)
    expect(empty.body.data.recipients).toEqual([])
    expect(empty.body.data.participationCounts).toEqual({ total: 3, submitted: 0, unsubmitted: 3 })
    const submit = (account: typeof student, assignmentProblemId: number) => createAuthenticatedRequest(app, generateTokenFromUser(account.user))
      .post(`/api/assignments/${id}/submit`).send({ assignmentProblemId, language: 'cpp17', code: 'int main(){return 0;}' })
    const queued = await submit(student, first.id)
    const running = await submit(peer, second.id)
    expect(queued.status).toBe(201); expect(running.status).toBe(201)
    const run = await prisma.submission.findUniqueOrThrow({ where: { id: running.body.data.id } })
    await prisma.judgeRun.update({ where: { id: run.currentJudgeRunId! }, data: { status: 'RUNNING' } })
    const pageOne = await request.get(`/api/assignments/${id}/progress?participation=submitted&pageSize=1`)
    expect(pageOne.status).toBe(200)
    expect(pageOne.body.data.participationCounts).toEqual({ total: 3, submitted: 2, unsubmitted: 1 })
    expect(pageOne.body.data.pagination).toMatchObject({ total: 2, totalPages: 2 })
    const all = await request.get(`/api/assignments/${id}/progress?participation=submitted`)
    const rows = all.body.data.recipients as Array<{ user: { id: number }; cells: Array<{ assignmentProblemId: number; hasSubmitted: boolean; submissionStatus: string | null; finalScore: number | null; latestSubmissionId: number | null }> }>
    expect(rows.find(row => row.user.id === student.user.id)?.cells.find(cell => cell.assignmentProblemId === first.id)).toMatchObject({ hasSubmitted: true, submissionStatus: 'submitted', finalScore: null, latestSubmissionId: queued.body.data.id })
    expect(rows.find(row => row.user.id === peer.user.id)?.cells.find(cell => cell.assignmentProblemId === second.id)).toMatchObject({ hasSubmitted: true, submissionStatus: 'judging', finalScore: null })
    const unsubmitted = await request.get(`/api/assignments/${id}/progress?participation=unsubmitted`)
    expect(unsubmitted.body.data.recipients.map((row: { user: { id: number } }) => row.user.id)).toEqual([idle.user.id])
    const scoped = await request.get(`/api/assignments/${id}/progress?participation=unsubmitted&problemId=${first.id}`)
    expect(scoped.body.data.pagination.total).toBe(2)
    expect(scoped.body.data.participationCounts).toEqual({ total: 3, submitted: 1, unsubmitted: 2 })
    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: queued.body.data.id } })
    await prisma.judgeRun.update({ where: { id: stored.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'wrong_answer', score: 0, finalizedAt: new Date() } })
    await syncAssignmentSubmission(stored)
    const finished = await request.get(`/api/assignments/${id}/progress?participation=submitted&q=${encodeURIComponent(student.user.username)}`)
    expect(finished.body.data.recipients[0].cells.find((cell: { assignmentProblemId: number }) => cell.assignmentProblemId === first.id)).toMatchObject({ finalScore: 0, submissionStatus: null })
    expect((await request.get(`/api/assignments/${id}/progress?participation=invalid`)).status).toBe(422)
    expect((await createAuthenticatedRequest(app, generateTokenFromUser(student.user)).get(`/api/assignments/${id}/progress?participation=submitted`)).status).toBe(403)
    expect((await createAuthenticatedRequest(app, generateTokenFromUser(outsider.user)).get(`/api/assignments/${id}/progress?participation=all`)).status).toBe(403)
  })

  it('creates a draft and publishes a recipient snapshot without pinning test data', async () => {
    const token = generateTokenFromUser(teacher.user)
    const now = Date.now()
    const created = await createAuthenticatedRequest(app, token).post('/api/assignments').send({
      organizationId: String(organizationId), title: '版本固定作业', rosterMode: 'SNAPSHOT',
      openAt: new Date(now + 60_000), dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000),
    })
    expect(created.status).toBe(201)
    expect(created.body.data.creator).toMatchObject({ displayName: 'Test teacher', username: teacher.user.username })
    const assignmentId = created.body.data.id
    const withProblems = await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/problems`).send({
      expectedRevision: 0,
      problems: [{ problemId: problem.id, maxScore: 100, targetScore: 100 }],
    })
    expect(withProblems.status).toBe(200)
    const roster = await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/roster`).send({ expectedRevision: 1, userIds: [student.user.id] })
    expect(roster.status).toBe(200)
    const published = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/publish`).send({ expectedRevision: 2 })
    expect(published.status).toBe(200)
    expect(published.body.data.status).toBe('SCHEDULED')
    expect(published.body.data.Problems[0].titleSnapshot).toBe('独立作业题目')
    expect(published.body.data.Problems[0].statementsSnapshot[0].content).toContain('题面版本一')
    await prisma.problemStatement.updateMany({ where: { problemId: problem.id }, data: { content: '# 题面版本二' } })
    const studentDetail = await createAuthenticatedRequest(app, generateTokenFromUser(student.user)).get(`/api/assignments/${assignmentId}`)
    expect(studentDetail.status).toBe(200)
    expect(studentDetail.body.data.Problems[0].statementsSnapshot[0].content).toContain('题面版本一')
    expect(studentDetail.body.data.Problems[0].statementsSnapshot[0].content).not.toContain('题面版本二')
    const dashboardList = await createAuthenticatedRequest(app, token).get(`/api/assignments?organizationId=${organizationId}&pageSize=1`)
    expect(dashboardList.status).toBe(200)
    expect(dashboardList.body.data.statusCounts.SCHEDULED).toBeGreaterThanOrEqual(1)
    expect(dashboardList.body.data.pagination.total).toBeGreaterThanOrEqual(1)
    expect(dashboardList.body.data.items.find((item: any) => item.id === assignmentId).creator).toMatchObject({ displayName: 'Test teacher', username: teacher.user.username })
    const activeList = await createAuthenticatedRequest(app, token).get(`/api/assignments?organizationId=${organizationId}&statusGroup=active&pageSize=20`)
    expect(activeList.status).toBe(200)
    expect(activeList.body.data.items.some((item: any) => item.id === assignmentId)).toBe(false)
    const upcomingList = await createAuthenticatedRequest(app, token).get(`/api/assignments?organizationId=${organizationId}&statusGroup=upcoming&pageSize=20`)
    expect(upcomingList.status).toBe(200)
    expect(upcomingList.body.data.items.some((item: any) => item.id === assignmentId)).toBe(true)
    const draftList = await createAuthenticatedRequest(app, token).get(`/api/assignments?organizationId=${organizationId}&statusGroup=draft&pageSize=20`)
    expect(draftList.status).toBe(200)
    expect(draftList.body.data.items.some((item: any) => item.id === assignmentId)).toBe(false)
    expect(await prisma.assignmentProblemProgress.count({ where: { assignmentId } })).toBe(1)
    const secondProblem = await configuredProblem(teacher.user.id)
    const addedAfterPublish = await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/problems`).send({ expectedRevision: 3, problems: [problem, secondProblem].map(item => ({ problemId: item.id, maxScore: 100, targetScore: 100 })) })
    expect(addedAfterPublish.status).toBe(200)
    expect(addedAfterPublish.body.data.Problems).toHaveLength(2)
    expect(await prisma.assignmentProblemProgress.count({ where: { assignmentId } })).toBe(2)
    const removedAfterPublish = await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/problems`).send({ expectedRevision: 4, problems: [{ problemId: secondProblem.id, maxScore: 100, targetScore: 100 }] })
    expect(removedAfterPublish.status).toBe(200)
    expect(removedAfterPublish.body.data.Problems).toHaveLength(1)
    const removedProblem = await prisma.assignmentProblem.findFirstOrThrow({ where: { assignmentId, problemId: problem.id } })
    expect(removedProblem.removedAt).not.toBeNull()
    expect(await prisma.assignmentProblemProgress.count({ where: { assignmentProblemId: removedProblem.id } })).toBe(1)
    expect((await createAuthenticatedRequest(app, generateTokenFromUser(student.user)).get(`/api/assignments/${assignmentId}`)).status).toBe(200)
    expect((await createAuthenticatedRequest(app, generateTokenFromUser(outsider.user)).get(`/api/assignments/${assignmentId}`)).status).toBe(404)
    const peerTeacher = await createTestUser({ organization: { role: 'teacher', organizationId: teacher.organization!.organizationId } })
    const peerList = await createAuthenticatedRequest(app, generateTokenFromUser(peerTeacher.user)).get(`/api/assignments?organizationId=${organizationId}`)
    expect(peerList.status).toBe(200)
    expect(peerList.body.data.items.some((item: any) => item.id === assignmentId)).toBe(false)
  })


  it('uses only the assignment organization name in review, search and CSV without changing the account', async () => {
    const membership = await prisma.organizationMembership.findUniqueOrThrow({
      where: { organizationId_userId: { organizationId, userId: student.user.id } },
    })
    await prisma.organizationStudentProfile.update({
      where: { membershipId: membership.id }, data: { name: '本组织学员', avatar: '/local-avatar.png' },
    })
    const otherMembership = await prisma.organizationMembership.create({ data: {
      organizationId: outsider.organization!.organizationId, userId: student.user.id,
      memberRole: 'student', relationType: 'student', status: 'active', joinedAt: new Date(),
    } })
    await prisma.organizationStudentProfile.create({ data: { membershipId: otherMembership.id, name: '另一组织姓名' } })
    const token = generateTokenFromUser(teacher.user)
    const request = createAuthenticatedRequest(app, token)
    const now = Date.now()
    const created = await request.post('/api/assignments').send({
      organizationId: String(organizationId), title: '组织姓名作业',
      openAt: new Date(now - 60_000), dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000),
    })
    expect(created.status).toBe(201)
    const id = created.body.data.id
    expect((await request.put(`/api/assignments/${id}/problems`).send({
      expectedRevision: 0, problems: [{ problemId: problem.id, maxScore: 100, targetScore: 100 }],
    })).status).toBe(200)
    expect((await request.put(`/api/assignments/${id}/roster`).send({
      expectedRevision: 1, userIds: [student.user.id],
    })).status).toBe(200)
    expect((await request.post(`/api/assignments/${id}/publish`).send({ expectedRevision: 2 })).status).toBe(200)
    const matrix = await request.get(`/api/assignments/${id}/progress?q=${encodeURIComponent('本组织学员')}&page=1&pageSize=1`)
    expect(matrix.status).toBe(200)
    expect(matrix.body.data.pagination.total).toBe(1)
    expect(matrix.body.data.recipients[0].user).toMatchObject({
      username: student.user.username, displayName: '本组织学员', avatar: '/local-avatar.png',
    })
    const wrongName = await request.get(`/api/assignments/${id}/progress?q=${encodeURIComponent('另一组织姓名')}&page=1`)
    expect(wrongName.status).toBe(200)
    expect(wrongName.body.data.pagination.total).toBe(0)
    const csv = await request.get(`/api/assignments/${id}/progress/export?format=csv`)
    expect(csv.status).toBe(200)
    expect(csv.text).toContain('本组织学员')
    expect(csv.text).toContain(student.user.username)
    expect(csv.text).not.toContain('另一组织姓名')
    const workspace = await request.get(`/api/assignments/${id}/workspace`)
    expect(workspace.status).toBe(200)
    expect(workspace.body.data.assignment.Recipients[0].User.displayName).toBe('本组织学员')
    expect(workspace.body.data.assignment.Recipients[0]).not.toHaveProperty('Membership')
    expect((await prisma.user.findUniqueOrThrow({ where: { id: student.user.id } })).username).toBe(student.user.username)
    expect((await createAuthenticatedRequest(app, generateTokenFromUser(outsider.user)).get(`/api/assignments/${id}/progress?page=1`)).status).toBe(403)
  })



  it('paginates a 122-person matrix in the database and batches automatic corrections without changing filters', async () => {
    const key = crypto.randomUUID().slice(0, 8)
    const hash = (await prisma.user.findUniqueOrThrow({ where: { id: student.user.id } })).passwordHash
    const names = Array.from({ length: 121 }, (_, index) => `matrix_${key}_${index}`)
    await prisma.user.createMany({ data: names.map(username => ({ username, passwordHash: hash, role: 'user', status: 'active' })) })
    const users = await prisma.user.findMany({ where: { username: { in: names } }, select: { id: true } })
    await prisma.organizationMembership.createMany({ data: users.map(user => ({ organizationId, userId: user.id, memberRole: 'student', relationType: 'student', status: 'active' })) })
    const memberships = await prisma.organizationMembership.findMany({ where: { organizationId, userId: { in: users.map(user => user.id) } }, select: { id: true } })
    await prisma.organizationStudentProfile.createMany({ data: memberships.map((membership, index) => ({ membershipId: membership.id, name: `矩阵学员${index}` })) })
    const secondProblem = await configuredProblem(teacher.user.id)
    const request = createAuthenticatedRequest(app, generateTokenFromUser(teacher.user))
    const now = Date.now()
    const created = await request.post('/api/assignments').send({
      organizationId: String(organizationId), title: '规模矩阵作业', correctionPolicy: 'NON_AC',
      openAt: new Date(now - 60_000), dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000),
    })
    expect(created.status).toBe(201)
    const id = created.body.data.id
    expect((await request.put(`/api/assignments/${id}/problems`).send({ expectedRevision: 0, problems: [
      { problemId: problem.id, maxScore: 100, targetScore: 100 },
      { problemId: secondProblem.id, maxScore: 100, targetScore: 100, completionPolicy: 'MANUAL' },
    ] })).status).toBe(200)
    expect((await request.put(`/api/assignments/${id}/roster`).send({ expectedRevision: 1, userIds: [student.user.id, ...users.map(user => user.id)] })).status).toBe(200)
    expect((await request.post(`/api/assignments/${id}/publish`).send({ expectedRevision: 2 })).status).toBe(200)
    const recipients = await prisma.assignmentRecipient.findMany({ where: { assignmentId: id }, orderBy: [{ assignedAt: 'asc' }, { id: 'asc' }] })
    const problems = await prisma.assignmentProblem.findMany({ where: { assignmentId: id }, orderBy: { orderIndex: 'asc' } })
    await prisma.assignmentProblemProgress.updateMany({ where: { assignmentId: id, assignmentProblemId: problems[0].id, recipientId: { in: recipients.slice(0, 2).map(row => row.id) } }, data: { attemptCount: 1, bestScore: 100, finalScore: 100, bestVerdict: 'accepted', learningStatus: 'COMPLETED' } })
    await prisma.assignmentProblemProgress.updateMany({ where: { assignmentId: id, assignmentProblemId: problems[0].id, recipientId: recipients[2].id }, data: { timelinessStatus: 'LATE' } })
    // 缺失进度单元格仍为未开始；不是只有显式写入的零次数记录才匹配。
    await prisma.assignmentProblemProgress.deleteMany({ where: { assignmentId: id, recipientId: recipients[3].id, assignmentProblemId: problems[0].id } })
    await prisma.assignmentCorrection.createMany({ data: [recipients[0], recipients[121]].map(row => ({
      assignmentId: id, recipientId: row.id, assignmentProblemId: problems[0].id, assignedBy: String(teacher.user.id),
    })) })
    const first = await request.get(`/api/assignments/${id}/progress?page=1&pageSize=40`)
    const second = await request.get(`/api/assignments/${id}/progress?page=2&pageSize=40`)
    const last = await request.get(`/api/assignments/${id}/progress?page=4&pageSize=40`)
    expect(first.status).toBe(200); expect(second.status).toBe(200); expect(last.status).toBe(200)
    expect(first.body.data.pagination).toMatchObject({ total: 122, totalPages: 4, pageSize: 40 })
    expect(first.body.data.recipients).toHaveLength(40)
    expect(last.body.data.recipients).toHaveLength(2)
    expect(new Set([...first.body.data.recipients, ...second.body.data.recipients].map(row => row.id)).size).toBe(80)
    const workspace = await request.get(`/api/assignments/${id}/workspace`)
    expect(workspace.status).toBe(200)
    expect(workspace.body.data.assignment.Recipients).toHaveLength(40)
    expect(workspace.body.data.assignment.recipientCount).toBe(122)
    expect(workspace.body.data.corrections.map((row: any) => row.recipientId)).toEqual([recipients[0].id])
    expect(first.body.data.statusCounts).toMatchObject({ NOT_STARTED: 122, COMPLETED: 2, LATE: 1 })
    const filtered = await request.get(`/api/assignments/${id}/progress?pageSize=100&problemId=${problems[0].id}&state=COMPLETED,LATE`)
    expect(filtered.status).toBe(200)
    expect(filtered.body.data.pagination.total).toBe(3)
    expect(filtered.body.data.statusCounts).toMatchObject({ NOT_STARTED: 120, COMPLETED: 2, LATE: 1 })
    expect((await request.get(`/api/assignments/${id}/progress?problemId=999999`)).status).toBe(422)
    const csv = await request.get(`/api/assignments/${id}/progress/export?format=csv`)
    expect(csv.status).toBe(200)
    expect(csv.text.trim().split('\r\n')).toHaveLength(123)
    await processDueAssignments(new Date(now + 3_600_001))
    expect(await prisma.assignmentCorrection.count({ where: { assignmentId: id, source: 'policy' } })).toBe(242)
    const total = await prisma.assignmentCorrection.count({ where: { assignmentId: id } })
    await processDueAssignments(new Date(now + 3_600_002))
    expect(await prisma.assignmentCorrection.count({ where: { assignmentId: id } })).toBe(total)
    expect(await prisma.assignmentProblemProgress.count({ where: { assignmentId: id, correctionStatus: 'NEEDS_CORRECTION' } })).toBe(242)
  })

  it('tracks delayed judge completion and projection with a private bounded aggregate', async () => {
    const second = await createTestUser({ organization: { role: 'student', organizationId } })
    const request = createAuthenticatedRequest(app, generateTokenFromUser(teacher.user))
    const learner = createAuthenticatedRequest(app, generateTokenFromUser(student.user))
    const otherLearner = createAuthenticatedRequest(app, generateTokenFromUser(second.user))
    const now = Date.now()
    const created = await request.post('/api/assignments').send({
      organizationId: String(organizationId), title: '延迟评测作业',
      openAt: new Date(now - 60_000), dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000),
    })
    expect(created.status).toBe(201)
    const id = created.body.data.id
    expect((await learner.get(`/api/assignments/${id}/submission-activity`)).status).toBe(404)
    const problems = await request.put(`/api/assignments/${id}/problems`).send({
      expectedRevision: 0, problems: [{ problemId: problem.id, maxScore: 100, targetScore: 100 }],
    })
    expect(problems.status).toBe(200)
    const assignmentProblemId = problems.body.data.Problems[0].id
    expect((await request.put(`/api/assignments/${id}/roster`).send({
      expectedRevision: 1, userIds: [student.user.id, second.user.id],
    })).status).toBe(200)
    expect((await request.post(`/api/assignments/${id}/publish`).send({ expectedRevision: 2 })).status).toBe(200)
    const submit = (actor: typeof learner) => actor.post(`/api/assignments/${id}/submit`).send({
      assignmentProblemId, language: 'cpp17', code: 'int main(){return 0;}',
    })
    const unavailable = await learner.post(`/api/assignments/${id}/submit`).send({ assignmentProblemId, language: 'rust', code: 'fn main(){}' })
    expect(unavailable.status).toBe(422)
    expect(unavailable.body.code).toBe('ASSIGNMENT_LANGUAGE_NOT_AVAILABLE')
    const first = await submit(learner)
    expect(first.status, first.body.message).toBe(201)
    expect((await submit(otherLearner)).status).toBe(201)
    const activity = () => learner.get(`/api/assignments/${id}/submission-activity`)
    const queued = await activity()
    expect(queued.status).toBe(200)
    expect(queued.headers['cache-control']).toBe('private, no-store')
    expect(queued.body.data).toMatchObject({ pending: 1, awaitingProjection: 0 })
    expect(JSON.stringify(queued.body.data)).not.toContain('int main')
    expect((await request.get(`/api/assignments/${id}/submission-activity`)).body.data.pending).toBe(2)
    const row = await prisma.submission.findUniqueOrThrow({ where: { id: first.body.data.id } })
    await prisma.judgeRun.update({ where: { id: row.currentJudgeRunId! },
      data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() } })
    const projecting = await activity()
    expect(projecting.status).toBe(200)
    expect(projecting.body.data).toMatchObject({ pending: 0, awaitingProjection: 1 })
    expect(projecting.body.data.version).not.toBe(queued.body.data.version)
    await syncAssignmentSubmission(row)
    const completed = await activity()
    expect(completed.status).toBe(200)
    expect(completed.body.data).toMatchObject({ pending: 0, awaitingProjection: 0 })
    const progressBefore = await prisma.assignmentProblemProgress.findFirstOrThrow({ where: { assignmentId: id, recipientId: row.assignmentRecipientId! } })
    await activity()
    const progressAfter = await prisma.assignmentProblemProgress.findUniqueOrThrow({ where: { id: progressBefore.id } })
    expect(progressAfter).toEqual(progressBefore)
    expect(progressAfter.attemptCount).toBe(1)
    // 同一提交重测时数量不变，仍应发现结果尚未重新投影。
    await new Promise(resolve => setTimeout(resolve, 5))
    await prisma.judgeRun.update({ where: { id: row.currentJudgeRunId! }, data: { result: 'wrong_answer', score: 0 } })
    expect((await activity()).body.data.awaitingProjection).toBe(1)
    await syncAssignmentSubmission(row)
    expect((await activity()).body.data.awaitingProjection).toBe(0)
    const denied = createAuthenticatedRequest(app, generateTokenFromUser(outsider.user))
    expect((await denied.get(`/api/assignments/${id}/submission-activity`)).status).toBe(404)
  })


  it('offers the current judge and problem language intersection and fails closed for stale capabilities', async () => {
    const request = createAuthenticatedRequest(app, generateTokenFromUser(teacher.user))
    const now = Date.now()
    const created = await request.post('/api/assignments').send({
      organizationId: String(organizationId), title: '语言交集作业',
      openAt: new Date(now - 60_000), dueAt: new Date(now + 3_600_000), closeAt: new Date(now + 7_200_000),
    })
    const id = created.body.data.id
    const problems = await request.put(`/api/assignments/${id}/problems`).send({
      expectedRevision: 0, problems: [{ problemId: problem.id, maxScore: 100, targetScore: 100 }],
    })
    expect(problems.status).toBe(200)
    const assignmentProblemId = problems.body.data.Problems[0].id
    const endpoint = `/api/assignments/${id}/problems/${assignmentProblemId}/languages`
    await prisma.problem.update({ where: { id: problem.id }, data: { allowedLanguages: JSON.stringify(['cpp20', 'rust']) } })
    const choices = await request.get(endpoint)
    expect(choices.status, choices.body.message).toBe(200)
    expect(choices.body.data).toEqual({ languages: ['cpp20'], defaultLanguage: 'cpp20', reason: null })
    expect((await createAuthenticatedRequest(app, generateTokenFromUser(student.user)).get(endpoint)).status).toBe(404)
    await prisma.problem.update({ where: { id: problem.id }, data: { allowedLanguages: '{broken' } })
    expect((await request.get(endpoint)).body.data).toEqual({ languages: [], defaultLanguage: null, reason: 'configuration_invalid' })
    await prisma.problem.update({ where: { id: problem.id }, data: { allowedLanguages: JSON.stringify(['rust']) } })
    expect((await request.get(endpoint)).body.data.reason).toBe('no_common_language')
    await prisma.problem.update({ where: { id: problem.id }, data: { allowedLanguages: null } })
    expect((await request.get(endpoint)).body.data.languages).toEqual(['c11', 'cpp17', 'cpp20', 'python3'])
    const node = judgeConnections[0]
    await prisma.judgeNode.update({ where: { judgeId: node.judgeId }, data: { connectionId: crypto.randomUUID() } })
    expect((await request.get(endpoint)).body.data).toEqual({ languages: [], defaultLanguage: null, reason: 'judge_unavailable' })
    await prisma.judgeNode.update({ where: { judgeId: node.judgeId }, data: { connectionId: node.connectionId, lastSeenAt: new Date(Date.now() - 61_000) } })
    expect((await request.get(endpoint)).body.data.reason).toBe('judge_unavailable')
  })

  it('supports personal assignments and creator access outside an organization context', async () => {
    const token = generateTokenFromUser(teacher.user)
    const personal = createAuthenticatedRequest(app, token)

    const list = await personal.get('/api/assignments')
    expect(list.status).toBe(200)
    expect(Array.isArray(list.body.data.items)).toBe(true)

    const create = await personal.post('/api/assignments').send({
      title: '不应在个人工作区创建',
      organizationId: String(organizationId),
      openAt: new Date(Date.now() + 60_000),
      dueAt: new Date(Date.now() + 120_000),
      closeAt: new Date(Date.now() + 180_000),
    })
    expect(create.status).toBe(201)

    const personalDirect = await personal.get(`/api/assignments/${create.body.data.id}`)
    expect(personalDirect.status).toBe(200)

    const orgRequest = createAuthenticatedRequest(app, token, { organizationId: String(organizationId) })
    const created = await orgRequest.post('/api/assignments').send({
      title: '组织作业',
      openAt: new Date(Date.now() + 60_000),
      dueAt: new Date(Date.now() + 120_000),
      closeAt: new Date(Date.now() + 180_000),
    })
    expect(created.status).toBe(201)

    const direct = await personal.get(`/api/assignments/${created.body.data.id}`)
    expect(direct.status).toBe(200)
  })

  it('binds assignment list, create and direct-id access to the active organization context', async () => {
    const token = generateTokenFromUser(teacher.user)
    const secondOrgOwner = await createTestUser({ organization: { role: 'teacher' } })
    const secondOrganizationId = secondOrgOwner.organization!.organizationId

    const membership = await prisma.organizationMembership.create({
      data: {
        organizationId: secondOrganizationId,
        userId: teacher.user.id,
        memberRole: 'teacher',
        relationType: 'employee',
        status: 'active',
        joinedAt: new Date(),
        RoleAssignments: { create: { roleKey: 'teacher', source: 'test_fixture' } },
      },
    })
    await prisma.organizationTeacherProfile.create({
      data: { id: crypto.randomUUID(), membershipId: membership.id, name: '跨校作业教师', status: 'active' },
    })

    const now = Date.now()
    const secondOrgRequest = createAuthenticatedRequest(app, token, { organizationId: String(secondOrganizationId) })
    const createdInSecondOrg = await secondOrgRequest.post('/api/assignments').send({
      organizationId: String(secondOrganizationId),
      title: '学校B作业',
      openAt: new Date(now + 60_000),
      dueAt: new Date(now + 120_000),
      closeAt: new Date(now + 180_000),
    })
    expect(createdInSecondOrg.status).toBe(201)
    const assignmentId = createdInSecondOrg.body.data.id as number

    const firstOrgRequest = createAuthenticatedRequest(app, token, { organizationId: String(organizationId) })
    const crossList = await firstOrgRequest.get(`/api/assignments?organizationId=${secondOrganizationId}`)
    expect(crossList.status).toBe(403)

    const crossCreate = await firstOrgRequest.post('/api/assignments').send({
      organizationId: String(secondOrganizationId),
      title: '不应创建到学校B',
      openAt: new Date(now + 60_000),
      dueAt: new Date(now + 120_000),
      closeAt: new Date(now + 180_000),
    })
    expect(crossCreate.status).toBe(403)

    const crossDirect = await firstOrgRequest.get(`/api/assignments/${assignmentId}`)
    expect(crossDirect.status).toBe(404)

    const correctContext = await secondOrgRequest.get(`/api/assignments/${assignmentId}`)
    expect(correctContext.status).toBe(200)
  })

  it('keeps scheduled assignments hidden from recipients until publishAt', async () => {
    const token = generateTokenFromUser(teacher.user)
    const studentToken = generateTokenFromUser(student.user)
    const now = Date.now()
    const created = await createAuthenticatedRequest(app, token).post('/api/assignments').send({
      organizationId: String(organizationId),
      title: '延迟发布作业',
      publishAt: new Date(now + 30_000),
      openAt: new Date(now + 60_000),
      dueAt: new Date(now + 120_000),
      closeAt: new Date(now + 180_000),
    })
    const assignmentId = created.body.data.id
    await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/problems`).send({
      expectedRevision: 0,
      problems: [{ problemId: problem.id }],
    })
    await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/roster`).send({ expectedRevision: 1, userIds: [student.user.id] })
    await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/publish`).send({ expectedRevision: 2 })

    expect((await createAuthenticatedRequest(app, token).get(`/api/assignments/${assignmentId}`)).status).toBe(200)
    expect((await createAuthenticatedRequest(app, studentToken).get(`/api/assignments/${assignmentId}`)).status).toBe(404)
    expect((await createAuthenticatedRequest(app, studentToken).get(`/api/assignments/${assignmentId}/workspace`)).status).toBe(404)
    const hiddenList = await createAuthenticatedRequest(app, studentToken).get('/api/assignments')
    expect(hiddenList.body.data.items.some((item: any) => item.id === assignmentId)).toBe(false)

    await prisma.assignment.update({ where: { id: assignmentId }, data: { publishAt: new Date(now - 1_000) } })
    expect((await createAuthenticatedRequest(app, studentToken).get(`/api/assignments/${assignmentId}`)).status).toBe(200)
  })

  it('rejects stale edits without accepting a client-side test data identity', async () => {
    const token = generateTokenFromUser(teacher.user)
    const now = Date.now()
    const created = await createAuthenticatedRequest(app, token).post('/api/assignments').send({ organizationId: String(organizationId), title: '并发作业', openAt: new Date(now + 60_000), dueAt: new Date(now + 120_000), closeAt: new Date(now + 180_000) })
    const assignmentId = created.body.data.id
    const updated = await createAuthenticatedRequest(app, token).patch(`/api/assignments/${assignmentId}`).send({ expectedRevision: 0, title: '第一次修改' })
    expect(updated.status).toBe(200)
    const stale = await createAuthenticatedRequest(app, token).patch(`/api/assignments/${assignmentId}`).send({ expectedRevision: 0, title: '覆盖修改' })
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe('ASSIGNMENT_STALE')
  })

  it('creates an immutable assignment submission and recomputes progress idempotently', async () => {
    const token = generateTokenFromUser(teacher.user)
    const now = Date.now()
    const created = await createAuthenticatedRequest(app, token).post('/api/assignments').send({ organizationId: String(organizationId), title: '提交闭环', openAt: new Date(now - 60_000), dueAt: new Date(now + 60_000), closeAt: new Date(now + 120_000) })
    const assignmentId = created.body.data.id
    const stable = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: problem.id, slot: 'STABLE' } } })
    const problems = await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/problems`).send({ expectedRevision: 0, problems: [{ problemId: problem.id }] })
    const assignmentProblemId = problems.body.data.Problems[0].id
    await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/roster`).send({ expectedRevision: 1, userIds: [student.user.id] })
    await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/publish`).send({ expectedRevision: 2 })
    const submitted = await createAuthenticatedRequest(app, generateTokenFromUser(student.user)).post(`/api/assignments/${assignmentId}/submit`).send({ assignmentProblemId, language: 'cpp17', code: 'int main(){}' })
    expect(submitted.status).toBe(201)
    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: submitted.body.data.id }, include: { CurrentJudgeRun: true } })
    expect(stored.submitScope).toBe('assignment')
    expect(stored.submissionPhase).toBe('ORIGINAL')
    expect(stored.testSetSlot).toBe('STABLE')
    expect(stored.testSetGraphHash).toBe(stable.graphHash)
    expect(stored.CurrentJudgeRun?.judgeConfigHash).toBe(stable.judgeConfigHash)
    await prisma.judgeRun.update({
      where: { id: stored.currentJudgeRunId! },
      data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() },
    })
    const payload = { id: stored.id, userId: student.user.id, assignmentId, assignmentProblemId, assignmentRecipientId: stored.assignmentRecipientId }
    await syncAssignmentSubmission(payload)
    await syncAssignmentSubmission(payload)
    const progress = await prisma.assignmentProblemProgress.findUniqueOrThrow({ where: { assignmentProblemId_recipientId: { assignmentProblemId, recipientId: stored.assignmentRecipientId! } } })
    expect(progress.attemptCount).toBe(1)
    expect(progress.finalScore).toBe(100)
    expect(progress.learningStatus).toBe('COMPLETED')
  })

  it('allows an effective correction after completion without reopening ordinary submissions', async () => {
    const teacherRequest = createAuthenticatedRequest(app, generateTokenFromUser(teacher.user))
    const studentRequest = createAuthenticatedRequest(app, generateTokenFromUser(student.user))
    const now = Date.now()
    const created = await teacherRequest.post('/api/assignments').send({ organizationId: String(organizationId), title: '完成后的原题订正', openAt: new Date(now - 60_000), dueAt: new Date(now + 60_000), closeAt: new Date(now + 120_000) })
    expect(created.status).toBe(201)
    const assignmentId = created.body.data.id
    const withProblem = await teacherRequest.put('/api/assignments/' + assignmentId + '/problems').send({ expectedRevision: 0, problems: [{ problemId: problem.id }] })
    expect(withProblem.status).toBe(200)
    const assignmentProblemId = withProblem.body.data.Problems[0].id
    const withRoster = await teacherRequest.put('/api/assignments/' + assignmentId + '/roster').send({ expectedRevision: 1, userIds: [student.user.id] })
    expect(withRoster.status).toBe(200)
    const recipientId = withRoster.body.data.Recipients[0].id
    expect((await teacherRequest.post('/api/assignments/' + assignmentId + '/publish').send({ expectedRevision: 2 })).status).toBe(200)
    const body = { assignmentProblemId, language: 'cpp17', code: 'int main(){}' }
    const original = await studentRequest.post('/api/assignments/' + assignmentId + '/submit').send(body)
    expect(original.status).toBe(201)
    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: original.body.data.id } })
    // 本测试注入终态通知，只验证业务归属和进度，不声称启动了真实 Judge。
    await prisma.judgeRun.update({ where: { id: stored.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() } })
    await syncAssignmentSubmission(stored)
    expect((await prisma.assignmentRecipient.findUniqueOrThrow({ where: { id: recipientId } })).status).toBe('COMPLETED')
    const before = await prisma.submission.count()
    expect((await studentRequest.post('/api/assignments/' + assignmentId + '/submit').send(body)).status).toBe(403)
    const assigned = await teacherRequest.post('/api/assignments/' + assignmentId + '/corrections').send({ assignmentProblemId, recipientId, requiredScore: 100, reason: '完成后复核边界条件', dueAt: new Date(now + 300_000).toISOString() })
    expect(assigned.status).toBe(201)
    const correctionId = assigned.body.data.id
    await prisma.assignmentCorrection.update({ where: { id: correctionId }, data: { dueAt: new Date(now - 1_000) } })
    expect((await studentRequest.post('/api/assignments/' + assignmentId + '/submit').send(body)).status).toBe(403)
    await prisma.assignmentCorrection.update({ where: { id: correctionId }, data: { dueAt: new Date(now + 300_000) } })
    await prisma.assignmentRecipient.update({ where: { id: recipientId }, data: { status: 'EXEMPT' } })
    expect((await studentRequest.post('/api/assignments/' + assignmentId + '/submit').send(body)).status).toBe(403)
    await prisma.assignmentRecipient.update({ where: { id: recipientId }, data: { status: 'REMOVED' } })
    expect((await studentRequest.post('/api/assignments/' + assignmentId + '/submit').send(body)).status).toBe(404)
    await prisma.assignmentRecipient.update({ where: { id: recipientId }, data: { status: 'COMPLETED' } })
    expect(await prisma.submission.count()).toBe(before)
    const corrected = await studentRequest.post('/api/assignments/' + assignmentId + '/submit').send(body)
    expect(corrected.status).toBe(201)
    const correctionSubmission = await prisma.submission.findUniqueOrThrow({ where: { id: corrected.body.data.id } })
    expect(correctionSubmission).toMatchObject({ submitScope: 'assignment', assignmentId, assignmentProblemId, assignmentRecipientId: recipientId, submissionPhase: 'CORRECTION' })
    await prisma.judgeRun.update({ where: { id: correctionSubmission.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() } })
    await syncAssignmentSubmission(correctionSubmission)
    await syncAssignmentSubmission(correctionSubmission)
    expect((await prisma.assignmentCorrection.findUniqueOrThrow({ where: { id: correctionId } })).status).toBe('CORRECTED')
    const workspace = await studentRequest.get('/api/assignments/' + assignmentId + '/workspace')
    expect(workspace.status).toBe(200)
    expect(workspace.body.data.progress[0]).toMatchObject({ attemptCount: 2, finalScore: 100, correctionStatus: 'CORRECTED' })
    expect((await studentRequest.post('/api/assignments/' + assignmentId + '/submit').send(body)).status).toBe(403)
  })

  it('keeps personal practice outside assignment progress and original task attribution', async () => {
    const teacherRequest = createAuthenticatedRequest(app, generateTokenFromUser(teacher.user))
    const studentRequest = createAuthenticatedRequest(app, generateTokenFromUser(student.user))
    const now = Date.now()
    const created = await teacherRequest.post('/api/assignments').send({ organizationId: String(organizationId), title: '个人练习隔离', openAt: new Date(now - 60_000), dueAt: new Date(now + 60_000), closeAt: new Date(now + 120_000) })
    expect(created.status).toBe(201)
    const assignmentId = created.body.data.id
    expect((await teacherRequest.put('/api/assignments/' + assignmentId + '/problems').send({ expectedRevision: 0, problems: [{ problemId: problem.id }] })).status).toBe(200)
    expect((await teacherRequest.put('/api/assignments/' + assignmentId + '/roster').send({ expectedRevision: 1, userIds: [student.user.id] })).status).toBe(200)
    expect((await teacherRequest.post('/api/assignments/' + assignmentId + '/publish').send({ expectedRevision: 2 })).status).toBe(200)
    const before = await prisma.assignmentProblemProgress.findMany({ where: { assignmentId } })
    const practice = await studentRequest.post('/api/submit').send({ problemId: problem.problemId, oj: 'carits', language: 'cpp17', code: 'int main(){}', submitMethod: 'local' })
    expect(practice.status).toBe(200)
    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: practice.body.data.submissionId } })
    expect(stored).toMatchObject({ submitScope: 'problem', assignmentId: null, assignmentProblemId: null, assignmentRecipientId: null })
    await prisma.judgeRun.update({ where: { id: stored.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() } })
    await syncAssignmentSubmission(stored)
    expect(await prisma.assignmentProblemProgress.findMany({ where: { assignmentId } })).toEqual(before)
    const workspace = await studentRequest.get('/api/assignments/' + assignmentId + '/workspace')
    expect(workspace.status).toBe(200)
    expect(workspace.body.data.progress[0]).toMatchObject({ learningStatus: 'NOT_STARTED', attemptCount: 0 })
    expect(workspace.body.data.assignment.Recipients[0].status).toBe('ASSIGNED')
  })

  it('moves published assignments through scheduled, open, overdue and closed states', async () => {
    const membership = await prisma.organizationMembership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId, userId: teacher.user.id } } })
    const assignment = await prisma.assignment.create({ data: {
      organizationId, title: '定时状态', createdByMembershipId: membership.id, status: 'SCHEDULED',
      openAt: new Date(Date.now() - 30_000), dueAt: new Date(Date.now() + 30_000), closeAt: new Date(Date.now() + 60_000), publishedAt: new Date(),
    } })
    expect((await processDueAssignments()).opened).toBe(1)
    expect((await prisma.assignment.findUniqueOrThrow({ where: { id: assignment.id } })).status).toBe('OPEN')
    await prisma.assignment.update({ where: { id: assignment.id }, data: { dueAt: new Date(Date.now() - 10_000) } })
    expect((await processDueAssignments()).overdue).toBe(1)
    await prisma.assignment.update({ where: { id: assignment.id }, data: { closeAt: new Date(Date.now() - 1_000) } })
    expect((await processDueAssignments()).closed).toBe(1)
    expect((await prisma.assignment.findUniqueOrThrow({ where: { id: assignment.id } })).status).toBe('CLOSED')
  })

  it('keeps correction, feedback and score adjustments as auditable facts', async () => {
    const token = generateTokenFromUser(teacher.user)
    const now = Date.now()
    const created = await createAuthenticatedRequest(app, token).post('/api/assignments').send({ organizationId: String(organizationId), title: '批改闭环', openAt: new Date(now - 60_000), dueAt: new Date(now + 60_000), closeAt: new Date(now + 120_000) })
    const assignmentId = created.body.data.id
    const withProblem = await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/problems`).send({ expectedRevision: 0, problems: [{ problemId: problem.id }] })
    const assignmentProblemId = withProblem.body.data.Problems[0].id
    const withRoster = await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/roster`).send({ expectedRevision: 1, userIds: [student.user.id] })
    const recipientId = withRoster.body.data.Recipients[0].id
    const draftCorrection = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/corrections`).send({ assignmentProblemId, recipientId, reason: '草稿不能批改' })
    expect(draftCorrection.status).toBe(409)
    expect(draftCorrection.body.code).toBe('ASSIGNMENT_REVIEW_UNAVAILABLE')
    await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/publish`).send({ expectedRevision: 2 })
    const correction = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/corrections`).send({ assignmentProblemId, recipientId, reason: '请订正边界条件' })
    expect(correction.status).toBe(201)
    await prisma.assignment.update({ where: { id: assignmentId }, data: { status: 'CLOSED', openAt: new Date(now - 180_000), dueAt: new Date(now - 120_000), closeAt: new Date(now - 60_000), closedAt: new Date() } })
    await prisma.assignmentRecipient.update({ where: { id: recipientId }, data: { dueAtEffective: new Date(now - 120_000), closeAtEffective: new Date(now - 60_000) } })
    const correctionSubmission = await createAuthenticatedRequest(app, generateTokenFromUser(student.user)).post(`/api/assignments/${assignmentId}/submit`).send({ assignmentProblemId, language: 'cpp17', code: 'int main(){}' })
    expect(correctionSubmission.status).toBe(201)
    expect(correctionSubmission.body.data.submissionPhase).toBe('CORRECTION')
    const feedback = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/feedback`).send({ assignmentProblemId, recipientId, content: '注意整数范围' })
    expect(feedback.status).toBe(201)
    const adjustment = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/score-adjustments`).send({ recipientId, delta: 5, reason: '人工复核' })
    expect(adjustment.status).toBe(201)
    const reversal = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/score-adjustments/${adjustment.body.data.id}/reverse`).send({ reason: '录入错误' })
    expect(reversal.status).toBe(201)
    expect(reversal.body.data.delta).toBe(-5)
    const duplicate = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/score-adjustments/${adjustment.body.data.id}/reverse`).send({ reason: '重复冲正' })
    expect(duplicate.status).toBe(409)
    const workspace = await createAuthenticatedRequest(app, generateTokenFromUser(student.user)).get(`/api/assignments/${assignmentId}/workspace`)
    expect(workspace.status).toBe(200)
    expect(workspace.body.data.feedback).toHaveLength(1)
    expect(workspace.body.data.corrections).toHaveLength(1)
    expect(workspace.body.data.assignment.Recipients).toHaveLength(1)
    expect(workspace.body.data.canManage).toBe(false)
    const managerWorkspace = await createAuthenticatedRequest(app, token).get(`/api/assignments/${assignmentId}/workspace`)
    expect(managerWorkspace.status).toBe(200)
    expect(managerWorkspace.body.data.canManage).toBe(true)
    expect(managerWorkspace.body.data.managerProgress.recipients).toHaveLength(1)
    expect(managerWorkspace.body.data.managerProgress.recipients[0]).toMatchObject({ id: recipientId, score: 0, adjustment: 0 })
  })

  it('supports optimistic teacher completion for MANUAL problems', async () => {
    const token = generateTokenFromUser(teacher.user)
    const now = Date.now()
    const created = await createAuthenticatedRequest(app, token).post('/api/assignments').send({
      organizationId: String(organizationId), title: '人工完成作业', openAt: new Date(now - 60_000), dueAt: new Date(now + 60_000), closeAt: new Date(now + 120_000),
    })
    const assignmentId = created.body.data.id
    await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/problems`).send({
      expectedRevision: 0,
      problems: [{ problemId: problem.id, completionPolicy: 'MANUAL' }],
    })
    await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/roster`).send({ expectedRevision: 1, userIds: [student.user.id] })
    await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/publish`).send({ expectedRevision: 2 })
    const progress = await prisma.assignmentProblemProgress.findFirstOrThrow({ where: { assignmentId } })
    const beforeSubmission = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/progress/${progress.id}/manual-completion`).send({ completed: true, reason: '不应跳过首次提交', expectedVersion: 0 })
    expect(beforeSubmission.status).toBe(409)
    expect(beforeSubmission.body.code).toBe('MANUAL_COMPLETION_REQUIRES_SUBMISSION')
    const initialMatrix = await createAuthenticatedRequest(app, token).get(`/api/assignments/${assignmentId}/progress?page=1&pageSize=40&state=NOT_STARTED`)
    expect(initialMatrix.status).toBe(200)
    expect(initialMatrix.body.data.recipients[0].cells[0]).toMatchObject({ learningStatus: 'NOT_STARTED', attemptCount: 0, manualCompletionVersion: 0 })
    await prisma.assignmentProblemProgress.update({ where: { id: progress.id }, data: { attemptCount: 1, learningStatus: 'SUBMITTED', firstSubmittedAt: new Date(), lastSubmittedAt: new Date() } })
    const pendingMatrix = await createAuthenticatedRequest(app, token).get(`/api/assignments/${assignmentId}/progress?page=1&pageSize=40&state=MANUAL_PENDING`)
    expect(pendingMatrix.status).toBe(200)
    expect(pendingMatrix.body.data.statusCounts.MANUAL_PENDING).toBe(1)
    expect(pendingMatrix.body.data.recipients).toHaveLength(1)
    const completed = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/progress/${progress.id}/manual-completion`).send({ completed: true, reason: '课堂任务已现场验收', expectedVersion: 0 })
    expect(completed.status).toBe(200)
    expect(completed.body.data).toMatchObject({ learningStatus: 'COMPLETED', manualCompletionVersion: 1 })
    expect((await prisma.assignmentRecipient.findFirstOrThrow({ where: { assignmentId } })).status).toBe('COMPLETED')
    const stale = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/progress/${progress.id}/manual-completion`).send({ completed: false, reason: '旧页面撤回', expectedVersion: 0 })
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe('ASSIGNMENT_PROGRESS_STALE')
    const revoked = await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/progress/${progress.id}/manual-completion`).send({ completed: false, reason: '复核后需要继续完成', expectedVersion: 1 })
    expect(revoked.status).toBe(200)
    expect(revoked.body.data.learningStatus).toBe('SUBMITTED')
    expect((await prisma.assignmentRecipient.findFirstOrThrow({ where: { assignmentId } })).status).toBe('ACTIVE')
  })

  it('evaluates automatic correction policies once when the due time is reached', async () => {
    const token = generateTokenFromUser(teacher.user)
    const now = Date.now()
    const created = await createAuthenticatedRequest(app, token).post('/api/assignments').send({
      organizationId: String(organizationId), title: '自动订正作业', correctionPolicy: 'BELOW_TARGET',
      openAt: new Date(now - 60_000), dueAt: new Date(now + 60_000), closeAt: new Date(now + 120_000),
    })
    const assignmentId = created.body.data.id
    await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/problems`).send({ expectedRevision: 0, problems: [{ problemId: problem.id, targetScore: 80 }] })
    await createAuthenticatedRequest(app, token).put(`/api/assignments/${assignmentId}/roster`).send({ expectedRevision: 1, userIds: [student.user.id] })
    await createAuthenticatedRequest(app, token).post(`/api/assignments/${assignmentId}/publish`).send({ expectedRevision: 2 })
    await prisma.assignment.update({ where: { id: assignmentId }, data: { dueAt: new Date(now - 1_000) } })

    expect((await processDueAssignments()).overdue).toBeGreaterThanOrEqual(1)
    const corrections = await prisma.assignmentCorrection.findMany({ where: { assignmentId } })
    expect(corrections).toHaveLength(1)
    expect(corrections[0]).toMatchObject({ source: 'policy', policyCode: 'BELOW_TARGET', assignedBy: 'system', status: 'NEEDS_CORRECTION' })
    await processDueAssignments()
    expect(await prisma.assignmentCorrection.count({ where: { assignmentId } })).toBe(1)
  })

  it('allows question-list maintenance after an assignment is archived', async () => {
    const token = generateTokenFromUser(teacher.user)
    const now = Date.now()
    const created = await createAuthenticatedRequest(app, token).post('/api/assignments').send({
      organizationId: String(organizationId), title: '归档后修订题目', openAt: new Date(now - 60_000), dueAt: new Date(now + 60_000), closeAt: new Date(now + 120_000),
    })
    const assignmentId = created.body.data.id
    const first = await createAuthenticatedRequest(app, token).put('/api/assignments/' + assignmentId + '/problems').send({ expectedRevision: 0, problems: [{ problemId: problem.id }] })
    expect(first.status).toBe(200)
    await createAuthenticatedRequest(app, token).put('/api/assignments/' + assignmentId + '/roster').send({ expectedRevision: 1, userIds: [student.user.id] })
    await createAuthenticatedRequest(app, token).post('/api/assignments/' + assignmentId + '/publish').send({ expectedRevision: 2 })
    await prisma.assignment.update({ where: { id: assignmentId }, data: { status: 'ARCHIVED', archivedAt: new Date() } })
    const secondProblem = await configuredProblem(teacher.user.id)
    const edited = await createAuthenticatedRequest(app, token).put('/api/assignments/' + assignmentId + '/problems').send({
      expectedRevision: 3,
      problems: [{ problemId: secondProblem.id }],
    })
    expect(edited.status).toBe(200)
    expect(edited.body.data.problemsEditable).toBe(true)
    expect(edited.body.data.Problems.map((row: { problemId: number }) => row.problemId)).toEqual([secondProblem.id])
  })

})
