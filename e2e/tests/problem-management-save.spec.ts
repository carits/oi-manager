import { expect, test } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()
const base = `/api/problems/${ids.problem}`

for (const width of [1920, 1440, 1280, 390]) {
  test(`管理五分区显示真实内容并保持顺序 ${width}px @smoke`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const errors: string[] = []
    const serverErrors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('response', response => { if (response.url().includes('/api/') && response.status() >= 500) serverErrors.push(`${response.status()} ${response.url()}`) })
    await page.goto(`/platform-admin/problems/${ids.problem}/manage`)
    const labels = ['题目内容', '评测配置', '测试数据', '数据贡献', '检查与发布']
    const navigation = page.getByRole('button', { name: /^(题目内容|评测配置|测试数据|数据贡献|检查与发布)$/ })
    await expect(navigation).toHaveText(labels)
    await expect(page.getByRole('button', { name: '保存题目内容', exact: true })).toBeVisible()
    for (const label of labels.slice(1)) {
      await page.getByRole('button', { name: label, exact: true }).click()
      await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-current', 'page')
      if (label === '评测配置') await expect(page.getByRole('button', { name: '保存评测配置', exact: true })).toBeVisible()
      if (label === '数据贡献') await expect(page.getByRole('region', { name: '反例贡献设置', exact: true })).toBeVisible()
      if (label === '检查与发布') await expect(page.getByRole('region', { name: '本地评测就绪检查', exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`manage-${label}-${width}.png`), fullPage: true })
    }
    await page.getByRole('button', { name: '题目内容', exact: true }).click()
    await expect(page.getByRole('button', { name: '保存题目内容', exact: true })).toBeVisible()
    expect(errors).toEqual([])
    expect(serverErrors).toEqual([])
  })
}
test.use({ storageState: accounts.platformAdmin.storageState })

for (const width of [1440, 390]) {
  test(`题目管理保留草稿且应用失败不离开 ${width}px @smoke`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const contentWrites: unknown[] = []
    await page.route('**' + base, async route => {
      if (route.request().method() === 'PUT') {
        contentWrites.push(route.request().postDataJSON())
        return route.fulfill({ status: 409, json: { success: false, code: 'PROBLEM_STALE', message: '题目已被修改，当前草稿已保留' } })
      }
      const response = await route.fetch()
      const body = await response.json()
      body.data.statements = [{ id: 'manage-statement', type: 'statement', format: 'markdown', language: 'zh', content: '# 原题面', fileUrl: null, isVisible: true }]
      await route.fulfill({ response, json: body })
    })
    await page.route('**' + base + '/judge-config', async route => {
      if (route.request().method() === 'PUT') return route.fulfill({ status: 409, json: { success: false, code: 'TEST_SET_SLOT_STALE', message: '评测配置已变化，当前修改已保留' } })
      await route.fulfill({ json: { success: true, data: { updatedAt: '2026-10-07T00:00:00.000Z', expectedFencingToken: 1, problemType: 'default', timeLimit: 1000, memoryLimit: 256, config: { mode: 'acm', type: 'default' } } } })
    })
    await page.goto(`/platform-admin/problems/${ids.problem}/edit?new=1`)
    const statement = page.getByPlaceholder('请输入题面内容（支持 Markdown 和 LaTeX）')
    await statement.fill('# 本页未保存的题面')
    await page.waitForTimeout(1100)
    expect(contentWrites).toHaveLength(0)
    await page.getByRole('button', { name: '评测配置', exact: true }).click()
    const time = page.locator('input[type=number]').filter({ visible: true }).first()
    await expect(time).toHaveValue('1000')
    await time.fill('2300')
    await page.getByRole('button', { name: '题目内容', exact: true }).click()
    await expect(statement).toHaveValue('# 本页未保存的题面')
    await page.getByRole('button', { name: '评测配置', exact: true }).click()
    await expect(time).toHaveValue('2300')
    await page.getByRole('button', { name: '保存评测配置', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: '评测配置已变化' }).first()).toBeVisible()
    await expect(time).toHaveValue('2300')
    expect(page.url()).toContain('/manage?')
    await page.getByRole('button', { name: '题目内容', exact: true }).click()
    await page.getByRole('button', { name: '保存题目内容', exact: true }).click()
    await expect(page.getByRole('main').getByRole('alert').filter({ hasText: '题目已被其他管理员修改' })).toBeVisible()
    await expect(statement).toHaveValue('# 本页未保存的题面')
    expect(contentWrites).toHaveLength(1)
    expect(contentWrites[0]).not.toHaveProperty('timeLimit')
    expect(contentWrites[0]).not.toHaveProperty('memoryLimit')
    await page.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText('未保存')
    await page.getByRole('button', { name: '继续编辑', exact: true }).click()
    await expect(statement).toHaveValue('# 本页未保存的题面')
    expect(errors).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`manage-save-${width}.png`), fullPage: true })
  })
}

test('配置生效不能将别人已修改的内容版本套给旧草稿', async ({ page }) => {
  let changed = false
  let originalVersion = ''
  let submittedVersion = ''
  await page.route('**' + base, async route => {
    if (route.request().method() === 'PUT') {
      submittedVersion = route.request().postDataJSON().expectedUpdatedAt
      return route.fulfill({ status: 409, json: { success: false, code: 'PROBLEM_STALE', message: '冲突' } })
    }
    const response = await route.fetch()
    const body = await response.json()
    originalVersion ||= body.data.updatedAt
    body.data.statements = [{ id: 'manage-statement', format: 'markdown', language: 'zh', content: '# 原题面', fileUrl: null, isVisible: true }]
    if (changed) { body.data.title = '另一管理员的标题'; body.data.updatedAt = '2026-10-07T01:00:00.000Z' }
    return route.fulfill({ response, json: body })
  })
  await page.route('**' + base + '/judge-config', route => {
    if (route.request().method() === 'PUT') {
      changed = true
      return route.fulfill({ json: { success: true, data: { id: ids.problem, updatedAt: '2026-10-07T01:00:00.000Z', problemType: 'default', timeLimit: 2300, memoryLimit: 256, mutation: { status: 'applied', operationId: 'applied-operation', expectedFencingToken: 2, message: '评测配置已生效' } } } })
    }
    return route.fulfill({ json: { success: true, data: { updatedAt: '2026-10-07T00:00:00.000Z', expectedFencingToken: 1, problemType: 'default', timeLimit: 1000, memoryLimit: 256, config: { mode: 'acm', type: 'default' } } } })
  })
  await page.goto(`/platform-admin/problems/${ids.problem}/edit`)
  const statement = page.getByPlaceholder('请输入题面内容（支持 Markdown 和 LaTeX）')
  await statement.fill('# 我的未保存题面')
  await page.getByRole('button', { name: '评测配置', exact: true }).click()
  await page.locator('input[type=number]').filter({ visible: true }).first().fill('2300')
  await page.getByRole('button', { name: '保存评测配置', exact: true }).click()
  await expect(page.getByRole('alert').filter({ hasText: '其他管理员修改' })).toBeVisible()
  await page.getByRole('button', { name: '题目内容', exact: true }).click()
  await expect(statement).toHaveValue('# 我的未保存题面')
  await page.getByRole('button', { name: '保存题目内容', exact: true }).click()
  await expect.poll(() => submittedVersion).toBe(originalVersion)
  await expect(statement).toHaveValue('# 我的未保存题面')
})

test('排队配置以持久任务核对，不冒充生效或重复应用', async ({ page }) => {
  let applied = false
  let writes = 0
  const date = '2026-10-07T00:00:00.000Z'
  await page.route('**' + base + '/judge-config', route => {
    if (route.request().method() === 'PUT') {
      writes++
      return route.fulfill({ json: { success: true, data: { id: ids.problem, updatedAt: date, problemType: 'default', timeLimit: 1000, memoryLimit: 256, mutation: { status: 'queued', operationId: 'queued-operation', expectedFencingToken: 1, message: '评测配置更新已排队，尚未生效' } } } })
    }
    return route.fulfill({ json: { success: true, data: { updatedAt: date, expectedFencingToken: applied ? 2 : 1, problemType: 'default', timeLimit: applied ? 2300 : 1000, memoryLimit: 256, config: { mode: 'acm', type: 'default' } } } })
  })
  await page.route('**' + base + '/test-set-writers/queued-operation', route => {
    applied = true
    return route.fulfill({ json: { success: true, data: { id: 'queued-operation', problemId: ids.problem, slot: 'STABLE', sourceType: 'admin_edit', status: 'SUCCEEDED', requestedAt: date, startedAt: date, finishedAt: date, errorCode: null, errorMessage: null } } })
  })
  await page.goto(`/platform-admin/problems/${ids.problem}/edit?tab=judge_settings`)
  const time = page.locator('input[type=number]').filter({ visible: true }).first()
  await expect(time).toHaveValue('1000')
  await time.fill('2300')
  const save = page.getByRole('button', { name: '保存评测配置', exact: true })
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: '尚未生效' }).first()).toBeVisible()
  await expect(save).toBeDisabled()
  expect(writes).toBe(1)
  await page.getByRole('button', { name: '查看更新状态', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '评测配置已生效' }).first()).toBeVisible()
  await expect(save).toBeEnabled()
  await expect(time).toHaveValue('2300')
  expect(writes).toBe(1)
})
