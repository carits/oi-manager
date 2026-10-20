import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { chromium, type Browser } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import NewSchoolPage from './new/page'
import EditSchoolPage from './[id]/edit/page'
import newStyles from './new/page.unified.module.css'
import editStyles from './[id]/edit/page.unified.module.css'
import primitives from '@/components/ui/primitives.module.css'
import brandStyles from '@/features/organization-branding/ui/OrganizationBrandingFields.module.css'
import regionStyles from '@/components/business/RegionSelector.unified.module.css'
import shellStyles from '@/components/AppShell.module.css'
import layoutStyles from '@/components/AppShellLayout.module.css'
import { pageLayoutForPath } from '@/lib/applicationShell'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ id: '42' }) }))
vi.mock('next/link', () => ({ default: (props: Record<string, unknown>) => createElement('a', props) }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn() }) }))
vi.mock('@/features/platform-organization', () => ({
  createPlatformSchool: vi.fn(), createPlatformSchoolPrincipal: vi.fn(), getPlatformSchool: vi.fn(),
  getPlatformSchoolTeachers: vi.fn(), transferPlatformSchoolPrincipal: vi.fn(), updatePlatformSchool: vi.fn(),
}))
vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>()
  return { ...actual, useState: (initial: unknown) => actual.useState(initial === true ? false : initial) }
})

function css(file: string, names: Record<string, string>) {
  return readFileSync(new URL(file, import.meta.url), 'utf8')
    .replace(/\.([a-zA-Z_][\w-]*)/g, (match, name: string) => names[name] ? '.' + names[name] : match)
}
const styles = [
  readFileSync(new URL('../../../styles/globals.css', import.meta.url), 'utf8'),
  css('../../../components/ui/primitives.module.css', primitives),
  css('../../../components/AppShell.module.css', shellStyles),
  css('../../../components/AppShellLayout.module.css', layoutStyles),
  css('../../../features/organization-branding/ui/OrganizationBrandingFields.module.css', brandStyles),
  css('../../../components/business/RegionSelector.unified.module.css', regionStyles),
  css('./new/page.unified.module.css', newStyles),
  css('./[id]/edit/page.unified.module.css', editStyles),
].join('\n')

describe('学校管理多分区表单', () => {
  let browser: Browser
  const browserEnabled = process.env.SCHOOL_FORM_BROWSER_TEST === 'true'
  beforeAll(async () => { if (browserEnabled) browser = await chromium.launch({ headless: true }) })
  afterAll(async () => { await browser?.close() })
  for (const [name, Component, path] of [
    ['创建学校', NewSchoolPage, '/admin/schools/new'],
    ['编辑学校', EditSchoolPage, '/admin/schools/42/edit'],
  ] as const) {
    it(name + '使用统一页面标题、分区和表单语义', () => {
      const html = renderToString(createElement(Component))
      expect(html).toContain('data-page-frame')
      expect(html).not.toContain('<main')
      expect(html).toContain('aria-label="学校名称"')
      expect(html).toContain('联系方式')
      expect(html).toContain('学校负责人')
    })
    it.skipIf(!browserEnabled)(name + '使用真实组件和样式验证多屏幕布局，不写入业务数据', async () => {
      const html = renderToString(createElement(Component))
      expect(html).toContain('data-page-frame')
      expect(html).not.toContain('<main')
      const page = await browser.newPage()
      try {
        // 组件夹具只验证排版，不冒充 Next 服务端授权或线上保存验收。
        await page.setContent('<style>' + styles + '</style><div class="' + shellStyles.shell
          + '" data-desktop-sidebar="expanded"><main class="' + shellStyles.main + '"><div class="'
          + shellStyles.mainInner + ' ' + layoutStyles.content + '" data-page-host data-layout="'
          + pageLayoutForPath(path) + '">' + html + '</div></main></div>')
        if (process.env.SCHOOL_FORM_TEST_FONT) {
          const font = readFileSync(process.env.SCHOOL_FORM_TEST_FONT).toString('base64')
          await page.addStyleTag({ content: '@font-face { font-family: "表单验收字体"; src: url(data:font/collection;base64,' + font + '); } body, input, select, button { font-family: "表单验收字体", sans-serif; }' })
          await page.evaluate(() => document.fonts.ready)
        }
        for (const width of [2560, 1920, 1440, 1280, 1100, 800, 390]) {
          await page.setViewportSize({ width, height: 900 })
          const metrics = await page.locator('form').evaluate(form => {
            const rect = form.getBoundingClientRect()
            const sections = [...form.querySelectorAll(':scope > section')].map(section => section.getBoundingClientRect())
            const host = form.closest('[data-page-host]')!
            return {
              width: rect.width, hostWidth: host.getBoundingClientRect().width,
              columns: getComputedStyle(form).gridTemplateColumns.split(' ').length,
              overlap: sections.some((a, i) => sections.slice(i + 1).some(b => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)),
              overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
              controlsOverflow: [...form.querySelectorAll('input:not([hidden]), select, button')].some(control => {
                const r = control.getBoundingClientRect()
                return r.width > 0 && (r.left < rect.left - 1 || r.right > rect.right + 1)
              }),
            }
          })
          expect(metrics.width).toBeGreaterThan(width >= 1280 ? 900 : 300)
          expect(Math.abs(metrics.width - metrics.hostWidth)).toBeLessThan(2)
          expect(metrics.columns).toBe(metrics.width >= 960 ? 2 : 1)
          expect(metrics.overlap).toBe(false)
          expect(metrics.overflow).toBe(false)
          expect(metrics.controlsOverflow).toBe(false)
          if (process.env.SCHOOL_FORM_SCREENSHOT_DIR && [1440, 390].includes(width)) {
            mkdirSync(process.env.SCHOOL_FORM_SCREENSHOT_DIR, { recursive: true })
            await page.screenshot({ path: join(process.env.SCHOOL_FORM_SCREENSHOT_DIR, name + '-' + width + '.png'), fullPage: true })
          }
          await page.getByRole('button', { name: name === '创建学校' ? '创建学校' : '保存', exact: true }).scrollIntoViewIfNeeded()
        }
        await page.getByRole('textbox', { name: '学校名称', exact: true }).fill('响应式排版测试，不提交')
        await page.setViewportSize({ width: 1440, height: 900 })
        expect(await page.getByRole('textbox', { name: '学校名称', exact: true }).inputValue()).toBe('响应式排版测试，不提交')
        expect(await page.getByRole('heading', { level: 1, name, exact: true }).count()).toBe(1)
      } finally { await page.close() }
    }, 30000)
  }
})
