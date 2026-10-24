import { expect, test } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()
const school = '/org/' + ids.school

test.describe('管理列表响应式一致性 @smoke @compact', () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
    { width: 1100, height: 800 },
    { width: 800, height: 900 },
    { width: 390, height: 844 },
  ]) {
    test('学生管理和加入申请在 ' + viewport.width + ' 宽度不横向溢出', async ({ browser }) => {
      const context = await browser.newContext({ storageState: accounts.principal.storageState, viewport })
      const page = await context.newPage()
      await page.goto(school + '/management?tab=students', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('heading', { name: '学校管理', exact: true })).toBeVisible()
      await expect(page.getByText('搜索', { exact: true })).toBeVisible()
      await expect(page.getByText('年级', { exact: true })).toBeVisible()
      await expect(page.getByText('状态', { exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

      await page.goto(school + '/management?tab=applications', { waitUntil: 'domcontentloaded' })
      await expect(page.getByText('申请状态', { exact: true })).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await context.close()
    })
  }
})
