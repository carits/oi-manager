import { expect, test, type Page } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()
const official = {
  id: 'official-reading-zh', name: '官方中文', language: 'zh', format: 'markdown',
  visibility: 'public', isOfficial: true,
  content: '# 题目描述\n\n读取两个整数并输出它们的和。\n\n## 输入格式\n\n一行两个整数。\n\n## 输出格式\n\n输出 $a+b$。\n\n~~~text\n1 2\n~~~\n\n## 样例解释\n\n输入为 1 和 2，结果为 3。',
  fileUrl: null,
}

async function manage(page: Page) {
  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('menuitem', { name: '管理题面', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '管理题面', exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}

function pdfFixture() {
  const stream = 'BT /F1 16 Tf 30 100 Td (Reading sample) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ]
  let text = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(text)
    text += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const xref = Buffer.byteLength(text)
  text += `xref\n0 6\n0000000000 65535 f \n${offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(text)
}

test.use({ storageState: accounts.personalStudent.storageState })

for (const width of [1920, 1440, 390]) {
  test(`单题面直接阅读并保留管理与提交入口 ${width}px @smoke`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route(`**/api/problems/${ids.problem}/statement-versions?*`, route => route.fulfill({ json: {
      success: true, data: { official: [official], mine: [], public: [], publicPagination: { page: 1, pageSize: 10, total: 0 } },
    } }))
    await page.goto(`/personal/problems/${ids.problem}`)
    const workspace = page.getByTestId('problem-statement-workspace')
    const content = page.getByTestId('problem-statement-content')
    await expect(content.getByRole('heading', { name: '题目描述', exact: true })).toBeVisible()
    const chooser = workspace.getByRole('combobox', { name: '题面版本' })
    await expect(chooser).toHaveCount(0)
    await expect(workspace.locator('aside')).toHaveCount(0)
    await expect(workspace.getByText('我的题面', { exact: true })).toHaveCount(0)
    await expect(workspace.getByText('暂无', { exact: true })).toHaveCount(0)
    await expect(workspace.getByRole('button', { name: '+ 创建', exact: true })).toHaveCount(0)
    await expect(content.locator('.katex')).toBeVisible()
    const sizes = await content.locator('.markdown-content').locator('..').evaluate(element => ({
      width: element.getBoundingClientRect().width,
      maxWidth: getComputedStyle(element).maxWidth,
      padding: getComputedStyle(element).padding,
    }))
    await expect(workspace.getByTestId('problem-reading-surface')).toBeVisible()
    expect(sizes.maxWidth).toBe('1050px')
    expect(sizes.width).toBeLessThanOrEqual(1050)
    expect(sizes.padding).toBe('20px 24px')
    const submit = page.getByRole('button', { name: '提交代码', exact: true })
    await expect(submit).toBeVisible()
    const rail = submit.locator('..').locator('..')
    const railBox = (await rail.boundingBox())!
    if (width >= 1440) {
      expect(Math.round(railBox.width)).toBe(180)
      expect(sizes.width).toBeGreaterThan(800)
    } else {
      const contentBox = (await content.boundingBox())!
      expect(sizes.width).toBeGreaterThan(300)
      expect(railBox.y).toBeGreaterThanOrEqual(contentBox.y + contentBox.height)
      expect(Math.abs(railBox.width - contentBox.width)).toBeLessThanOrEqual(2)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await testInfo.attach(`problem-reading-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    const dialog = await manage(page)
    await expect(dialog.getByText('我的题面', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '关闭对话框' }).click()
    await submit.click()
    await expect(page.getByRole('dialog', { name: /^提交代码 ·/ })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '提交源码' })).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('多题面可切换 Markdown、PDF 与深链接，管理不常驻 @smoke', async ({ page }) => {
  const alternate = { ...official, id: 'official-reading-en', name: 'Official English', language: 'en', content: '# English statement\n\nAdd two integers.' }
  const pdf = { ...official, id: 'official-reading-pdf', name: '官方 PDF', format: 'pdf', content: null, fileUrl: '/reader-sample.pdf' }
  await page.route(`**/api/problems/${ids.problem}/statement-versions?*`, route => route.fulfill({ json: {
    success: true, data: { official: [official, alternate, pdf], mine: [], public: [], publicPagination: { page: 1, pageSize: 10, total: 0 } },
  } }))
  let pdfReads = 0
  await page.route(`**/api/problems/${ids.problem}/statement-versions/${pdf.id}/file`, route => {
    pdfReads++
    return route.fulfill({ contentType: 'application/pdf', body: pdfFixture() })
  })
  await page.goto(`/personal/problems/${ids.problem}`)
  const chooser = page.getByRole('combobox', { name: '题面版本', exact: true })
  await expect(chooser).toBeVisible()
  const box = await chooser.boundingBox()
  expect(Math.round(box!.width)).toBe(140)
  expect(Math.round(box!.height)).toBe(32)
  const surface = (await page.getByTestId('problem-reading-surface').boundingBox())!
  expect(box!.x - surface.x).toBeLessThanOrEqual(18)
  await chooser.selectOption(alternate.id)
  await expect(page.getByRole('heading', { name: 'English statement' })).toBeVisible()
  await expect(page).toHaveURL(new RegExp('statementVersion=' + alternate.id))
  await page.reload()
  await expect(chooser).toHaveValue(alternate.id)
  await expect(page.getByRole('heading', { name: 'English statement' })).toBeVisible()
  await chooser.selectOption(pdf.id)
  await expect(page.getByTitle('官方 PDF', { exact: true })).toBeVisible()
  await expect.poll(() => pdfReads).toBeGreaterThan(0)
  await chooser.selectOption(official.id)
  await expect(page.getByRole('heading', { name: '题目描述', exact: true })).toBeVisible()
  await page.evaluate(id => {
    const url = new URL(location.href)
    url.searchParams.set('statementVersion', id)
    history.pushState(null, '', url)
  }, alternate.id)
  await expect(chooser).toHaveValue(alternate.id)
  await expect(page.getByRole('heading', { name: 'English statement' })).toBeVisible()
  await page.goBack()
  await expect(chooser).toHaveValue(official.id)
  await expect(page.getByRole('heading', { name: '题目描述', exact: true })).toBeVisible()
  const dialog = await manage(page)
  await dialog.getByRole('button', { name: '+ 创建', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '创建题面版本', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(1)
})

test('个人题面真实创建、编辑、改名、公开私有与删除仍可用', async ({ page }) => {
  const name = `阅读回归-${Date.now()}`
  await page.goto(`/personal/problems/${ids.problem}`)
  let dialog = await manage(page)
  await dialog.getByRole('button', { name: '+ 创建', exact: true }).click()
  const create = page.getByRole('dialog', { name: '创建题面版本', exact: true })
  await create.getByLabel('题面名称 *', { exact: true }).fill(name)
  const response = page.waitForResponse(res => new URL(res.url()).pathname === `/api/problems/${ids.problem}/statement-versions` && res.request().method() === 'POST')
  await create.getByRole('button', { name: '创建并编辑', exact: true }).click()
  const created = await response
  expect(created.ok()).toBe(true)
  const versionId = (await created.json()).data.id
  try {
    const content = page.getByTestId('problem-statement-content')
    await content.getByRole('textbox').fill('# 我的题面\n\n保留题面编辑能力。')
    await content.getByRole('button', { name: '保存', exact: true }).click()
    await expect(content.getByRole('textbox')).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: '题面版本' })).toHaveValue(versionId)
    await expect(content.getByRole('heading', { name: '我的题面', exact: true })).toBeVisible()
    dialog = await manage(page)
    page.once('dialog', prompt => prompt.accept(name + '-改名'))
    await dialog.getByRole('button', { name: '重命名', exact: true }).click()
    await expect(page.getByRole('combobox', { name: '题面版本' }).locator('option:checked')).toHaveText(name + '-改名')
    await dialog.getByRole('button', { name: '设为公开', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '设为私有', exact: true })).toBeVisible()
    const other = await page.context().browser()!.newContext({ storageState: accounts.campusStudent.storageState, baseURL: 'http://127.0.0.1:3100' })
    try {
      expect((await other.request.get(`/api/problems/${ids.problem}/statement-versions/${versionId}`)).ok()).toBe(true)
      await dialog.getByRole('button', { name: '设为私有', exact: true }).click()
      await expect(dialog.getByRole('button', { name: '设为公开', exact: true })).toBeVisible()
      expect((await other.request.get(`/api/problems/${ids.problem}/statement-versions/${versionId}`)).status()).toBe(404)
    } finally { await other.close() }
    page.once('dialog', confirmation => confirmation.accept())
    await dialog.getByRole('button', { name: '删除', exact: true }).click()
    await expect(dialog.getByText(name + '-改名', { exact: true })).toHaveCount(0)
    expect((await page.request.get(`/api/problems/${ids.problem}/statement-versions/${versionId}`)).status()).toBe(404)
  } finally {
    await page.request.delete(`/api/problems/${ids.problem}/statement-versions/${versionId}`)
  }
})
