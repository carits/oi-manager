import crypto from 'node:crypto'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { loginAs, sessionCookie } from '../fixtures/api'
import { accounts } from '../fixtures/auth'
import { prisma } from '../../apps/server/src/prisma'
import { hashQualityEvidence } from '../../apps/server/src/modules/problem/problem.quality-hash'
import { acquireTestSetReader, ensureInitialTestSetSlots, loadPromotionCapture, reconcilePromotionWriters, releaseTestSetReader } from '../../apps/server/src/modules/problem/problem.testset-slot.service'

async function configuredProblem(request: APIRequestContext, mode: 'acm' | 'oi') {
  expect(new URL(process.env.DATABASE_URL!).searchParams.get('schema')).toBe('e2e')
  const manager = await loginAs(request, 'platformAdmin')
  const headers = sessionCookie(manager)
  const created = await request.post('/api/problems', { headers, data: { platform: 'carits', title: `收尾验收 ${mode} ${crypto.randomUUID()}`, status: 'draft', statements: [], solutions: [] } })
  expect(created.status(), await created.text()).toBe(201)
  const problemId = Number((await created.json()).data.id)
  for (const name of ['1.in', '1.out']) {
    const uploaded = await request.post(`/api/problems/${problemId}/testdata`, { headers, multipart: { files: { name, mimeType: 'text/plain', buffer: Buffer.from('1\n') } } })
    expect(uploaded.status(), await uploaded.text()).toBe(200)
  }
  const before = (await (await request.get(`/api/problems/${problemId}/judge-config`, { headers })).json()).data
  const config = mode === 'oi' ? { mode, checker_type: 'default', subtasks: [{ id: 1, score: 100, time: '800ms', groups: [{ id: 'official', kind: 'official', type: 'min', score: 100, cases: [{ input: '1.in', output: '1.out', time: '600ms' }] }] }] }
    : { mode, checker_type: 'default', cases: [{ input: '1.in', output: '1.out' }] }
  const saved = await request.put(`/api/problems/${problemId}/judge-config`, { headers, data: { requestId: crypto.randomUUID(), expectedUpdatedAt: before.updatedAt, expectedFencingToken: 0, config, timeLimit: 1000, memoryLimit: 256 } })
  expect(saved.status(), await saved.text()).toBe(200)
  expect((await saved.json()).data.mutation.status).toBe('applied')
  return { problemId, headers, manager }
}

test('已有 OI 管理页读取并保存实际配置，不丢分组和限制 @smoke', async ({ browser, request }, testInfo) => {
  const { problemId, headers } = await configuredProblem(request, 'oi')
  const before = (await (await request.get(`/api/problems/${problemId}/judge-config`, { headers })).json()).data
  const context = await browser.newContext({ storageState: accounts.platformAdmin.storageState })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`/platform-admin/problems/${problemId}/manage?section=judge`)
  const time = page.locator('input[type=number]').filter({ visible: true }).first()
  await expect(time).toHaveValue('1000')
  await time.fill('2300')
  const write = page.waitForResponse(response => response.url().endsWith(`/api/problems/${problemId}/judge-config`) && response.request().method() === 'PUT')
  await page.getByRole('button', { name: '保存评测配置', exact: true }).click()
  expect((await write).status()).toBe(200)
  await expect(page.getByRole('status').filter({ hasText: '评测配置已生效' }).first()).toBeVisible()
  const after = (await (await request.get(`/api/problems/${problemId}/judge-config`, { headers })).json()).data
  expect(after.timeLimit).toBe(2300)
  expect(after.config.subtasks).toEqual(before.config.subtasks)
  await page.reload()
  await expect(time).toHaveValue('2300')
  await page.screenshot({ path: testInfo.outputPath('oi-real-save.png'), fullPage: true })
  expect(errors).toEqual([])
  await context.close()
})

test('普通用户实际提交数据并查询本人原任务，其他账号不能读取 @smoke', async ({ browser, request }, testInfo) => {
  const { problemId, manager } = await configuredProblem(request, 'acm')
  // 已激活程序是隔离环境的输入条件；本例不伪造 Judge 处理结果。
  await prisma.problem.update({ where: { id: problemId }, data: { status: 'published', dataContributionEnabled: true } })
  for (const kind of ['standard', 'validator']) {
    const program = await prisma.problemJudgeProgram.create({ data: { problemId, kind, name: kind, language: 'cpp17', status: 'active', createdBy: String(manager.userId) } })
    const source = 'int main(){return 0;}'
    const version = await prisma.problemJudgeProgramVersion.create({ data: { programId: program.id, problemId: String(problemId), versionNumber: 1, language: 'cpp17', source, sourceSha256: crypto.createHash('sha256').update(source).digest('hex'), compileStatus: 'passed', lifecycleStatus: 'active', protocol: kind === 'standard' ? 'oj.standard/v1' : 'oj.validator/v1', activatedAt: new Date(), createdBy: String(manager.userId) } })
    await prisma.problemJudgeProgram.update({ where: { id: program.id }, data: { currentVersionId: String(version.id) } })
  }
  await ensureInitialTestSetSlots(problemId, manager.userId)
  const owner = await loginAs(request, 'personalStudent')
  const readinessResponse = await request.get('/api/problems/' + problemId + '/contribution-readiness', { headers: sessionCookie(owner) })
  expect(readinessResponse.status(), await readinessResponse.text()).toBe(200)
  const readiness = (await readinessResponse.json()).data
  expect(readiness.canContribute, JSON.stringify(readiness.blockers)).toBe(true)
  const priorFixtures = await prisma.problem.findMany({ where: { title: { startsWith: '收尾验收 acm ' }, ownerId: manager.userId }, select: { id: true } })
  await prisma.problemDataGenerationJob.updateMany({ where: { createdBy: String(owner.userId), problemId: { in: priorFixtures.map(item => item.id) }, status: { in: ['queued', 'running', 'finalizing'] } }, data: { status: 'cancelled', finishedAt: new Date() } })
  const outsider = await loginAs(request, 'campusStudent')
  const context = await browser.newContext({ storageState: accounts.personalStudent.storageState })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`/personal/problems/${problemId}?tab=hack`)
  const input = page.getByPlaceholder('填写完整输入数据…')
  await expect(input).toBeVisible()
  await input.fill('7 9\n')
  const result = page.waitForResponse(response => response.url().endsWith(`/api/problems/${problemId}/candidates/data`) && response.request().method() === 'POST')
  await page.getByRole('button', { name: '贡献候选数据', exact: true }).click()
  const response = await result
  expect(response.status(), await response.text()).toBe(202)
  const jobId = Number((await response.json()).data.jobId)
  const taskList = await request.get(`/api/problems/${problemId}/contributions/mine`, { headers: sessionCookie(owner) })
  expect(taskList.status(), await taskList.text()).toBe(200)
  expect((await taskList.json()).data).toEqual(expect.arrayContaining([expect.objectContaining({ jobId: String(jobId) })]))
  const taskDetail = await request.get(`/api/problems/${problemId}/contributions/${jobId}`, { headers: sessionCookie(owner) })
  expect(taskDetail.status(), await taskDetail.text()).toBe(200)
  expect((await taskDetail.json()).data.jobId).toBe(String(jobId))
  const foreignTask = await request.get(`/api/problems/${problemId}/contributions/${jobId}`, { headers: sessionCookie(outsider) })
  expect(foreignTask.status()).toBe(404)
  expect(jobId).toBeTruthy()
  await expect(input).toHaveValue('')
  const own = await request.get(`/api/contributions/me/tasks/generation/${jobId}`, { headers: sessionCookie(owner) })
  expect(own.status(), await own.text()).toBe(200)
  expect((await own.json()).data.inputData).toBe('7 9\n')
  const foreign = await request.get(`/api/contributions/me/tasks/generation/${jobId}`, { headers: sessionCookie(outsider) })
  expect(foreign.status()).toBe(404)
  expect(await foreign.text()).not.toContain('7 9')
  await page.goto('/personal/contributions')
  await expect(page.getByRole('button', { name: /^查看任务 D-/ }).first()).toBeVisible()
  const reference = 'D-' + String(jobId).slice(-12).toUpperCase()
  await page.getByRole('button', { name: `查看任务 ${reference}`, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('尚未产生贡献事件')
  await expect(dialog).toContainText('尚无奖励记录')
  await dialog.getByText('提交的输入（预览）', { exact: true }).click()
  await expect(dialog.locator('pre')).toContainText('7 9')
  await page.reload()
  await expect(page.getByRole('button', { name: `查看任务 ${reference}`, exact: true })).toBeVisible()
  expect(await prisma.problemDataGenerationJob.count({ where: { id: jobId, createdBy: String(owner.userId) } })).toBe(1)
  await page.screenshot({ path: testInfo.outputPath('contribution-original-task.png'), fullPage: true })
  await prisma.problemDataGenerationJob.update({ where: { id: jobId }, data: { status: 'cancelled', finishedAt: new Date() } })
  expect(errors).toEqual([])
  await context.close()
})

test('正式更新真实捕获和写入屏障，释放后原任务生效且不重复更新 @smoke', async ({ browser, request }, testInfo) => {
  const { problemId, manager } = await configuredProblem(request, 'acm')
  await prisma.problem.update({ where: { id: problemId }, data: { dataContributionEnabled: true } })
  await ensureInitialTestSetSlots(problemId, manager.userId)
  const context = await browser.newContext({ storageState: accounts.platformAdmin.storageState })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`/platform-admin/problems/${problemId}/manage?section=publish`)
  await page.getByRole('button', { name: '评测数据', exact: true }).click()
  const panel = page.getByRole('region', { name: '正式评测数据更新' })
  const captureResponse = page.waitForResponse(response => response.url().endsWith(`/api/problems/${problemId}/test-set-promotion-jobs`) && response.request().method() === 'POST')
  await panel.getByRole('button', { name: '捕获待采用数据', exact: true }).click()
  const capturedResponse = await captureResponse
  expect(capturedResponse.status(), await capturedResponse.text()).toBe(201)
  const capture = (await capturedResponse.json()).data
  await expect(panel.getByRole('button', { name: '更新正式数据', exact: true })).toBeDisabled()
  const captured = await loadPromotionCapture(problemId, capture.jobId)
  // 质量证据为固定的隔离测试夹具，只验证消费者与真实 Writer，不代替 Judge 质量检查验收。
  const corpus = await prisma.wrongCorpusRevision.create({ data: { problemId: String(problemId), revisionNumber: 1, status: 'active' } })
  const configHash = crypto.createHash('sha256').update(captured.judgeConfig).digest('hex')
  const checkerHash = hashQualityEvidence({ kind: 'default', config: null, asset: null })
  const inputHash = crypto.randomUUID()
  const evaluation = await prisma.qualityEvaluationJob.create({ data: {
    problemId, slot: 'EVOLVING', graphHash: capture.graphHash, corpusRevisionId: corpus.id,
    qualityRuleVersion: 'e2e-fixed-evidence', ruleConfig: {}, inputHash, featureSchemaHash: 'test', solutionProfileSchemaHash: 'test', checkerHash,
    judgeConfigHash: configHash, status: 'SUCCEEDED', verificationStatus: 'complete', verificationReport: { outcome: 'passed' }, createdBy: Number(manager.userId),
    inputSnapshot: { problemId, promotionJobId: capture.jobId, testSet: { slot: 'EVOLVING', graphHash: capture.graphHash, fencingToken: capture.fencingToken, judgeConfigHash: configHash }, programs: captured.programs, checker: { kind: 'default', hash: checkerHash, asset: null } },
  } })
  await prisma.testSetQualitySnapshot.create({ data: {
    problemId, slot: 'EVOLVING', graphHash: capture.graphHash, corpusRevisionId: corpus.id, evaluationJobId: evaluation.id, qualityRuleVersion: 'e2e-fixed-evidence', inputHash,
    correctnessScore: 100, discriminationScore: 100, coverageScore: 100, diversityScore: 100, subtaskQualityScore: 100, stabilityScore: 100, overallScore: 100, confidenceScore: 100, confidenceLevel: 'HIGH', maturityLevel: 'VALIDATED', qualityStatus: 'READY',
    evidence: { gates: { validatorReady: true, standardReady: true, checkerReady: true, acceptedReplayPassed: true } },
  } })
  await panel.getByRole('button', { name: '刷新状态', exact: true }).click()
  const apply = panel.getByRole('button', { name: '更新正式数据', exact: true })
  await expect(apply).toBeEnabled()
  const stable = await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId, slot: 'STABLE' } } })
  const reader = await acquireTestSetReader({ problemId, slot: 'STABLE', ownerType: 'CONTEST_PROBLEM', ownerId: crypto.randomUUID() })
  try {
    await apply.click()
    const responsePromise = page.waitForResponse(response => response.url().endsWith(`/test-set-promotion-jobs/${capture.jobId}/complete`) && response.request().method() === 'POST')
    await page.getByRole('button', { name: '确认更新', exact: true }).click()
    const response = await responsePromise
    expect(response.status(), await response.text()).toBe(200)
    expect((await response.json()).data.status).toBe('DRAINING')
    await expect(panel.getByRole('status')).toContainText('当前正式数据尚未改变')
    expect((await prisma.problemTestSetSlot.findUniqueOrThrow({ where: { problemId_slot: { problemId, slot: 'STABLE' } } })).fencingToken).toBe(stable.fencingToken)
    await expect(apply).toBeDisabled()
    await releaseTestSetReader(reader.reader.id)
    await reconcilePromotionWriters()
    await panel.getByRole('button', { name: '刷新状态', exact: true }).click()
    await expect(panel).toContainText('正式数据已生效')
    expect(await prisma.problemTestSetWriter.count({ where: { problemId, sourceType: 'promotion', sourceId: capture.jobId } })).toBe(1)
    await page.reload()
    await page.getByRole('button', { name: '评测数据', exact: true }).click()
    await panel.getByLabel('选择数据更新任务').selectOption(capture.jobId)
    await expect(panel).toContainText('正式数据已生效')
    await expect(apply).toBeDisabled()
    await page.screenshot({ path: testInfo.outputPath('promotion-real-writer.png'), fullPage: true })
    expect(errors).toEqual([])
  } finally {
    await releaseTestSetReader(reader.reader.id)
    await context.close()
  }
})
