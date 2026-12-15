import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { chromium, firefox } from '@playwright/test'
import { describe, expect, it, vi } from 'vitest'
import TeachersTab from '@/components/organization-pages/teacher/school/components/TeachersTab'
import { ManagementToolbar, managementListStyles } from './ManagementList'
import { FormField } from '@/components/ui/FormField'
import { Input, Select } from '@/components/ui/FormControls'
import primitives from '@/components/ui/primitives.module.css'
import teacherStyles from '@/components/organization-pages/teacher/school/components/TeachersTab.unified.module.css'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/org/42/management',
}))
vi.mock('@/features/auth', () => ({ useAuth: () => ({ user: { organizationType: 'school' } }) }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/organization-account', () => ({
  archiveOrganizationTeacher: vi.fn(), createOrganizationTeacher: vi.fn(), getOrganizationTeacherOptions: vi.fn(),
  transferOrganizationPrincipal: vi.fn(), getPendingOrganizationPrincipalTransfers: vi.fn(),
  acceptOrganizationPrincipalTransfer: vi.fn(), declineOrganizationPrincipalTransfer: vi.fn(),
  updateOrganizationTeacher: vi.fn(), updateOrganizationTeacherStatus: vi.fn(),
}))

function css(file: string, names: Record<string, string>) {
  return readFileSync(new URL(file, import.meta.url), 'utf8')
    .replace(/:global\(([^)]+)\)/g, '$1')
    .replace(/\.([a-zA-Z_][\w-]*)/g, (match, name: string) => names[name] ? '.' + names[name] : match)
}
const styles = [
  readFileSync(new URL('../../styles/globals.css', import.meta.url), 'utf8'),
  css('../ui/primitives.module.css', primitives),
  css('./ManagementList.module.css', managementListStyles),
  css('../organization-pages/teacher/school/components/TeachersTab.unified.module.css', teacherStyles),
].join('\n')

describe('管理筛选网格真实 CSS 回归', () => {
  for (const [name, engine] of [['Chromium', chromium], ['Firefox', firefox]] as const) {
    it(name + '：教师三字段与学生四字段在五种屏幕下无拉满或溢出', async () => {
      const browser = await engine.launch({ headless: true })
      try {
        const page = await browser.newPage()
        const students = <ManagementToolbar total={0} noun="学生" filters>
          <div className={managementListStyles.filterGrid}>
            <FormField label="搜索"><Input className={managementListStyles.search} /></FormField>
            {['年级', '主教练', '状态'].map(label => <FormField key={label} label={label}><Select><option>全部</option></Select></FormField>)}
          </div>
        </ManagementToolbar>
        for (const [kind, component, fieldCount] of [
          ['教师', createElement(TeachersTab, { school: { id: '42', name: '测试学校' }, isPrincipal: true, organizationId: '42', organizationType: 'school' }), 3],
          ['学生', students, 4],
        ] as const) {
          await page.setContent('<style>' + styles + '</style>' + renderToString(component))
          const grid = page.locator('.' + managementListStyles.filterGrid)
          expect(await grid.count()).toBe(1)
          for (const width of [1440, 1280, 1100, 800, 390]) {
            await page.setViewportSize({ width, height: 900 })
            const metrics = await grid.evaluate(element => {
              const controls = [...element.querySelectorAll('input, select')]
              const rects = controls.map(control => control.getBoundingClientRect())
              return {
                columns: getComputedStyle(element).gridTemplateColumns.split(' ').filter(column => parseFloat(column) > 0).length,
                overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                labeled: controls.every(control => (control as HTMLInputElement).labels?.length),
                sameRow: rects.every(rect => Math.abs(rect.top - rects[0].top) < 2),
                clipped: rects.some(rect => rect.left < 0 || rect.right > window.innerWidth),
              }
            })
            expect(metrics.columns, kind + ':' + width).toBe(width >= 1180 ? fieldCount : width >= 760 ? 2 : 1)
            expect(metrics.overflow).toBe(false)
            expect(metrics.labeled).toBe(true)
            expect(metrics.clipped).toBe(false)
            if (width >= 1180) expect(metrics.sameRow).toBe(true)
            const search = page.getByRole('textbox', { name: '搜索', exact: true })
            await search.focus()
            await page.keyboard.press('Tab')
            expect(await page.locator('select').first().evaluate(element => element === document.activeElement)).toBe(true)
          }
        }
      } finally { await browser.close() }
    }, 60_000)
  }
})
