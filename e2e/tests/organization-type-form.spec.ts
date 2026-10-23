import { test, expect } from '@playwright/test'
import { accounts } from '../fixtures/auth'
import { waitForPageReady } from '../support/page-audit'

test.describe('组织类型创建表单 @smoke @organization-v3', () => {
  test.use({ storageState: accounts.personalStudent.storageState })

  test('三类组织使用各自字段和术语', async ({ page }) => {
    await page.goto('/personal/organizations', { waitUntil: 'domcontentloaded' })
    await waitForPageReady(page)

    await page.getByRole('button', { name: /申请创建组织/ }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    const typeSelect = dialog.getByLabel(/组织类型/)
    await expect(typeSelect).toHaveValue('school')
    await expect(dialog.getByText('学校类型 *')).toBeVisible()
    await expect(dialog.getByText('培训方向')).toHaveCount(0)
    await expect(dialog.getByText('工作室方向')).toHaveCount(0)

    await typeSelect.selectOption('training_institution')
    await expect(dialog.getByText('培训方向')).toBeVisible()
    await expect(dialog.getByText('学校类型 *')).toHaveCount(0)
    await expect(dialog.getByText('工作室方向')).toHaveCount(0)

    await typeSelect.selectOption('coach_studio')
    await expect(dialog.getByText('工作室方向')).toBeVisible()
    await expect(dialog.getByText('学校类型 *')).toHaveCount(0)
    await expect(dialog.getByText('培训方向')).toHaveCount(0)
  })
})
