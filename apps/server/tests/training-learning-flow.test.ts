import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { ensureInitialTestSetSlots } from '../src/modules/problem/problem.testset-slot.service'
import { syncTrainingEngineSubmission } from '../src/modules/training-engine/training-engine.service'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { generateTestToken, generateTokenFromUser } from './helpers/testToken'
import { isolatedTestTarget } from './helpers/test-database-safety'

const app = createTestApp()
const directories: string[] = []
const testdataRoot = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR
async function configuredProblem(ownerId: number, title: string) {
  const problem = await prisma.problem.create({ data: { ownerId, title, platform: 'carits', problemId: `TL-${crypto.randomUUID().slice(0, 8)}`,
    visibility: 'public', libraryScope: 'platform', libraryKey: 'platform', status: 'published',
    judgeConfig: 'mode: acm\ncases:\n  - input: 1.in\n    output: 1.out\n' } })
  const directory = path.join(testdataRoot, String(problem.id))
  directories.push(directory)
  await fs.promises.mkdir(directory, { recursive: true })
  for (const [filename, content] of [['1.in', '1 2\n'], ['1.out', '3\n']]) {
    await fs.promises.writeFile(path.join(directory, filename), content)
    await prisma.testdataFile.create({ data: { problemId: problem.id, filename, size: Buffer.byteLength(content),
      md5: crypto.createHash('md5').update(content).digest('hex'), sha256: crypto.createHash('sha256').update(content).digest('hex') } })
  }
  await prisma.problemStatement.create({ data: { id: crypto.randomUUID(), problemId: problem.id, type: 'statement', format: 'markdown', language: 'zh-CN', content: `# ${title}\n计算两个整数的和。`, isVisible: true } })
  await ensureInitialTestSetSlots(problem.id, String(ownerId))
  return problem
}
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    // 只清理已确认隔离根目录下、本测试创建的数字题目目录。
    if (path.dirname(directory) !== testdataRoot || !/^[1-9]\d*$/.test(path.basename(directory))) throw new Error('训练夹具清理路径越界')
    const [realRoot, realDirectory] = await Promise.all([fs.promises.realpath(testdataRoot), fs.promises.realpath(directory)])
    if (realDirectory !== directory || !realDirectory.startsWith(realRoot + path.sep)) throw new Error('训练夹具存在符号链接或越界引用')
    await fs.promises.rm(directory, { recursive: true, force: true })
  }
})
let school: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
let student: Awaited<ReturnType<typeof createTestUser>>
let peer: Awaited<ReturnType<typeof createTestUser>>
let outsider: Awaited<ReturnType<typeof createTestUser>>
let problem: Awaited<ReturnType<typeof configuredProblem>>
let otherProblem: Awaited<ReturnType<typeof configuredProblem>>
let sessionId: string
let stageId: string
let groupId: string
let sessionProblemId: string
let otherGroupId: string
let otherSessionProblemId: string
const studentRequest = () => createAuthenticatedRequest(app, generateTokenFromUser(student.user))
const teacherRequest = () => createAuthenticatedRequest(app, generateTestToken({ userId: school.principal.userId, username: school.principal.username, accountRole: 'user', workspaceMode: 'work' }), { organizationId: String(school.school.id) })
const submit = (id = sessionProblemId) => studentRequest().post(`/api/training-sessions/${sessionId}/submit`).send({ sessionProblemId: id, language: 'cpp17', code: 'int main(){}' })
const group = (name: string, userId: number, problemId: number, requestedAction = 'DIRECT') => ({ name, format: 'ACM', members: [{ userId: String(userId), requestedAction }], problems: [{ problemId: String(problemId), alias: '求和热身' }] })
async function workspace() {
  const response = await studentRequest().get(`/api/training-sessions/${sessionId}`)
  expect(response.status).toBe(200)
  return response.body.data
}
async function command(type: string, payload = {}) {
  const current = await prisma.trainingSession.findUniqueOrThrow({ where: { id: Number(sessionId) } })
  const response = await teacherRequest().post(`/api/training-sessions/${sessionId}/stages/${stageId}/commands`).send({ type, expectedRevision: current.statusRevision, payload })
  expect(response.status, response.body.message).toBe(200)
  return response.body.data
}
beforeEach(async () => {
  school = await createTestSchoolWithPrincipal()
  student = await createTestUser({ organization: { role: 'student', organizationId: school.school.id } })
  peer = await createTestUser({ organization: { role: 'student', organizationId: school.school.id } })
  outsider = await createTestUser({ organization: { role: 'student', organizationId: school.school.id } })
  problem = await configuredProblem(school.principal.userId, '本人训练题')
  otherProblem = await configuredProblem(school.principal.userId, '其他组训练题')
  const created = await teacherRequest().post('/api/training-sessions').send({ title: '学习任务归属训练', organizationId: String(school.school.id),
    stage: { name: '第一阶段', durationSeconds: 3600, groups: [group('本人组', student.user.id, problem.id), group('其他组', peer.user.id, otherProblem.id)] },
    startImmediately: true, idempotencyKey: crypto.randomUUID() })
  expect(created.status, created.body.message).toBe(201)
  sessionId = created.body.data.id
  stageId = created.body.data.currentRoundId
  const stage = created.body.data.currentRound
  groupId = stage.Groups[0].id
  otherGroupId = stage.Groups[1].id
  sessionProblemId = stage.Assignments.find((item: any) => item.groupId === groupId).sessionProblemId
  otherSessionProblemId = stage.Assignments.find((item: any) => item.groupId === otherGroupId).sessionProblemId
})
describe('训练学习任务实际接口与归属', () => {
  it('三种训练赛制拒绝新文件 IO，旧草稿只恢复代码和语言', async () => {
    const url = `/api/training-sessions/${sessionId}`
    for (const format of ['OI', 'IOI', 'ACM'] as const) {
      await prisma.trainingSessionGroup.update({ where: { id: Number(groupId) }, data: { format } })
      const before = { submissions: await prisma.submission.count(), runs: await prisma.judgeRun.count() }
      for (const io of [{ inputFilename: 'sum.in' }, { outputFilename: 'sum.out' }]) {
        const rejected = await studentRequest().post(url + '/submit').send({ sessionProblemId, language: 'cpp17', code: 'int main(){}', ...io })
        expect(rejected.status, rejected.body.message).toBe(422)
        expect(rejected.body.code).toBe('SUBMISSION_IO_UNSUPPORTED')
      }
      expect(await prisma.submission.count()).toBe(before.submissions)
      expect(await prisma.judgeRun.count()).toBe(before.runs)
    }
    const old = await prisma.trainingSessionProblemDraft.create({ data: {
      sessionId: Number(sessionId), userId: String(student.user.id), sessionProblemId: Number(sessionProblemId),
      language: 'python3', code: 'print(3)', inputFilename: 'sum.in', outputFilename: 'sum.out',
    } })
    const read = await studentRequest().get(url + '/drafts/' + sessionProblemId)
    expect(read.status).toBe(200)
    expect(read.body.data).toMatchObject({ code: 'print(3)', language: 'python3', inputFilename: null, outputFilename: null })
    expect(await prisma.trainingSessionProblemDraft.findUnique({ where: { id: old.id } })).toEqual(old)
    const denied = await studentRequest().put(url + '/drafts/' + sessionProblemId).send({ code: 'new', language: 'python3', inputFilename: 'sum.in' })
    expect(denied.status).toBe(422)
    expect(await prisma.trainingSessionProblemDraft.findUnique({ where: { id: old.id } })).toEqual(old)
    const practice = await studentRequest().post('/api/submit').send({ problemInternalId: String(problem.id), language: 'cpp17', code: 'int main(){}', inputFilename: 'sum.in' })
    expect(practice.status, practice.body.message).toBe(422)
    expect(practice.body.code).toBe('SUBMISSION_IO_UNSUPPORTED')
    const standard = await submit()
    expect(standard.status, standard.body.message).toBe(201)
    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: standard.body.data.id }, include: { CurrentJudgeRun: true } })
    expect(stored).toMatchObject({ inputFilename: null, outputFilename: null, ioAdapterVersion: 1 })
    expect(stored.CurrentJudgeRun).toMatchObject({ inputFilename: null, outputFilename: null, ioAdapterVersion: 1 })
  })
  it('开课及暂停后拒绝修改赛制或省略组编号重建新赛制，其他设置仍可保存', async () => {
    const save = async (groups: any[]) => {
      const current = await prisma.trainingSession.findUniqueOrThrow({ where: { id: Number(sessionId) } })
      return teacherRequest().put(`/api/training-sessions/${sessionId}/stages/${stageId}`).send({
        expectedRevision: current.statusRevision, idempotencyKey: crypto.randomUUID(),
        stage: { name: '调整后的阶段', durationSeconds: 3600, groups },
      })
    }
    const groups = [
      { ...group('本人组', student.user.id, problem.id, 'EXISTING'), id: groupId },
      { ...group('其他组', peer.user.id, otherProblem.id, 'EXISTING'), id: otherGroupId },
    ]
    for (const lifecycle of ['RUNNING', 'PAUSED']) {
      if (lifecycle === 'PAUSED') await command('PAUSE')
      for (const changed of [
        [{ ...groups[0], format: 'OI' }, groups[1]],
        [{ ...groups[0], id: undefined, format: 'IOI' }, groups[1]],
        [...groups, { ...group('新组', outsider.user.id, problem.id), format: 'OI' }],
      ]) {
        const before = await prisma.trainingSession.findUniqueOrThrow({ where: { id: Number(sessionId) } })
        const response = await save(changed)
        expect(response.status, response.body.message).toBe(409)
        expect(response.body.code).toBe('TRAINING_STAGE_FORMAT_LOCKED')
        expect((await prisma.trainingSession.findUniqueOrThrow({ where: { id: Number(sessionId) } })).statusRevision).toBe(before.statusRevision)
        expect((await prisma.trainingSessionGroup.findMany({ where: { roundId: Number(stageId), status: 'active' } })).map(item => item.format)).toEqual(['ACM', 'ACM'])
      }
      const unchanged = await save(groups)
      expect(unchanged.status, unchanged.body.message).toBe(200)
    }
    const inherited = await save([...groups, group('沿用赛制新组', outsider.user.id, problem.id)])
    expect(inherited.status, inherited.body.message).toBe(200)
    await command('END')
    expect((await save([{ ...groups[0], format: 'OI' }, groups[1]])).status).toBe(409)
  })

  it('待开始阶段仍可修改赛制，不改变当前阶段赛制', async () => {
    const current = await prisma.trainingSession.findUniqueOrThrow({ where: { id: Number(sessionId) } })
    const created = await teacherRequest().post(`/api/training-sessions/${sessionId}/stages`).send({
      expectedRevision: current.statusRevision, idempotencyKey: crypto.randomUUID(),
      stage: { name: '可调整阶段', durationSeconds: 3600, groups: [{ name: '备课组', format: 'OI', members: [], problems: [] }] },
    })
    expect(created.status, created.body.message).toBe(201)
    const pending = created.body.data.session.Rounds.find((item: any) => item.name === '可调整阶段')
    const saved = await teacherRequest().put(`/api/training-sessions/${sessionId}/stages/${pending.id}`).send({
      expectedRevision: created.body.data.session.statusRevision, idempotencyKey: crypto.randomUUID(),
      stage: { name: '可调整阶段', durationSeconds: 3600, groups: [{ id: pending.Groups[0].id, name: '备课组', format: 'IOI', members: [], problems: [] }] },
    })
    expect(saved.status, saved.body.message).toBe(200)
    expect((await prisma.trainingSessionGroup.findUniqueOrThrow({ where: { id: Number(pending.Groups[0].id) } })).format).toBe('IOI')
    expect((await prisma.trainingSessionGroup.findUniqueOrThrow({ where: { id: Number(groupId) } })).format).toBe('ACM')
  })

  it('本人待办定位原阶段、分组及稳定题目，其他组和未启动阶段不泄露', async () => {
    const token = generateTokenFromUser({ ...student.user, workspaceMode: 'personal' })
    const feed = await createAuthenticatedRequest(app, token).get('/api/me/learning-tasks')
    expect(feed.status).toBe(200)
    expect(feed.body.data.items).toEqual([expect.objectContaining({ kind: 'training', resourceId: Number(sessionId), stageId: Number(stageId), groupId: Number(groupId), problemId: Number(sessionProblemId) })])
    const current = await workspace()
    expect(current.effectiveProblems.map((item: any) => item.id)).toEqual([sessionProblemId])
    expect(current.session.Rounds[0].Groups.map((item: any) => item.id)).toEqual([groupId])
    const content = await studentRequest().get(`/api/training-sessions/${sessionId}/problem-content`).query({ stageId, groupId, sessionProblemId })
    expect(content.status).toBe(200)
    expect(content.body.data.statements[0].content).toContain('本人训练题')
    expect((await studentRequest().get(`/api/training-sessions/${sessionId}/problem-content`).query({ stageId, groupId: otherGroupId, sessionProblemId: otherSessionProblemId })).status).toBe(404)
    expect((await createAuthenticatedRequest(app, generateTokenFromUser(outsider.user)).get(`/api/training-sessions/${sessionId}`)).status).toBe(404)
    const future = await teacherRequest().post(`/api/training-sessions/${sessionId}/stages`).send({ expectedRevision: current.session.statusRevision,
      stage: { name: '未启动保密阶段', durationSeconds: 3600, groups: [group('下一组', student.user.id, otherProblem.id, 'EXISTING')] }, idempotencyKey: crypto.randomUUID() })
    expect(future.status, future.body.message).toBe(201)
    expect(JSON.stringify(await workspace())).not.toContain('未启动保密阶段')
  })
  it('教师及学员训练读取只展示已确认的十五档难度，旧等级及证据不外泄', async () => {
    const states = [
      ...(['PENDING', 'SUGGESTED', 'REVIEW_REQUIRED'] as const).map(difficultyStatus => ({ difficulty: 'D7', difficultyStatus, expected: null })),
      ...Array.from({ length: 15 }, (_, level) => ({ difficulty: `D${level}`, difficultyStatus: 'CONFIRMED' as const, expected: `D${level}` })),
    ]
    for (const state of states) {
      await prisma.problem.update({ where: { id: problem.id }, data: { difficulty: state.difficulty, difficultyStatus: state.difficultyStatus } })
      for (const request of [studentRequest(), teacherRequest()]) {
        const response = await request.get(`/api/training-sessions/${sessionId}`)
        expect(response.status, response.body.message).toBe(200)
        const visible = response.body.data.effectiveProblems.find((item: any) => item.id === sessionProblemId).Problem
        expect(visible.difficulty).toBe(state.expected)
        for (const key of ['difficultyStatus', 'difficultyLegacy', 'difficultyRevision', 'difficultyExternalRatings']) expect(visible).not.toHaveProperty(key)
      }
    }
  })
  it('提交及完成结果保留原训练归属，重复回调和个人练习不串改进度', async () => {
    const result = await submit()
    expect(result.status, result.body.message).toBe(201)
    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: result.body.data.id } })
    expect(stored).toMatchObject({ submitScope: 'training_engine', trainingSessionId: Number(sessionId), trainingSessionProblemId: Number(sessionProblemId), trainingRoundId: Number(stageId), organizationId: school.school.id, assignmentId: null, assignmentProblemId: null, assignmentRecipientId: null })
    expect(stored.trainingElapsedSeconds).toBeGreaterThanOrEqual(0)
    expect((await submit(otherSessionProblemId)).status).toBe(403)
    // 注入终态仅验证结果归属与投影，不冒充真实 Judge 执行。
    await prisma.judgeRun.update({ where: { id: stored.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() } })
    const payload = { ...stored, result: 'accepted', score: 100 }
    await syncTrainingEngineSubmission(payload)
    await syncTrainingEngineSubmission(payload)
    const participant = await prisma.trainingSessionParticipant.findUniqueOrThrow({ where: { sessionId_userId: { sessionId: Number(sessionId), userId: student.user.id } } })
    const progress = () => prisma.trainingSessionProblemProgress.findUniqueOrThrow({ where: { participantId_sessionProblemId: { participantId: participant.id, sessionProblemId: Number(sessionProblemId) } } })
    const before = await progress()
    expect(before).toMatchObject({ attemptCount: 1, bestScore: 100, status: 'COMPLETED' })
    expect(await prisma.trainingSessionScoreEvent.count({ where: { submissionId: stored.id } })).toBe(1)
    const ranking = await studentRequest().get(`/api/training-sessions/${sessionId}/peer-progress`).query({ stageId, groupId })
    expect(ranking.status, ranking.body.message).toBe(200)
    expect(ranking.body.data.viewerCells[0]).toMatchObject({ state: 'FULL', countedSubmissionId: stored.id, stageSubmissionCount: 1 })
    const records = await studentRequest().get(`/api/training-sessions/${sessionId}/submissions`).query({ stageId, groupId })
    expect(records.status, records.body.message).toBe(200)
    expect(records.body.data.submissions).toEqual([expect.objectContaining({ id: stored.id, stageId, result: 'accepted' })])
    expect((await studentRequest().get(`/api/training-sessions/${sessionId}/submissions/${stored.id}`)).status).toBe(200)
    const practice = await studentRequest().post('/api/submit').send({ problemInternalId: String(problem.id), language: 'cpp17', code: 'int main(){}', submitMethod: 'local' })
    expect(practice.status).toBe(200)
    const personal = await prisma.submission.findUniqueOrThrow({ where: { id: practice.body.data.submissionId } })
    expect(personal).toMatchObject({ trainingSessionId: null, trainingSessionProblemId: null, trainingRoundId: null })
    expect(personal.submitScope).toBe('problem')
    await prisma.judgeRun.update({ where: { id: personal.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() } })
    await syncTrainingEngineSubmission({ ...personal, result: 'accepted', score: 100 })
    expect(await progress()).toEqual(before)
  })
  it('暂停、到时及结束均拒绝提交，工作区不再展示可提交状态', async () => {
    await command('PAUSE')
    expect((await submit()).status).toBe(409)
    expect((await workspace()).permissions[sessionProblemId].canSubmit).toBe(false)
    await command('RESUME')
    await prisma.trainingSessionRound.update({ where: { id: Number(stageId) }, data: { activeElapsedSeconds: 3600, runningSince: null } })
    const expired = await submit()
    expect(expired.status).toBe(409)
    expect(expired.body.code).toBe('TRAINING_STAGE_TIME_REACHED')
    expect((await workspace()).permissions[sessionProblemId].canSubmit).toBe(false)
    await command('END')
    expect((await submit()).status).toBe(409)
    expect((await workspace()).permissions[sessionProblemId].canSubmit).toBe(false)
    expect(await prisma.submission.count({ where: { trainingSessionId: Number(sessionId) } })).toBe(0)
  })
  it('切换阶段后旧题保持只读，新提交只归属于新的阶段', async () => {
    const current = await workspace()
    const added = await teacherRequest().post(`/api/training-sessions/${sessionId}/stages`).send({ expectedRevision: current.session.statusRevision,
      stage: { name: '下一阶段', durationSeconds: 3600, groups: [group('下一组', student.user.id, otherProblem.id, 'EXISTING')] }, idempotencyKey: crypto.randomUUID() })
    expect(added.status).toBe(201)
    const next = added.body.data.session.Rounds.find((item: any) => item.name === '下一阶段')
    await command('END_AND_START_NEXT', { nextStageId: next.id })
    const refreshed = await workspace()
    expect(refreshed.permissions[sessionProblemId]).toMatchObject({ canView: true, canEdit: false, canSubmit: false })
    expect((await studentRequest().get(`/api/training-sessions/${sessionId}/problem-content`).query({ stageId, groupId, sessionProblemId })).status).toBe(200)
    expect((await submit()).status).toBe(403)
    const result = await submit(otherSessionProblemId)
    expect(result.status).toBe(201)
    expect(await prisma.submission.findUniqueOrThrow({ where: { id: result.body.data.id } })).toMatchObject({ trainingRoundId: Number(next.id), trainingSessionProblemId: Number(otherSessionProblemId) })
  })
  it('分组停用与显式撤销训练资格后不能沿用旧作答权限', async () => {
    await prisma.trainingSessionGroup.update({ where: { id: Number(groupId) }, data: { status: 'disabled' } })
    expect((await submit()).status).toBe(403)
    expect((await workspace()).permissions[sessionProblemId].canSubmit).toBe(false)
    await prisma.trainingSessionGroup.update({ where: { id: Number(groupId) }, data: { status: 'active' } })
    await prisma.trainingSessionParticipant.update({ where: { sessionId_userId: { sessionId: Number(sessionId), userId: student.user.id } }, data: { accessRevokedAt: new Date() } })
    expect((await studentRequest().get(`/api/training-sessions/${sessionId}`)).status).toBe(404)
    expect((await submit()).status).toBe(404)
    expect(await prisma.submission.count({ where: { trainingSessionId: Number(sessionId) } })).toBe(0)
  })
  it('离校或组织停用后保留已授权历史读取，但拒绝新的提交与草稿写入', async () => {
    await prisma.organizationMembership.update({ where: { id: student.organization!.membershipId }, data: { status: 'disabled' } })
    expect((await submit()).status).toBe(403)
    expect((await workspace()).permissions[sessionProblemId].canSubmit).toBe(false)
    expect((await submit()).status).toBe(403)
    expect((await studentRequest().put(`/api/training-sessions/${sessionId}/drafts/${sessionProblemId}`).send({ code: 'int main(){}', language: 'cpp17' })).status).toBe(403)
    await prisma.organizationMembership.update({ where: { id: student.organization!.membershipId }, data: { status: 'active' } })
    expect((await workspace()).permissions[sessionProblemId].canEdit).toBe(true)
    await prisma.organizationMembershipRole.deleteMany({ where: { membershipId: student.organization!.membershipId } })
    expect((await submit()).status).toBe(403)
    expect((await studentRequest().post(`/api/training-sessions/${sessionId}/heartbeat`).send({ sessionProblemId, pageVisible: true, editorFocused: true })).status).toBe(403)
    await prisma.organizationMembershipRole.create({ data: { membershipId: student.organization!.membershipId, roleKey: 'student', source: 'test_fixture' } })
    const saved = await studentRequest().put(`/api/training-sessions/${sessionId}/drafts/${sessionProblemId}`).send({ code: 'int main(){}', language: 'cpp17' })
    expect(saved.status).toBe(200)
    const peerDraft = await createAuthenticatedRequest(app, generateTokenFromUser(peer.user)).get(`/api/training-sessions/${sessionId}/drafts/${sessionProblemId}`)
    expect(peerDraft.status).toBe(403)
    await prisma.organization.update({ where: { id: school.school.id }, data: { status: 'disabled' } })
    expect((await submit()).status).toBe(403)
    expect(await prisma.submission.count({ where: { trainingSessionId: Number(sessionId) } })).toBe(0)
  })
  it('空备课可保存并恢复，补齐安排前不能开课或原子推进', async () => {
    const emptyGroup = { name: '备课组', format: 'ACM', members: [], problems: [] }
    const draft = await teacherRequest().post('/api/training-sessions').send({
      title: '未完成备课', organizationId: String(school.school.id),
      stage: { name: '待备课阶段', durationSeconds: 3600, groups: [emptyGroup] },
      startImmediately: false, idempotencyKey: crypto.randomUUID(),
    })
    expect(draft.status, draft.body.message).toBe(201)
    const id = draft.body.data.id
    const loaded = await teacherRequest().get(`/api/training-sessions/${id}`)
    expect(loaded.status, loaded.body.message).toBe(200)
    const pending = loaded.body.data.session.Rounds[0]
    expect(pending.lifecycle).toBe('PENDING')
    expect(pending.Groups).toHaveLength(1)
    expect(pending.Assignments).toHaveLength(0)
    expect((await studentRequest().get(`/api/training-sessions/${id}`)).status).toBe(404)
    const start = async () => {
      const current = await prisma.trainingSession.findUniqueOrThrow({ where: { id: Number(id) } })
      return teacherRequest().post(`/api/training-sessions/${id}/stages/${pending.id}/commands`)
        .send({ type: 'START', expectedRevision: current.statusRevision })
    }
    expect((await start()).status).toBe(422)
    const save = async (members: any[], problems: any[]) => {
      const current = await prisma.trainingSession.findUniqueOrThrow({ where: { id: Number(id) } })
      return teacherRequest().put(`/api/training-sessions/${id}/stages/${pending.id}`).send({
        expectedRevision: current.statusRevision, idempotencyKey: crypto.randomUUID(),
        stage: { name: '待备课阶段', durationSeconds: 3600, groups: [{ ...emptyGroup, id: String(pending.Groups[0].id), members, problems }] },
      })
    }
    const members = [{ userId: String(student.user.id), requestedAction: 'DIRECT' }]
    const problems = [{ problemId: String(problem.id) }]
    const membersSaved = await save(members, [])
    expect(membersSaved.status, membersSaved.body.message).toBe(200)
    const missingProblem = await start()
    expect(missingProblem.status).toBe(422)
    expect(missingProblem.body.code).toBe('TRAINING_GROUP_PROBLEM_REQUIRED')
    const problemsSaved = await save([], problems)
    expect(problemsSaved.status, problemsSaved.body.message).toBe(200)
    expect((await start()).status).toBe(422)
    const complete = await save(members.map(member => ({ ...member, requestedAction: 'EXISTING' })), problems)
    expect(complete.status, complete.body.message).toBe(200)
    const started = await start()
    expect(started.status, started.body.message).toBe(200)
    expect(started.body.data.session.currentRoundId).toBe(pending.id)

    const current = await prisma.trainingSession.findUniqueOrThrow({ where: { id: Number(id) } })
    const next = await teacherRequest().post(`/api/training-sessions/${id}/stages`).send({
      expectedRevision: current.statusRevision, idempotencyKey: crypto.randomUUID(),
      stage: { name: '下一空阶段', durationSeconds: 3600, groups: [emptyGroup] },
    })
    expect(next.status, next.body.message).toBe(201)
    const nextStage = next.body.data.session.Rounds.find((item: any) => item.name === '下一空阶段')
    const advance = await teacherRequest().post(`/api/training-sessions/${id}/stages/${pending.id}/commands`).send({
      type: 'END_AND_START_NEXT', expectedRevision: next.body.data.session.statusRevision, payload: { nextStageId: nextStage.id },
    })
    expect(advance.status).toBe(422)
    const after = await prisma.trainingSessionRound.findUniqueOrThrow({ where: { id: Number(pending.id) } })
    expect(after.lifecycle).toBe('RUNNING')
    const invalidImmediate = await teacherRequest().post('/api/training-sessions').send({
      title: '不可直接开课', organizationId: String(school.school.id),
      stage: { name: '空阶段', durationSeconds: 3600, groups: [emptyGroup] },
      startImmediately: true, idempotencyKey: crypto.randomUUID(),
    })
    expect(invalidImmediate.status).toBe(422)
  })

  it('教师与比赛一致，可在进行中阶段提交任意题目并在提交记录与最近提交中查看', async () => {
    const teacherWs = await teacherRequest().get(`/api/training-sessions/${sessionId}`)
    expect(teacherWs.status, teacherWs.body.message).toBe(200)
    expect(teacherWs.body.data.permissions[sessionProblemId]).toMatchObject({ canView: true, canEdit: true, canSubmit: true })
    expect(teacherWs.body.data.permissions[otherSessionProblemId]).toMatchObject({ canView: true, canEdit: true, canSubmit: true })

    const teacherSubmit = await teacherRequest()
      .post(`/api/training-sessions/${sessionId}/submit`)
      .send({ sessionProblemId: otherSessionProblemId, language: 'cpp17', code: 'int main(){return 0;}' })
    expect(teacherSubmit.status, teacherSubmit.body.message).toBe(201)

    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: teacherSubmit.body.data.id } })
    expect(stored).toMatchObject({
      userId: school.principal.userId,
      submitScope: 'training_engine',
      trainingSessionId: Number(sessionId),
      trainingSessionProblemId: Number(otherSessionProblemId),
      trainingRoundId: Number(stageId),
    })

    await prisma.judgeRun.update({ where: { id: stored.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'accepted', score: 100, finalizedAt: new Date() } })
    await syncTrainingEngineSubmission({ ...stored, result: 'accepted', score: 100 })

    const afterWs = await teacherRequest().get(`/api/training-sessions/${sessionId}`)
    expect(afterWs.status).toBe(200)
    expect(afterWs.body.data.recentSubmissions).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: stored.id, sessionProblemId: otherSessionProblemId, result: 'accepted' })]),
    )

    const records = await teacherRequest().get(`/api/training-sessions/${sessionId}/submissions`).query({ stageId, groupId: otherGroupId })
    expect(records.status, records.body.message).toBe(200)
    expect(records.body.data.submissions).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: stored.id, user: expect.objectContaining({ id: school.principal.userId }) })]),
    )
    expect((await teacherRequest().get(`/api/training-sessions/${sessionId}/submissions/${stored.id}`)).status).toBe(200)

    // 切到其他分组时不会串入教师在另一组题目的提交
    const otherGroupRecords = await teacherRequest().get(`/api/training-sessions/${sessionId}/submissions`).query({ stageId, groupId })
    expect(otherGroupRecords.status).toBe(200)
    expect(otherGroupRecords.body.data.submissions.some((item: any) => item.id === stored.id)).toBe(false)

    // 暂停和结束后，教师同样不能提交
    await command('PAUSE')
    expect((await teacherRequest().post(`/api/training-sessions/${sessionId}/submit`).send({ sessionProblemId, language: 'cpp17', code: 'int main(){}' })).status).toBe(409)
    expect((await teacherRequest().get(`/api/training-sessions/${sessionId}`)).body.data.permissions[sessionProblemId]).toMatchObject({ canEdit: true, canSubmit: false })
    await command('END')
    expect((await teacherRequest().post(`/api/training-sessions/${sessionId}/submit`).send({ sessionProblemId, language: 'cpp17', code: 'int main(){}' })).status).toBe(409)
    expect((await teacherRequest().get(`/api/training-sessions/${sessionId}`)).body.data.permissions[sessionProblemId]).toMatchObject({ canEdit: false, canSubmit: false })
  })

})
