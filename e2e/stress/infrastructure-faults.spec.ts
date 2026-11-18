import { loadFixtureIds } from '../fixtures/data'
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import WebSocket from 'ws'
import { sessionCookie, loginAs } from '../fixtures/api'
import { loadRuntimeSecrets } from '../fixtures/runtime'
import { ensureInitialTestSetSlots, loadTestSetSlotSpec, replaceTestSetSlot } from '../../apps/server/src/modules/problem/problem.testset-slot.service'

const databaseUrl = process.env.E2E_DATABASE_URL!
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } })
const resultDir = path.resolve('test-results/stress')
const judgeToken = loadRuntimeSecrets().judgeToken

async function submit(request: APIRequestContext, cookie: string, code: string) {
  const response = await request.post('/api/submit', {
    headers: { Cookie: cookie },
    data: { problemInternalId: String(loadFixtureIds().problem), language: 'cpp', code, submitMethod: 'local' },
  })
  const body = await response.json()
  expect(response.status(), JSON.stringify(body)).toBe(200)
  return Number(body.data.submissionId)
}

function connectJudge(url: string, judgeId: string) {
  return new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(url)
    const timeout = setTimeout(() => reject(new Error(`Judge ${judgeId} registration timed out`)), 10_000)
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', payload: { token: judgeToken } })))
    ws.on('message', data => {
      const message = JSON.parse(data.toString())
      if (message.type === 'auth_success') {
        ws.send(JSON.stringify({ type: 'register', payload: { judgeId, languages: ['cpp17'] } }))
      } else if (message.type === 'registered') {
        clearTimeout(timeout)
        resolve(ws)
      }
    })
    ws.on('error', reject)
  })
}

test.afterAll(async () => prisma.$disconnect())

test('sandbox and database interruptions retry without losing or mis-scoring submissions', async ({ request }) => {
  const student = await loginAs(request, 'campusStudent')
  const arm = await fetch('http://127.0.0.1:15052/__fault/next-reset', { method: 'POST' })
  expect(arm.status).toBe(204)
  const sandboxSubmission = await submit(request, student.cookie,
    '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}')
  await expect.poll(async () => (
    await prisma.submission.findUniqueOrThrow({
      where: { id: sandboxSubmission },
      include: { CurrentJudgeRun: true },
    })
  ).CurrentJudgeRun?.result,
  { intervals: [100, 250, 500, 1000], timeout: 90_000 }).toBe('accepted')
  expect(fs.readFileSync(path.join(resultDir, 'judge.log'), 'utf8')).toContain('Retryable infrastructure failure')
  const sandboxFinal = await prisma.submission.findUniqueOrThrow({
    where: { id: sandboxSubmission },
    include: { CurrentJudgeRun: { include: { CurrentAttempt: true } } },
  })
  expect(sandboxFinal.CurrentJudgeRun).toMatchObject({ status: 'FINALIZED', result: 'accepted', score: 100 })
  expect(sandboxFinal.CurrentJudgeRun?.CurrentAttempt).toMatchObject({ state: 'SUCCEEDED', leaseUntil: null })

  const problem = await prisma.problem.findUniqueOrThrow({ where: { id: 'e2e-problem' } })
  const config = JSON.stringify({ mode: 'acm', type: 'default', time: '5000ms', memory: '256MB',
    cases: [{ input: '1.in', output: '1.out' }] })
  const stableSlots = await ensureInitialTestSetSlots(problem.id, 'e2e-campus-principal')
  const stable = stableSlots.find(item => item.slot === 'STABLE')!
  const stableSpec = await loadTestSetSlotSpec(problem.id, 'STABLE')
  expect(stableSpec).toBeTruthy()
  const stableWriter = await replaceTestSetSlot({
    problemId: problem.id, slot: 'STABLE', source: 'admin_edit', requestedBy: 'e2e-campus-principal',
    baseConfigText: config, spec: stableSpec!, expectedFencingToken: stable.fencingToken,
  })
  expect(stableWriter.status).toBe('SUCCEEDED')
  const databaseSubmission = await submit(request, student.cookie,
    '#include <chrono>\n#include <iostream>\n#include <thread>\nint main(){int a,b;std::cin>>a>>b;std::this_thread::sleep_for(std::chrono::milliseconds(1800));std::cout<<a+b;}')
  await expect.poll(async () => (
    await prisma.submission.findUniqueOrThrow({
      where: { id: databaseSubmission },
      include: { CurrentJudgeRun: true },
    })
  ).CurrentJudgeRun?.status,
  { intervals: [50, 100, 200], timeout: 15_000 }).toBe('RUNNING')
  const dropDatabase = await fetch('http://127.0.0.1:15434/__fault/drop?ms=3000', { method: 'POST' })
  expect(dropDatabase.status).toBe(204)

  await expect.poll(async () => {
    try {
      return (await prisma.submission.findUniqueOrThrow({
        where: { id: databaseSubmission },
        include: { CurrentJudgeRun: true },
      })).CurrentJudgeRun?.result
    } catch {
      return 'database-unavailable'
    }
  },
    { intervals: [250, 500, 1000], timeout: 30_000 }).toBe('accepted')
  const databaseFinal = await prisma.submission.findUniqueOrThrow({
    where: { id: databaseSubmission },
    include: { CurrentJudgeRun: { include: { CurrentAttempt: true } } },
  })
  expect(databaseFinal.CurrentJudgeRun).toMatchObject({ status: 'FINALIZED', result: 'accepted', score: 100 })
  expect(databaseFinal.CurrentJudgeRun?.CurrentAttempt).toMatchObject({ state: 'SUCCEEDED', leaseUntil: null })
  expect(fs.readFileSync(path.join(resultDir, 'server.log'), 'utf8')).toContain('judge_result_persistence_retry')
  const statuses = await prisma.judgeRun.groupBy({
    by: ['result'],
    where: {
      status: 'FINALIZED',
      Submission: { id: { in: [sandboxSubmission, databaseSubmission] }, currentJudgeRunId: { not: null } },
    },
    _count: true,
  })
  expect(statuses).toEqual([{ result: 'accepted', _count: 2 }])

  await prisma.problem.update({ where: { id: 'e2e-problem' }, data: { dataContributionEnabled: true } })
  await ensureInitialTestSetSlots('e2e-problem', 'e2e-campus-principal')
  const hackProblem = await prisma.problem.findUniqueOrThrow({
    where: { id: 'e2e-problem' }, include: { TestSetSlots: true },
  })
  const evolving = hackProblem.TestSetSlots.find(item => item.slot === 'EVOLVING')
  expect(evolving).toBeTruthy()
  await prisma.problemHackConfig.upsert({
    where: { problemId: hackProblem.id },
    create: {
      id: crypto.randomUUID(), problemId: hackProblem.id, enabled: true, mode: 'acm',
      standardSource: '#include <iostream>\nint main(){long long a,b;std::cin>>a>>b;std::cout<<a+b<<"\\n";}',
      validatorSource: '#include <iostream>\nint main(){long long a,b;return(std::cin>>a>>b)?0:1;}',
      classifierSource: '', revision: 1, updatedBy: 'e2e-campus-principal',
    },
    update: { enabled: true, mode: 'acm', revision: 1, updatedBy: 'e2e-campus-principal' },
  })
  const faultHackId = crypto.randomUUID()
  const faultHackJudgeId = 'fault-hack-finalizer'
  await prisma.problemHackAttempt.create({ data: {
    id: faultHackId, problemId: hackProblem.id, userId: 'e2e-campus-student',
    status: 'judging', inputMode: 'data', inputData: '271 314\n',
    hackSource: 'int main(){return 0;}', hackLanguage: 'cpp17',
    hackConfigRevision: 1, judgeConfigHash: evolving!.judgeConfigHash,
    testGraphRevision: hackProblem.testGraphRevision,
    baseSlot: 'EVOLVING', baseGraphHash: evolving!.graphHash, baseFencingToken: evolving!.fencingToken,
    judgeId: faultHackJudgeId, judgeStarted: new Date(),
  } })
  const graphBeforeHack = evolving!.graphHash
  const faultHackJudge = await connectJudge('ws://127.0.0.1:3512/ws/judge', faultHackJudgeId)
  const dropHackDatabase = await fetch('http://127.0.0.1:15434/__fault/drop?ms=3000', { method: 'POST' })
  expect(dropHackDatabase.status).toBe(204)
  faultHackJudge.send(JSON.stringify({ type: 'hack_result', payload: {
    hackAttemptId: faultHackId, outcome: 'accepted',
    baselineResult: 'Accepted', baselineScore: 100,
    candidateResult: 'Wrong Answer', candidateScore: 0,
    inputData: '271 314\n', outputData: '585\n', message: 'database retry probe',
  } }))
  await expect.poll(async () => {
    try {
      return (await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: faultHackId } })).status
    } catch {
      return 'database-unavailable'
    }
  }, { intervals: [250, 500, 1000], timeout: 30_000 }).toBe('accepted')
  faultHackJudge.close()
  const faultHack = await prisma.problemHackAttempt.findUniqueOrThrow({ where: { id: faultHackId } })
  expect(faultHack).toMatchObject({ canonicalStatus: 'promoted', baselineResult: 'Accepted', candidateResult: 'Wrong Answer' })
  expect(faultHack.promotedGraphHash).toBeTruthy()
  const evolvingAfterHack = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId: hackProblem.id, slot: 'EVOLVING' } } })
  expect(evolvingAfterHack.graphHash).toBe(faultHack.promotedGraphHash)
  expect(evolvingAfterHack.graphHash).not.toBe(graphBeforeHack)
  expect(await prisma.problemTestcase.count({ where: { hackAttemptId: faultHackId } })).toBe(1)
  const problemFiles = fs.readdirSync(path.join(process.env.TESTDATA_DIR!, hackProblem.id))
  expect(problemFiles.filter(file => file.includes(faultHackId) && file.endsWith('.pending'))).toEqual([])
  expect(fs.readFileSync(path.join(resultDir, 'server.log'), 'utf8')).toContain(faultHackId)
  expect(fs.readFileSync(path.join(resultDir, 'server.log'), 'utf8')).toContain('judge_result_persistence_retry')
  expect((await request.get('/api/readiness', { headers: sessionCookie(student) })).status()).toBe(200)
})
