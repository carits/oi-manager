import { expect, test } from '@playwright/test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { sessionCookie, loginAs } from '../fixtures/api'
import { accounts } from '../fixtures/auth'
import { ensureInitialTestSetSlots, transitionJudgeMode } from '../../apps/server/src/modules/problem/problem.testset-slot.service'
import { prisma } from '../../apps/server/src/prisma'

for (const mode of ['acm', 'oi'] as const) {
  test(`全新 ${mode} 题从 API 首次配置后在管理页显示实际就绪`, async ({ browser, request }, testInfo) => {
    const manager = await loginAs(request, 'platformAdmin')
    const headers = sessionCookie(manager)
    const created = await request.post('/api/problems', { headers, data: { platform: 'carits', title: `首次配置 ${mode}`, status: 'draft', statements: [], solutions: [] } })
    expect(created.status(), await created.text()).toBe(201)
    const problemId = (await created.json()).data.id as string
    const pairs = Array.from({ length: mode === 'oi' ? 3 : 1 }, (_, index) => ({ input: `${index + 1}.in`, output: `${index + 1}.out` }))
    for (const [index, pair] of pairs.entries()) {
      for (const name of [pair.input, pair.output]) {
        const uploaded = await request.post(`/api/problems/${problemId}/testdata`, { headers, multipart: { files: { name, mimeType: 'text/plain', buffer: Buffer.from(`${index + 1}\n`) } } })
        expect(uploaded.status(), await uploaded.text()).toBe(200)
      }
    }
    const initial = await request.get(`/api/problems/${problemId}/judge-config`, { headers })
    expect(initial.status(), await initial.text()).toBe(200)
    const basis = (await initial.json()).data
    expect(basis.expectedFencingToken).toBeNull()
    const config = mode === 'oi' ? { mode, checker_type: 'default', subtasks: [{ id: 1, score: 100, type: 'min', cases: pairs }] } : { mode, checker_type: 'default', cases: pairs }
    const applied = await request.put(`/api/problems/${problemId}/judge-config`, { headers, data: { requestId: crypto.randomUUID(), expectedUpdatedAt: basis.updatedAt, expectedFencingToken: 0, problemType: 'default', timeLimit: 1000, memoryLimit: 256, config } })
    expect(applied.status(), await applied.text()).toBe(200)
    expect((await applied.json()).data.mutation.status).toBe('applied')
    const context = await browser.newContext({ storageState: accounts.platformAdmin.storageState })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`/platform-admin/problems/${problemId}/manage?section=publish`)
    await expect(page.getByRole('region', { name: '本地评测就绪检查' })).toContainText('当前配置和文件已具备本地评测条件')
    await page.screenshot({ path: testInfo.outputPath(`initial-${mode}.png`), fullPage: true })
    expect(errors).toEqual([])
    await context.close()
  })
}

test('judge program workspace exposes complete templates and blocks unknown Classifier subtasks @compact', async ({ browser, request }) => {
  const manager = await loginAs(request, 'platformAdmin')
  const headers = sessionCookie(manager)
  const created = await request.post('/api/problems', {
    headers,
    data: {
      platform: 'carits',
      title: 'E2E Judge Program Template Gallery',
      description: 'Template gallery and Classifier fixture workflow.',
      timeLimit: 1000,
      memoryLimit: 256,
      status: 'draft',
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  const problemId = String((await created.json()).data.id)
  const testdataDir = path.join(process.env.TESTDATA_DIR!, problemId)
  await fs.promises.mkdir(testdataDir, { recursive: true })
  for (const [filename, content] of [['1.in', '1\n0\n'], ['1.out', '0\n']] as const) {
    const body = Buffer.from(content)
    await fs.promises.writeFile(path.join(testdataDir, filename), body)
    await prisma.testdataFile.create({ data: {
      id: crypto.randomUUID(), problemId, filename, size: body.length,
      md5: crypto.createHash('md5').update(body).digest('hex'),
      sha256: crypto.createHash('sha256').update(body).digest('hex'),
    } })
  }
  await prisma.problem.update({
    where: { id: problemId },
    data: { judgeConfig: 'mode: acm\ntime_limit: 1000\nmemory_limit: 262144\nchecker_type: default\ncases:\n  - input: 1.in\n    output: 1.out\n' },
  })
  const initialSlots = await ensureInitialTestSetSlots(problemId, manager.userId)
  const stable = initialSlots.find(item => item.slot === 'STABLE')
  expect(stable).toBeTruthy()
  await transitionJudgeMode({
    problemId,
    targetMode: 'oi',
    slot: 'STABLE',
    expectedFencingToken: stable!.fencingToken,
    updatedBy: manager.userId,
  })

  const context = await browser.newContext({ storageState: accounts.platformAdmin.storageState })
  const page = await context.newPage()
  await page.goto(`/platform-admin/problems/${problemId}/manage?section=judge`)
  await page.getByRole('button', { name: '新增评测程序', exact: true }).click()
  const wizard = page.getByRole('dialog', { name: '新增评测程序' })
  await expect(wizard).toBeVisible()
  for (const label of ['标准答案程序', '输入检查程序', '子任务判定程序', '数据生成程序']) {
    await expect(wizard.getByRole('button', { name: new RegExp(label) })).toBeVisible()
  }
  await wizard.getByRole('button', { name: /子任务判定程序/ }).click()
  await wizard.getByRole('button', { name: /下一步/ }).click()
  await expect(wizard.getByRole('heading', { name: '选择模板或空白开始' })).toBeVisible()
  const classifierCard = wizard.locator('article').filter({ hasText: /C\+\+17.*子任务/ }).first()
  await expect(classifierCard).toContainText('3 个验证样例')
  await classifierCard.getByRole('button', { name: '预览完整示例' }).click()
  await expect(wizard.getByRole('heading', { name: /完整示例/ })).toBeVisible()
  await expect(wizard.locator('pre').first()).toContainText('subtasks')
  await classifierCard.getByRole('button', { name: '使用此模板', exact: true }).click()
  await wizard.getByRole('button', { name: /下一步/ }).click()
  await expect(wizard.getByText('这是教学示例，必须按当前题目修改。')).toBeVisible()
  await expect(wizard.getByLabel('模板源码示例（可修改）')).toHaveValue(/subtasks/)
  await expect(wizard.getByText('当前题目子任务：1（100 分）', { exact: true })).toBeVisible()
  await expect(wizard.getByText('子任务 1（100 分）', { exact: true })).toBeVisible()
  await expect(wizard.getByText(/不存在的子任务：2, 3/)).toBeVisible()
  await wizard.getByRole('button', { name: /下一步/ }).click()
  await expect(wizard.getByText(/以下子任务不属于当前题目：2, 3/)).toBeVisible()
  await expect(wizard.getByText('模板示例')).toHaveCount(3)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await context.close()
})
