import { expect, test } from '@playwright/test'
import { accounts, type AuthRole } from '../fixtures/auth'
import { loadFixtureIds } from '../fixtures/data'
import { installExternalMocks } from '../fixtures/external-mocks'
import { assertPageHealth, assertVisibleControlsFit, waitForPageReady, watchPage } from '../support/page-audit'

const ids = loadFixtureIds()

const organizationCases = [
  { label: '学校', id: ids.school, term: 'E2E School' },
  { label: '培训机构', id: ids.trainingInstitutionOrganization, term: 'E2E Training Institution' },
  { label: '教练工作室', id: ids.coachStudioOrganization, term: 'E2E Coach Studio' },
] as const

const roleCases: Array<{ label: string; role: AuthRole }> = [
  { label: '负责人', role: 'principal' },
  { label: '教练', role: 'teacher' },
  { label: '学员', role: 'campusStudent' },
]

const viewports = [
  { label: '桌面', width: 1440, height: 900 },
  { label: '平板', width: 800, height: 900 },
  { label: '手机', width: 390, height: 844 },
] as const

test.describe('组织类型与角色响应式矩阵 @organization-v3 @smoke', () => {
  for (const organization of organizationCases) {
    for (const role of roleCases) {
      for (const viewport of viewports) {
        test(`${organization.label} · ${role.label} · ${viewport.label} 首页可用`, async ({ browser }) => {
          const context = await browser.newContext({
            storageState: accounts[role.role].storageState,
            viewport: { width: viewport.width, height: viewport.height },
          })
          const page = await context.newPage()
          const audit = watchPage(page)
          await installExternalMocks(page)
          await page.goto(`/org/${organization.id}/overview`, { waitUntil: 'domcontentloaded' })
          await waitForPageReady(page)
          await assertPageHealth(page, audit, { checkAccessibility: false })
          await assertVisibleControlsFit(page)
          await expect(page).toHaveURL(new RegExp(`/org/${organization.id}/overview`))
          await expect(page.locator('body')).not.toContainText('页面暂时无法显示')
          await expect(page.locator('body')).toContainText(organization.term)
          await context.close()
        })
      }
    }
  }
})
