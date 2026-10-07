import { expect, test } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()
const base = '/api/problems/' + ids.problem
const zh = { id: 'reading-zh', name: '官方中文', language: 'zh', format: 'markdown', visibility: 'public', isOfficial: true, content: '# 中文题面\n\n中文正文', fileUrl: null }
const en = { ...zh, id: 'reading-en', name: 'Official English', language: 'en', content: '# English statement\n\nEnglish content' }

test.use({ storageState: accounts.platformAdmin.storageState })

for (const width of [1440, 390]) {
  test(`可见题面唯一驱动 AI，晚到响应不改目标 ${width}px @smoke`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const personal = { ...en, id: 'reading-mine', name: '我的题面', isOfficial: false, isMine: true, content: undefined }
    const publicVersion = { ...personal, id: 'reading-public', name: '公开题面', isMine: false, content: '# 公开正文' }
    const description = { ...zh, id: 'description', name: '正文版本', content: '# 正文兜底' }
    const pdf = { ...zh, id: 'reading-pdf', name: '官方 PDF', format: 'pdf', content: null, fileUrl: '/reading.pdf' }
    let formatted = false
    let releasePersonal: () => void = () => {}
    let personalReads = 0
    const delayed = new Promise<void>(resolve => { releasePersonal = resolve })
    const requests: Array<{ action: string; statementId: string; targetLang?: string }> = []

    await page.route('**' + base, async route => {
      const response = await route.fetch()
      const body = await response.json()
      body.data = { ...body.data, title: '阅读回归', platform: 'codeforces', problemId: '1493B', ojBindings: null,
        statements: [zh, en, pdf].map(item => ({ ...item, isVisible: true })),
      }
      await route.fulfill({ response, json: body })
    })
    await page.route('**' + base + '/statement-versions?*', route => route.fulfill({ json: {
      success: true, data: {
        official: [zh, { ...en, content: formatted ? '# English formatted' : en.content }, pdf, description],
        mine: [personal], public: [publicVersion], publicPagination: { page: 1, pageSize: 10, total: 1 },
      },
    } }))
    await page.route('**' + base + '/statement-versions/' + personal.id, async route => {
      if (++personalReads === 1) await delayed
      await route.fulfill({ json: { success: true, data: { ...personal, content: '# 我的正文' } } })
    })
    await page.route('**' + base + '/statement-versions/' + pdf.id + '/file', route =>
      route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF' }))
    await page.route('**' + base + '/ai/usage', route => route.fulfill({ json: {
      success: true, data: { isAdmin: true, translations: { zh: false, en: false }, formattedStatementIds: [], markdownStatements: [] },
    } }))
    await page.route('**' + base + '/ai/format', route => {
      requests.push({ action: 'format', ...route.request().postDataJSON() })
      formatted = true
      return route.fulfill({ json: { success: true, data: { content: '# English formatted' } } })
    })
    await page.route('**' + base + '/ai/translate', route => {
      requests.push({ action: 'translate', ...route.request().postDataJSON() })
      return route.fulfill({ json: { success: true, data: { statementId: 'translated', content: '中文', sourceLang: 'en', targetLang: 'zh' } } })
    })

    const url = '/platform-admin/problems/' + ids.problem
    await page.goto(url + '?statementVersion=' + en.id)
    const chooser = page.getByRole('combobox', { name: '题面版本' })
    const content = page.getByTestId('problem-statement-content')
    const format = page.getByRole('button', { name: '✨ 格式化', exact: true })
    const translate = page.getByRole('button', { name: '翻译', exact: true })
    await expect(chooser).toHaveValue(en.id)
    await expect(content.getByRole('heading', { name: 'English statement' })).toBeVisible()
    await expect(format).toBeEnabled()
    const source = page.getByRole('link', { name: /^Codeforces 1493B$/i })
    await expect(source).toHaveAttribute('href', 'https://codeforces.com/problemset/problem/1493/B')
    const titleBox = (await page.getByRole('heading', { name: '阅读回归', exact: true }).boundingBox())!
    const sourceBox = (await source.boundingBox())!
    expect(sourceBox.x).toBeGreaterThan(titleBox.x + titleBox.width)
    expect(Math.abs(sourceBox.y + sourceBox.height - titleBox.y - titleBox.height)).toBeLessThanOrEqual(4)

    await format.click()
    await expect(content.getByRole('heading', { name: 'English formatted' })).toBeVisible()
    await expect(chooser).toHaveValue(en.id)
    expect(requests[0]).toEqual({ action: 'format', statementId: en.id })
    await translate.click()
    const dialog = page.getByRole('dialog', { name: 'AI 翻译' })
    await expect(dialog.getByRole('combobox')).toHaveValue('zh')
    await dialog.getByRole('button', { name: '确认翻译' }).click()
    await expect(dialog).toHaveCount(0)
    expect(requests[1]).toEqual({ action: 'translate', statementId: en.id, targetLang: 'zh' })

    await chooser.selectOption(personal.id)
    await expect.poll(() => personalReads).toBe(1)
    await chooser.selectOption(zh.id)
    releasePersonal()
    await expect(chooser).toHaveValue(zh.id)
    await expect(content.getByRole('heading', { name: '中文题面' })).toBeVisible()
    await expect(format).toBeEnabled()
    for (const id of [personal.id, publicVersion.id, description.id]) {
      await chooser.selectOption(id)
      await expect(chooser).toHaveValue(id)
      await expect(format).toBeDisabled()
      await expect(translate).toBeDisabled()
    }
    expect(requests).toHaveLength(2)
    await chooser.selectOption(pdf.id)
    await expect(content.locator('iframe')).toBeVisible()
    await expect(translate).toHaveCount(0)
    await chooser.selectOption(en.id)
    await expect(format).toBeEnabled()
    await expect(chooser).toHaveValue(en.id)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    await testInfo.attach('problem-reading-ai-' + width, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    await page.reload()
    await expect(chooser).toHaveValue(en.id)
    await expect(format).toBeEnabled()
    expect(errors).toEqual([])
  })
}

test('空题面没有选择器和 AI 目标，不影响提交和管理入口', async ({ page }) => {
  await page.route('**' + base + '/statement-versions?*', route => route.fulfill({ json: {
    success: true, data: { official: [], mine: [], public: [], publicPagination: { page: 1, pageSize: 10, total: 0 } },
  } }))
  await page.goto('/platform-admin/problems/' + ids.problem)
  await expect(page.getByTestId('problem-statement-content').getByText('暂无题面')).toBeVisible()
  await expect(page.getByRole('combobox', { name: '题面版本' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '翻译', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '提交代码', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '更多', exact: true }).click()
  await page.getByRole('menuitem', { name: '管理题面', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '管理题面' })).toBeVisible()
})
