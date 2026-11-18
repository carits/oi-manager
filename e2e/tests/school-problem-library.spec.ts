import { expect, test } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'

const ids = loadFixtureIds()

const organizationBase = `/org/${ids.school}`

test.describe('school problem library permissions @smoke', () => {
  test('teacher can use the school and platform library tabs', async ({ browser }) => {
    const context = await browser.newContext({ storageState: accounts.teacher.storageState })
    const page = await context.newPage()

    await page.goto(`${organizationBase}/problems?library=organization`)
    await expect(page.getByRole('heading', { name: '组织题库' })).toBeVisible()
    await expect(page.getByRole('tab', { name: '组织题库' })).toHaveAttribute('aria-selected', 'true')

    const schoolRow = page.locator('tbody tr').filter({ hasText: 'E2E Sequence' })
    await expect(schoolRow).toHaveCount(1)
    await expect(schoolRow.getByRole('button', { name: '编辑' })).toBeVisible()

    await page.goto(`${organizationBase}/problems?library=platform`)
    await expect(page.getByRole('heading', { name: '平台题库' })).toBeVisible()
    const platformRow = page.locator('tbody tr').filter({ hasText: 'E2E A Plus B' })
    await expect(platformRow).toHaveCount(1)
    const directory = page.waitForResponse(r=>r.url().includes('/api/problem-libraries') && r.ok())
    await page.reload()
    const transfersEnabled = (await (await directory).json()).data.transfersEnabled
    await platformRow.click()
    if (!transfersEnabled) {
      await expect(page.getByText('复制或迁移…', {exact:true})).toHaveCount(0)
      await context.close()
      return
    }
    await expect(page.getByRole('button', { name: '管理题目' })).toBeVisible()
    await page.getByRole('button', { name: '管理题目' }).click()
    await expect(page.getByText('复制或迁移…', { exact: true })).toBeVisible()

    await context.close()
  })

  test('principal receives management actions for school problems', async ({ browser }) => {
    const context = await browser.newContext({ storageState: accounts.principal.storageState })
    const page = await context.newPage()

    await page.goto(`${organizationBase}/problems?library=organization`)
    const schoolRow = page.locator('tbody tr').filter({ hasText: 'E2E Sequence' })
    await expect(schoolRow).toHaveCount(1)
    await expect(schoolRow.getByRole('button', { name: '编辑' })).toBeVisible()

    await context.close()
  })

  test('student has no campus problem library', async ({ browser }) => {
    const context = await browser.newContext({ storageState: accounts.campusStudent.storageState })
    const page = await context.newPage()

    await page.goto(`${organizationBase}/overview`)
    await expect(page.getByRole('link', { name: '题库', exact: true })).toHaveCount(0)
    await page.goto(`${organizationBase}/problems`)
    await expect(page.getByRole('heading', { name: '无法访问该页面' })).toBeVisible()

    await context.close()
  })

  test('platform administrator cannot enter a school library', async ({ browser }) => {
    const context = await browser.newContext({ storageState: accounts.platformAdmin.storageState })
    const page = await context.newPage()

    await page.goto(`${organizationBase}/problems?library=organization`)
    await expect(page).toHaveURL(/\/platform-admin$/)
    await page.goto('/platform-admin/problems')
    await expect(page.getByRole('heading', { name: '题库管理' })).toBeVisible()
    await expect(page.getByRole('tab', { name: '组织题库' })).toHaveCount(0)

    await context.close()
  })
})
