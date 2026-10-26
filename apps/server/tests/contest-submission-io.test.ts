import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../src/prisma'
import { createTestApp, createAuthenticatedRequest } from './helpers/testRequest'
import { createTestSchoolWithPrincipal, createTestUser } from './helpers/testUser'
import { generateTestToken, generateTokenFromUser } from './helpers/testToken'
import { isolatedTestTarget } from './helpers/test-database-safety'
import { ensureInitialTestSetSlots } from '../src/modules/problem/problem.testset-slot.service'
import { createContestProblemTx } from '../src/modules/contest/contest-command.service'
import { getContestSubmissionIo } from '../src/modules/contest/contest-submission-io'
import { createQueuedSubmissionWithRun, rejudgeSubmissionWithRun } from '../src/modules/judge/application/judge-run.service'
import { submitAssignmentSolution } from '../src/modules/assignment/assignment.service'

const app = createTestApp()
const testRoot = isolatedTestTarget(process.env, path.resolve(__dirname, '..')).storage.TESTDATA_DIR
let school: Awaited<ReturnType<typeof createTestSchoolWithPrincipal>>
let learner: Awaited<ReturnType<typeof createTestUser>>
let problemId: number
let directory: string
const manager = () => createAuthenticatedRequest(app, generateTestToken({ userId: school.principal.userId, username: school.principal.username, accountRole: 'user' }), { organizationId: String(school.school.id) })
const student = () => createAuthenticatedRequest(app, generateTokenFromUser(learner.user), { organizationId: String(school.school.id) })
const fileIo = { inputFilename: 'sum.in', outputFilename: 'sum.out' }
const standardIo = { inputFilename: null, outputFilename: null }

beforeEach(async () => {
  school = await createTestSchoolWithPrincipal()
  learner = await createTestUser({ organization: { role: 'student', organizationId: school.school.id } })
  const problem = await prisma.problem.create({ data: { ownerId: school.principal.userId, title: '输入输出验收题',
    platform: 'carits', problemId: 'IO-' + crypto.randomUUID(), visibility: 'public', libraryScope: 'platform', libraryKey: 'platform', status: 'published',
    judgeConfig: 'mode: acm\ncases:\n  - input: 1.in\n    output: 1.out\n',
  } })
  problemId = problem.id
  directory = path.join(testRoot, String(problemId))
  await fs.mkdir(directory, { recursive: true })
  for (const [filename, content] of [['1.in', '1 2\n'], ['1.out', '3\n']]) {
    await fs.writeFile(path.join(directory, filename), content)
    await prisma.testdataFile.create({ data: { problemId, filename, size: Buffer.byteLength(content), md5: crypto.createHash('md5').update(content).digest('hex'), sha256: crypto.createHash('sha256').update(content).digest('hex') } })
  }
  await ensureInitialTestSetSlots(problemId, String(school.principal.userId))
})
afterEach(async () => {
  if (path.dirname(directory) !== testRoot || !/^[1-9]\d*$/.test(path.basename(directory))) throw new Error('IO 验收清理路径越界')
  if (await fs.realpath(directory) !== directory) throw new Error('IO 验收目录不能是符号链接')
  await fs.rm(directory, { recursive: true, force: true })
})
async function contest(format = 'oi') {
  const start = new Date(Date.now() + 3600000)
  const row = await prisma.contest.create({ data: { title: 'IO 比赛', organizationId: school.school.id, createdBy: String(school.principal.userId),
    type: 'judged', scope: 'campus', status: 'upcoming', format, contestDate: start, startAt: start, endAt: new Date(start.getTime() + 3600000),
  } })
  const result = await prisma.$transaction(tx => createContestProblemTx(tx, row.id, { problemId, alias: '求和' }))
  expect(result.conflict).toBeNull()
  return { id: row.id, problemId: result.problem!.id, url: `/api/contests/${row.id}/problems/${result.problem!.id}` }
}
async function startContest(id: number) {
  await prisma.contest.update({ where: { id }, data: { status: 'ongoing', startAt: new Date(Date.now() - 60000) } })
}
describe('比赛 IO 配置及历史评测保留', () => {
  it('作业和订正均在任务创建前拒绝文件 IO，不改变旧提交或学员状态', async () => {
    const dueAt = new Date(Date.now() + 3600000)
    const assignment = await prisma.assignment.create({ data: { title: 'IO 作业', organizationId: school.school.id,
      createdByMembershipId: school.principal.membershipId, status: 'OPEN', openAt: new Date(Date.now() - 60000), dueAt, closeAt: dueAt,
      Recipients: { create: { userId: learner.user.id, membershipId: learner.organization!.membershipId, dueAtEffective: dueAt, closeAtEffective: dueAt } },
      Problems: { create: { problemId, orderIndex: 0, judgeConfigSnapshot: 'mode: acm\nfilename: old\n', judgeConfigHash: 'fixture' } },
    }, include: { Problems: true, Recipients: true } })
    for (const correction of [false, true]) {
      if (correction) await prisma.assignmentCorrection.create({ data: { assignmentId: assignment.id,
        assignmentProblemId: assignment.Problems[0].id, recipientId: assignment.Recipients[0].id,
        status: 'NEEDS_CORRECTION', reason: '订正边界', assignedBy: String(school.principal.userId),
      } })
      await expect(submitAssignmentSolution(learner.user.id, assignment.id, {
        assignmentProblemId: assignment.Problems[0].id, language: 'cpp17', code: 'int main(){}', ...fileIo,
      })).rejects.toMatchObject({ statusCode: 422, code: 'SUBMISSION_IO_UNSUPPORTED' })
      expect(await prisma.submission.count()).toBe(0)
      expect(await prisma.judgeRun.count()).toBe(0)
      expect((await prisma.assignmentRecipient.findUniqueOrThrow({ where: { id: assignment.Recipients[0].id } })).status).toBe('ASSIGNED')
    }
  })
  it('仅管理者可在 OI 赛前配置，题面与新提交一致，开始后不能修改', async () => {
    const row = await contest()
    expect((await student().put(row.url).send({ submissionIo: fileIo })).status).toBe(403)
    const saved = await manager().put(row.url).send({ submissionIo: fileIo })
    expect(saved.status, saved.body.message).toBe(200)
    expect(await getContestSubmissionIo('oi', row.problemId)).toEqual(fileIo)
    await startContest(row.id)
    const detail = await manager().get(row.url + '/detail')
    expect(detail.status, detail.body.message).toBe(200)
    expect(detail.body.data.submissionIo).toEqual(fileIo)
    expect(detail.body.data).not.toHaveProperty('legacyIoSuggestion')
    const locked = await manager().put(row.url).send({ submissionIo: standardIo })
    expect(locked.status, locked.body.message).toBe(409)
    expect(locked.body.code).toBe('CONTEST_IO_LOCKED')
    const body = { contestProblemId: row.problemId, language: 'cpp17', code: 'int main(){}' }
    const key = crypto.randomUUID()
    const posted = await manager().post(`/api/contests/${row.id}/submit`).set('Idempotency-Key', key).send(body)
    expect(posted.status, posted.body.message).toBe(200)
    const stored = await prisma.submission.findUniqueOrThrow({ where: { id: posted.body.data.submissionId }, include: { CurrentJudgeRun: true } })
    expect(stored).toMatchObject({ ...fileIo, ioAdapterVersion: 1 })
    expect(stored.CurrentJudgeRun).toMatchObject({ ...fileIo, ioAdapterVersion: 1 })
    const replay = await manager().post(`/api/contests/${row.id}/submit`).set('Idempotency-Key', key).send(body)
    expect(replay.body.data).toMatchObject({ submissionId: stored.id, replayed: true })
    const mismatch = await manager().post(`/api/contests/${row.id}/submit`).send({ ...body, inputFilename: 'forged.in' })
    expect(mismatch.status, mismatch.body.message).toBe(422)
    expect(await prisma.submission.count()).toBe(1)
  })
  it.each(['ioi', 'icpc'])('%s 比赛不支持配置和新文件提交，旧已用文件记录不受影响', async format => {
    const row = await contest(format)
    const denied = await manager().put(row.url).send({ submissionIo: fileIo })
    expect(denied.status).toBe(422)
    await startContest(row.id)
    const before = await prisma.judgeRun.count()
    const rejected = await manager().post(`/api/contests/${row.id}/submit`).send({ contestProblemId: row.problemId, language: 'cpp17', code: 'int main(){}', ...fileIo })
    expect(rejected.status, rejected.body.message).toBe(422)
    expect(await prisma.judgeRun.count()).toBe(before)
    const standard = await manager().post(`/api/contests/${row.id}/submit`).send({ contestProblemId: row.problemId, language: 'cpp17', code: 'int main(){}' })
    expect(standard.status, standard.body.message).toBe(200)
    expect(await prisma.submission.findUnique({ where: { id: standard.body.data.submissionId } })).toMatchObject({ ...standardIo, ioAdapterVersion: 1 })
  })
  it('已有提交或数据读取屏障阻止赛前 IO 改写', async () => {
    const row = await contest()
    const submission = await prisma.submission.create({ data: { userId: learner.user.id, oj: 'carits', problemId: 'old', language: 'cpp17', code: 'old', codeLength: 3, submitMethod: 'local', submitScope: 'contest', canonicalContestId: row.id, canonicalContestProblemId: row.problemId, ...fileIo, ioAdapterVersion: 1 } })
    expect((await manager().put(row.url).send({ submissionIo: fileIo })).status).toBe(409)
    expect(await prisma.submission.findUnique({ where: { id: submission.id } })).toEqual(submission)
    const emptyContest = await contest()
    const { acquireTestSetReader } = await import('../src/modules/problem/problem.testset-slot.service')
    const barrier = await acquireTestSetReader({ problemId, slot: 'STABLE', ownerType: 'CONTEST', ownerId: String(emptyContest.id) })
    await prisma.contestProblem.update({ where: { id: emptyContest.problemId }, data: { testSetReaderId: barrier.reader.id } })
    expect((await manager().put(emptyContest.url).send({ submissionIo: fileIo })).status).toBe(409)
    expect(await prisma.submission.count()).toBe(1)
  })
  it('旧比赛仅使用匹配的冻结槽位，快照缺失时仍可阅读题面但不能提交', async () => {
    const row = await contest()
    await prisma.contestProblem.update({ where: { id: row.problemId }, data: { submissionIo: (await import('@prisma/client')).Prisma.DbNull } })
    expect(await getContestSubmissionIo('oi', row.problemId)).toEqual(standardIo)
    await prisma.problemTestSetSlot.updateMany({ where: { problemId, slot: 'STABLE' }, data: { fencingToken: { increment: 1 } } })
    await expect(getContestSubmissionIo('oi', row.problemId)).rejects.toMatchObject({ code: 'CONTEST_IO_SNAPSHOT_UNAVAILABLE' })
    await startContest(row.id)
    const detail = await manager().get(row.url + '/detail')
    expect(detail.status, detail.body.message).toBe(200)
    expect(detail.body.data.submissionIo).toBeNull()
    const rejected = await manager().post(`/api/contests/${row.id}/submit`).send({ contestProblemId: row.problemId, language: 'cpp17', code: 'int main(){}' })
    expect(rejected.status, rejected.body.message).toBe(409)
    expect(await prisma.submission.count()).toBe(0)
  })
  it('旧版本零的重评从原 JudgeRun 固定文件 IO，不修改历史记录，不采用最新文件前缀', async () => {
    const original = await createQueuedSubmissionWithRun({ userId: learner.user.id, oj: 'carits', problemId: 'old', problemInternalId: String(problemId),
      language: 'cpp17', code: 'historical code', codeLength: 15, submitMethod: 'local', submitScope: 'problem', inputFilename: null, outputFilename: null, ioAdapterVersion: 0,
    })
    await prisma.judgeRun.update({ where: { id: original.currentJudgeRunId! }, data: { status: 'FINALIZED', result: 'accepted', score: 100,
      judgeConfigSnapshot: 'mode: acm\nfilename: original\ncases: []\n', finalizedAt: new Date() } })
    const oldRun = await prisma.judgeRun.findUniqueOrThrow({ where: { id: original.currentJudgeRunId! } })
    await prisma.problemTestSetSlot.updateMany({ where: { problemId }, data: { judgeConfig: 'mode: acm\nfilename: changed\ncases: []\n' } })
    expect(await rejudgeSubmissionWithRun(original.id, String(school.principal.userId))).toBe(true)
    const latest = await prisma.submission.findUniqueOrThrow({ where: { id: original.id }, include: { CurrentJudgeRun: true } })
    expect(latest).toMatchObject({ code: original.code, inputFilename: null, outputFilename: null, ioAdapterVersion: 0 })
    expect(latest.CurrentJudgeRun).toMatchObject({ inputFilename: 'original.in', outputFilename: 'original.out', ioAdapterVersion: 1 })
    expect(await prisma.judgeRun.findUnique({ where: { id: oldRun.id } })).toEqual(oldRun)
  })
})
