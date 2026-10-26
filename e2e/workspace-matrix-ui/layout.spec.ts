import { expect, test } from '@playwright/test'
import { assignment, organization, progress } from './fixtures'
const widths = [1440, 1280, 1100, 800, 390]
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    let data: unknown
    if (url.pathname === '/api/workspaces') data = { workspaces: [organization, { type: 'personal', availableModules: ['overview'] }] }
    else if (url.pathname.endsWith('/workspace')) data = { assignment, canManage: true, managerProgress: null }
    else if (url.pathname.endsWith('/submission-activity')) data = { pending: 0, awaitingProjection: 0, version: 'a'.repeat(64) }
    else if (url.pathname.endsWith('/progress')) data = progress(url.searchParams.get('problemId') || '')
    else throw new Error('未登记的模拟请求：' + url.pathname)
    return route.fulfill({ json: { success: true, data } })
  })
})
async function font(page: import('@playwright/test').Page) {
  if (process.env.WORKSPACE_MATRIX_FONT) {
    await page.addStyleTag({ content: '@font-face{font-family:FixtureChinese;src:url(/fixture-font)}body,input,select,button{font-family:FixtureChinese,sans-serif!important}' })
    await page.evaluate(() => document.fonts.load('16px FixtureChinese'))
  }
}
test('工作区展示真实组织与个人头像与键盘进入', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/identity'); await font(page)
    const card = page.getByRole('button', { name: /第一中学/ })
    const personal = page.getByRole('button', { name: /个人空间/ })
    await expect(card.locator('img')).toHaveAttribute('src', '/fixture/organization.svg')
    await expect(personal.locator('img')).toHaveAttribute('src', '/fixture/personal.svg')
    await expect(card.locator('img')).toHaveJSProperty('naturalWidth', 64)
    expect(await page.getByAltText('Carits 平台').evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if ([1440, 800, 390].includes(width)) await page.screenshot({ path: test.info().outputPath(info.project.name + '-identity-' + width + '.png') })
  }
  await page.getByRole('button', { name: /第一中学/ }).focus(); await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/org\/42\/overview$/)
  expect(errors).toEqual([])
})
test('批改矩阵固定身份列、无竖排姓名、窄屏内部滚动及原批改入口', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message))
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 }); await page.goto('/org/42/homeworks/71'); await font(page)
    const region = page.getByRole('region', { name: '学生题目批改矩阵，可横向滚动' })
    const row = region.getByRole('row').filter({ has: page.getByText('@student0', { exact: true }) })
    await expect(row).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    for (const name of ['搜索学生', '题目', '进度状态']) await expect(page.getByLabel(name, { exact: true })).toBeVisible()
    const check = row.getByRole('checkbox', { name: '选择 周同学' })
    await check.check(); await expect(page.getByText('已选 1 人', { exact: false })).toBeVisible()
    const before = await row.getByText('周同学', { exact: true }).boundingBox()
    const viewport = await region.boundingBox()
    if (width === 390) expect(viewport!.x + viewport!.width - before!.x - before!.width).toBeGreaterThan(110)
    await region.evaluate(element => { element.scrollLeft = 420 })
    const after = await row.getByText('周同学', { exact: true }).boundingBox()
    expect(Math.abs(before!.x - after!.x)).toBeLessThan(2)
    expect(await check.evaluate(element => {
      const label = (element as HTMLInputElement).labels![0], span = label.querySelector('span')!
      return getComputedStyle(span).clipPath === 'inset(50%)'
    })).toBe(true)
    await region.evaluate(element => { element.scrollLeft = 0 })
    if ([1440, 800, 390].includes(width)) await page.screenshot({ path: test.info().outputPath(info.project.name + '-matrix-' + width + '.png'), fullPage: true })
    await page.getByLabel('题目', { exact: true }).selectOption('31')
    await expect(page.getByText('已选 0 人', { exact: false })).toBeVisible()
    await row.getByRole('button', { name: '周同学，1004，未开始' }).focus(); await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('button', { name: '关闭', exact: true }).last().click()
    await expect(page.getByRole('dialog')).not.toBeVisible()
  }
  expect(errors).toEqual([])
})
