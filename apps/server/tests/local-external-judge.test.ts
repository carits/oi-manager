import crypto from 'node:crypto'
import express from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it } from 'vitest'
import { submitRouter } from '../src/routes/submit'
import { contestRouter } from '../src/modules/contest/contest.routes'
import { prisma } from '../src/prisma'
import { createTestUser } from './helpers/testUser'
import { generateTestToken } from './helpers/testToken'
import { createTestdataFixture, cleanupTestdataFixtures, registerPracticeFixtureJudge } from './helpers/testdataFixture'
import { acquireTestSetReader } from '../src/modules/problem/problem.testset-slot.service'

const app = express()
app.use(express.json())
app.use('/api/submit', submitRouter)
app.use('/api', contestRouter)

afterEach(cleanupTestdataFixtures)

async function fixture(judgeConfig: string | null = 'mode: acm\ncases: []\n', withTestdata = true) {
  await registerPracticeFixtureJudge()
  const actor = await createTestUser({ accountRole: 'user', organization: { role: 'teacher' } })
  const token = generateTestToken({ userId: actor.user.id, username: actor.user.username, workspaceMode: 'work', accountRole: 'user' })
  const suffix = crypto.randomUUID()
  const problem = await prisma.problem.create({
    data: {
      id: crypto.randomInt(100_000_000, 2_000_000_000),
      platform: 'codeforces',
      problemId: `1000A-${suffix}`,
      title: 'External source with local data',
      ownerId: actor.user.id,
      visibility: 'public',
      libraryScope: 'school',
      organizationId: actor.organization!.organizationId,
      libraryKey: 'school:' + actor.organization!.organizationId,
      status: 'published',
      publishedAt: new Date(),
      judgeConfig,
    },
  })
  const slots = withTestdata ? await createTestdataFixture(problem.id, actor.user.id) : null
  return { actor, token, problem, stable: slots?.stable }
}

describe('external-source local judging', () => {
  it('queues a local submission for an external-source problem', async () => {
    const { actor, token, problem } = await fixture()
    const response = await request(app)
      .post('/api/submit')
      .set('Cookie', 'oi_session=' + token).set('X-OI-Organization-ID', String(problem.organizationId))
      .send({
        problemInternalId: String(problem.id),
        language: 'cpp',
        code: 'int main() { return 0; }',
        submitMethod: 'local',
      })

    expect(response.status, JSON.stringify(response.body)).toBe(200)
    const submission = await prisma.submission.findUniqueOrThrow({
      where: { id: response.body.data.submissionId },
      include: { CurrentJudgeRun: true },
    })
    expect(submission).toMatchObject({
      userId: actor.user.id,
      oj: 'codeforces',
      problemId: problem.problemId,
      problemInternalId: String(problem.id),
      submitMethod: 'local',
      ojRemoteId: null,
      CurrentJudgeRun: expect.objectContaining({ status: 'QUEUED' }),
    })
  })

  it('rejects code submission when local judge data is not configured', async () => {
    const { token, problem } = await fixture(null, false)
    const response = await request(app)
      .post('/api/submit')
      .set('Cookie', `oi_session=${token}`).set('X-OI-Organization-ID', String(problem.organizationId))
      .send({
        problemInternalId: String(problem.id),
        language: 'cpp',
        code: 'int main() {}',
        submitMethod: 'local',
      })

    expect(response.status).toBe(422)
    expect(response.body.code).toBe('LOCAL_JUDGE_NOT_CONFIGURED')
    expect(await prisma.submission.count({ where: { problemInternalId: String(problem.id) } })).toBe(0)
  })

  it('rejects files for ordinary submissions without creating a judge run', async () => {
    const { token, problem } = await fixture()
    const response = await request(app).post('/api/submit').set('Cookie', `oi_session=${token}`).set('X-OI-Organization-ID', String(problem.organizationId)).send({
      problemInternalId: String(problem.id), language: 'cpp',
      code: 'int main() { return 0; }', submitMethod: 'local',
      inputFilename: 'travel.in', outputFilename: 'answer.txt',
    })
    expect(response.status, JSON.stringify(response.body)).toBe(422)
    expect(response.body.code).toBe('SUBMISSION_IO_UNSUPPORTED')
    expect(await prisma.submission.count({ where: { problemInternalId: String(problem.id) } })).toBe(0)
  })

  it('rejects unsafe submission IO before creating a record', async () => {
    const { token, problem } = await fixture()
    const response = await request(app).post('/api/submit').set('Cookie', `oi_session=${token}`).set('X-OI-Organization-ID', String(problem.organizationId)).send({
      problemInternalId: String(problem.id), language: 'cpp',
      code: 'int main() { return 0; }', inputFilename: '../travel.in',
    })
    expect(response.status).toBe(422)
    expect(response.body.code).toBe('INVALID_SUBMISSION_IO')
    expect(await prisma.submission.count({ where: { problemInternalId: String(problem.id) } })).toBe(0)
  })

  it('rejects code submission when the judge config has no local testdata', async () => {
    const { token, problem } = await fixture('mode: acm\ncases: []\n', false)
    const response = await request(app)
      .post('/api/submit')
      .set('Cookie', `oi_session=${token}`).set('X-OI-Organization-ID', String(problem.organizationId))
      .send({
        problemInternalId: String(problem.id),
        language: 'cpp',
        code: 'int main() {}',
        submitMethod: 'local',
      })

    expect(response.status).toBe(422)
    expect(response.body.code).toBe('LOCAL_JUDGE_NOT_CONFIGURED')
  })

  it('queues an external contest problem locally using its held Stable slot', async () => {
    const { actor, token, problem, stable: slot } = await fixture()
    const now = Date.now()
    expect(slot).toBeDefined()
    const contest = await prisma.contest.create({
      data: {
        title: 'External local judge contest', format: 'icpc', type: 'judged', scope: 'campus', organizationId: actor.organization!.organizationId,
        contestDate: new Date(now - 60_000), startAt: new Date(now - 60_000), endAt: new Date(now + 60_000),
        status: 'ongoing', createdBy: String(actor.user.id),
      },
    })
    const contestProblem = await prisma.contestProblem.create({
      data: {
        contestId: contest.id, canonicalProblemId: problem.id, testSetSlot: 'STABLE',
        testSetGraphHash: slot!.graphHash, testSetJudgeConfigHash: slot!.judgeConfigHash, testSetFencingToken: slot!.fencingToken,
        alias: 'A', orderIndex: 1, points: 100, title: problem.title, ojName: problem.platform, problemId: problem.problemId,
      },
    })
    const heldStable = await acquireTestSetReader({
      problemId: problem.id, slot: 'STABLE', ownerType: 'CONTEST_PROBLEM', ownerId: String(contestProblem.id),
    })
    await prisma.contestProblem.update({
      where: { id: contestProblem.id }, data: { testSetReaderId: heldStable.reader.id },
    })
    await prisma.problem.update({ where: { id: problem.id }, data: { judgeConfig: null } })

    const response = await request(app)
      .post(`/api/contests/${contest.id}/submit`)
      .set('Cookie', `oi_session=${token}`).set('X-OI-Organization-ID', String(problem.organizationId))
      .send({
        contestProblemId: contestProblem.id,
        language: 'cpp',
        code: 'int main() { return 0; }',
        submitMethod: 'local',
      })

    expect(response.status).toBe(200)
    const submission = await prisma.submission.findUniqueOrThrow({ where: { id: response.body.data.submissionId } })
    expect(submission).toMatchObject({
      oj: 'codeforces',
      problemInternalId: String(problem.id),
      canonicalContestId: contest.id,
      canonicalContestProblemId: contestProblem.id,
      testSetSlot: 'STABLE',
      testSetGraphHash: slot!.graphHash,
      submitMethod: 'local',
      ojRemoteId: null,
    })
  })
})
