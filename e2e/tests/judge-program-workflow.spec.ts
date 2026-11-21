import { expect, test } from '@playwright/test'
import crypto from 'node:crypto'
import { sessionCookie, loginAs } from '../fixtures/api'
import { accounts } from '../fixtures/auth'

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

test('评测程序编辑器按语言显示示例、识别上传文件并提示未知子任务 @compact', async ({ browser, request }) => {
  const manager = await loginAs(request, 'platformAdmin')
  const headers = sessionCookie(manager)
  const created = await request.post('/api/problems', {
    headers,
    data: {
      platform: 'carits',
      title: '评测程序编辑器专项',
      description: '验证模板载入、语言选择和验证样例。',
      timeLimit: 1000,
      memoryLimit: 256,
      status: 'draft',
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  const problemId = String((await created.json()).data.id)
  for (const [name, content] of [['1.in', '1\n0\n'], ['1.out', '0\n']]) {
    const uploaded = await request.post(`/api/problems/${problemId}/testdata`, {
      headers, multipart: { files: { name, mimeType: 'text/plain', buffer: Buffer.from(content) } },
    })
    expect(uploaded.status(), await uploaded.text()).toBe(200)
  }
  const initial = await request.get(`/api/problems/${problemId}/judge-config`, { headers })
  expect(initial.status(), await initial.text()).toBe(200)
  const basis = (await initial.json()).data
  const applied = await request.put(`/api/problems/${problemId}/judge-config`, {
    headers,
    data: {
      requestId: crypto.randomUUID(), expectedUpdatedAt: basis.updatedAt, expectedFencingToken: basis.expectedFencingToken ?? 0,
      problemType: 'default', timeLimit: 1000, memoryLimit: 256,
      config: { mode: 'oi', checker_type: 'default', subtasks: [{ id: 1, score: 100, type: 'min', cases: [{ input: '1.in', output: '1.out' }] }] },
    },
  })
  expect(applied.status(), await applied.text()).toBe(200)
  expect((await applied.json()).data.mutation.status).toBe('applied')

  const context = await browser.newContext({ storageState: accounts.platformAdmin.storageState })
  const page = await context.newPage()
  await page.goto(`/platform-admin/problems/${problemId}/manage?section=judge&focus=programs`)
  await expect(page.getByRole('button', { name: '生成与检查', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('技术详情', { exact: true }).locator('..')).not.toHaveAttribute('open')
  const editProgram = async (kind: string) => {
    const group = page.getByRole('region', { name: kind, exact: true })
    await group.getByRole('button', { name: '新增' + kind }).click()
    return group.getByRole('region', { name: kind + '编辑' })
  }
  const standard = await editProgram('标准答案程序')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(standard.getByRole('button', { name: '查看示例' })).toHaveCount(0)
  await expect(standard.getByLabel('程序类型')).toHaveCount(0)
  const standardLanguage = standard.getByLabel('语言', { exact: true })
  expect(await standardLanguage.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value)))
    .toEqual(['c', 'c11', 'cpp', 'cpp11', 'cpp14', 'cpp17', 'cpp20', 'python3'])
  await standard.getByLabel('上传程序文件').setInputFiles({ name: 'std.py', mimeType: 'text/plain', buffer: Buffer.from('print(int(input()))\n') })
  await expect(standardLanguage).toHaveValue('python3')
  await expect(standard.getByRole('button', { name: '保存并编译' })).toBeEnabled()
  await page.getByRole('button', { name: '数据与样例', exact: true }).click()
  await expect(standard).toBeHidden()
  await page.getByRole('button', { name: '生成与检查', exact: true }).click()
  await expect(standard.getByRole('textbox', { name: '程序源码' })).toContainText('print(int(input()))')
  const validator = await editProgram('输入检查程序')
  await expect(standard).toBeHidden()
  const validatorLanguage = validator.getByLabel('语言', { exact: true })
  await expect(validatorLanguage).toHaveValue('cpp17')
  await validatorLanguage.selectOption('python3')
  await validator.getByRole('textbox', { name: '程序源码' }).fill('raise SystemExit(0)')
  await expect(validator.getByRole('button', { name: '保存并编译' })).toBeEnabled()
  await validator.getByRole('button', { name: '取消编辑' }).click()
  await validator.getByRole('button', { name: '确认', exact: true }).click()

  await page.getByRole('button', { name: '继续编辑标准答案程序' }).click()
  await expect(standard.getByRole('textbox', { name: '程序源码' })).toContainText('print(int(input()))')
  await standard.getByRole('button', { name: '取消编辑' }).click()
  await standard.getByRole('button', { name: '确认', exact: true }).click()

  const classifier = await editProgram('子任务判定程序')
  const language = classifier.getByLabel('语言', { exact: true })
  const editor = classifier.getByRole('textbox', { name: '程序源码' })
  await language.selectOption('cpp17')
  await classifier.getByRole('button', { name: '查看示例', exact: true }).click()
  const example = classifier.getByRole('region', { name: '程序示例' })
  await expect(example.locator('pre').first()).toContainText('subtasks')
  await example.getByRole('button', { name: '载入示例' }).click()
  await expect(editor).toContainText('subtasks')
  await expect(classifier.getByText(/以下子任务不属于当前题目：2, 3/)).toBeVisible()
  await classifier.getByText('验证样例（3）', { exact: true }).click()
  await expect(classifier.getByText('当前子任务 1（100 分）', { exact: true })).toBeVisible()
  await expect(classifier.getByText('模板示例', { exact: true })).toHaveCount(3)
  await language.selectOption('cpp14')
  await expect(editor).toContainText('subtasks')
  await classifier.getByRole('button', { name: '取消编辑' }).click()
  await classifier.getByRole('button', { name: '确认', exact: true }).click()

  const generator = await editProgram('数据生成程序')
  const generatorLanguage = generator.getByLabel('语言', { exact: true })
  await expect(generatorLanguage).toHaveValue('python3')
  await generatorLanguage.selectOption('cpp17')
  await generator.getByLabel('上传程序文件').setInputFiles({ name: 'generator.py', mimeType: 'text/plain', buffer: Buffer.from('print(1)\n') })
  await expect(generatorLanguage).toHaveValue('python3')
  await expect(generator.getByRole('textbox', { name: '程序源码' })).toContainText('print(1)')
  await expect(generator.getByRole('button', { name: '保存并编译' })).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await context.close()
})
