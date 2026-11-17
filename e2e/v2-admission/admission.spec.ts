import { expect, test } from '@playwright/test'

const item = { id: 'admission-one', sourceProblemId: 79, createdAt: '2026-11-17T00:00:00.000Z', status: 'NEEDS_WORK', revision: 7, requestReason: '原授权说明', reviewNote: '请补充作者许可', snapshot: { checks: [{ code: 'ASSETS_DELIVERED', passed: false, message: '资产尚未完成交付' }] }, sourceProblem: { id: 79, title: '较长的题目标题'.repeat(8), platform: 'carits', problemId: '1000' }, candidate: { problemId: 88, hasError: true }, evidence: { license: '作者已许可教学使用' } }

test('申请人读取失败可重试，补充失败保留输入，重交和撤回携带当前版本', async ({ page }) => {
  let failRead = true, failWrite = true, row = { ...item }
  const writes: Array<{ path: string; body: any }> = []
  await page.route('**/api/admissions**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (req.method() === 'GET') return route.fulfill({ status: failRead ? 503 : 200, json: failRead ? {} : { items: [row], total: 1 } })
    const body = req.postDataJSON(); writes.push({ path, body })
    if (failWrite) return route.fulfill({ status: 503, json: {} })
    row = { ...row, status: path.endsWith('/withdraw') ? 'WITHDRAWN' : 'SUBMITTED', revision: row.revision + 1 }
    return route.fulfill({ json: { ok: true, value: row } })
  })
  await page.goto('/applicant')
  await expect(page.getByRole('alert')).toContainText('服务暂时不可用')
  failRead = false
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('请补充作者许可')).toBeVisible()
  const notes = page.getByLabel('补充来源或授权说明')
  await notes.fill('作者书面许可已补齐')
  await page.getByRole('button', { name: '补充并重新提交' }).click()
  await expect(page.getByRole('alert')).toContainText('服务暂时不可用')
  await expect(notes).toHaveValue('作者书面许可已补齐')
  failWrite = false
  await page.getByRole('button', { name: '补充并重新提交' }).click()
  await expect(page.getByRole('heading', { name: '待审核 · v8' })).toBeVisible()
  await page.getByRole('button', { name: '撤回申请' }).click()
  await expect(page.getByRole('heading', { name: '已撤回 · v9' })).toBeVisible()
  expect(writes.map(write => write.body.expectedRevision)).toEqual([7, 7, 8])
  expect(writes[1].body.requestReason).toBe('作者书面许可已补齐')
  await expect(page.getByText('数据库内部错误不应显示')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('审核人能查看缺项、授权和独立候选，退回必须填写原因', async ({ page }) => {
  let row = { ...item, status: 'REVIEWING' }
  const writes: any[] = []
  await page.route('**/api/admissions**', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { items: [row], total: 1 } })
    const body = route.request().postDataJSON(); writes.push(body)
    row = { ...row, status: 'NEEDS_WORK', revision: 8 }
    return route.fulfill({ json: { ok: true, value: row } })
  })
  await page.goto('/admin')
  await page.getByText('申请说明与检查结果', { exact: true }).click()
  await expect(page.getByText('作者已许可教学使用')).toBeVisible()
  await expect(page.getByText('资产尚未完成交付')).toBeVisible()
  await expect(page.getByRole('link', { name: '准备独立候选题' })).toHaveAttribute('href', '/platform-admin/problems/88/manage')
  await page.getByRole('button', { name: '退回补充', exact: true }).click()
  await page.getByRole('button', { name: '提交审核意见' }).click()
  expect(writes).toHaveLength(0)
  await page.getByLabel('审核原因').fill('请补充可公开的版权授权')
  await page.getByRole('button', { name: '提交审核意见' }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ expectedRevision: 7, decision: 'request_changes', note: '请补充可公开的版权授权' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
