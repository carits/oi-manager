import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { chromium, type Browser } from '@playwright/test'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ManagementToolbar } from './ManagementList'
import { Input, Select } from '@/components/ui/FormControls'
import { FormField } from '@/components/ui/FormField'
import { Button } from '@/components/ui/Button'
import HomeTab, { type CampusSchool } from '@/components/organization-pages/teacher/school/components/HomeTab'
import listStyles from './ManagementList.module.css'
import homeStyles from '@/components/organization-pages/teacher/school/components/CampusHome.module.css'
import primitives from '@/components/ui/primitives.module.css'

vi.mock('next/navigation', () => ({ usePathname: () => '/org/42/campus' }))
vi.mock('next/link', () => ({ default: (props: Record<string, unknown>) => createElement('a', props) }))
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/organization-account', () => ({ updateOrganizationCampusAnnouncement: vi.fn() }))
const school: CampusSchool = {
  id: '42', name: '长沙市测试实验学校', shortName: '实验学校', avatarUrl: '/avatar.png', description: null,
  announcement: null, region: '湖南省/长沙市/雨花区', schoolType: '初中', schoolNature: null,
  educationSystem: null, educationSystemDetail: null, contactPerson: '测试联系人', contactPhone: null,
  contactEmail: 'school@example.invalid', principal: { name: '测试负责人' },
}
function toolbar(student = false) {
  return <ManagementToolbar total={1} noun={student ? '学生' : '教师'} actions={<Button>{student ? '添加学生' : '添加教师'}</Button>}>
    <FormField label="姓名或用户名"><Input aria-label="搜索姓名" placeholder="搜索姓名或用户名" /></FormField>
    <FormField label={student ? '年级' : '身份'}><Select aria-label="身份筛选"><option>全部身份</option></Select></FormField>
    {student && <Select aria-label="主教练筛选"><option>全部主教练</option></Select>}
    <FormField label="状态"><Select aria-label="状态筛选"><option>全部状态</option></Select></FormField>
  </ManagementToolbar>
}
function css(file: string, names: Record<string, string>) {
  return readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\.([a-zA-Z_][\w-]*)/g, (match, name: string) => names[name] ? '.' + names[name] : match)
}
const styles = [
  readFileSync(new URL('../../styles/globals.css', import.meta.url), 'utf8'),
  css('../ui/primitives.module.css', primitives),
  css('./ManagementList.module.css', listStyles),
  css('../organization-pages/teacher/school/components/CampusHome.module.css', homeStyles),
].join('\n')

describe('学校管理紧凑布局', () => {
  let browser: Browser
  const enabled = process.env.SCHOOL_MANAGEMENT_BROWSER_TEST === 'true'
  beforeAll(async () => { if (enabled) browser = await chromium.launch({ headless: true }) })
  afterAll(async () => { await browser?.close() })
  it('工具栏持续显示字段标签，操作与筛选在同一区域', () => {
    const html = renderToString(toolbar())
    expect(html).toContain('姓名或用户名</label>')
    expect(html).toContain('身份</label>')
    expect(html).toContain('状态</label>')
    expect(html).toContain('添加教师')
    expect(html.replace(/<!-- -->/g, '')).toContain('共 1 名教师')
  })
  it('学校详情不嵌套 main，简称与全称明确区分', () => {
    const html = renderToString(createElement(HomeTab, { school, isPrincipal: true, onAnnouncementUpdate: vi.fn() }))
    expect(html).not.toContain('<main')
    expect(html).toContain('长沙市测试实验学校')
    expect(html).toContain('简称：')
    const sameName = renderToString(createElement(HomeTab, { school: { ...school, shortName: school.name }, isPrincipal: false, onAnnouncementUpdate: vi.fn() }))
    expect(sameName).not.toContain('简称：')
  })
  for (const student of [false, true]) it.skipIf(!enabled)((student ? '学生' : '教师') + '筛选在桌面同行，手机堆叠且不溢出', async () => {
    const page = await browser.newPage()
    try {
      await page.setContent('<style>' + styles + '</style><div style="margin:24px">' + renderToString(toolbar(student)) + '</div>')
      for (const width of [1920, 1440, 1280, 800, 390]) {
        await page.setViewportSize({ width, height: 900 })
        const fields = page.getByRole('textbox').or(page.getByRole('combobox'))
        const boxes = await fields.evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { top: r.top, right: r.right } }))
        if (width >= 1280) expect(Math.max(...boxes.map(box => box.top)) - Math.min(...boxes.map(box => box.top))).toBeLessThan(30)
        if (width === 390) expect(boxes[1].top).toBeGreaterThan(boxes[0].top)
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
        await page.getByRole('button', { name: student ? '添加学生' : '添加教师' }).focus()
        expect(await page.getByRole('button', { name: student ? '添加学生' : '添加教师' }).evaluate(node => document.activeElement === node)).toBe(true)
      }
    } finally { await page.close() }
  }, 30000)
  it.skipIf(!enabled)('学校详情按内容高度布局，长校名和联系方式不溢出', async () => {
    const page = await browser.newPage()
    try {
      const html = renderToString(createElement(HomeTab, { school, isPrincipal: true, onAnnouncementUpdate: vi.fn(), canViewWallet: true, walletHref: '/org/42/management?tab=wallet' }))
      await page.setContent('<style>' + styles + '</style><div style="margin:24px">' + html + '</div>')
      if (process.env.SCHOOL_FORM_TEST_FONT) {
        const font = readFileSync(process.env.SCHOOL_FORM_TEST_FONT).toString('base64')
        await page.addStyleTag({ content: '@font-face {font-family:"验收字体";src:url(data:font/collection;base64,' + font + ')} body,button{font-family:"验收字体",sans-serif}' })
        await page.evaluate(() => document.fonts.ready)
      }
      for (const width of [1920, 1440, 1280, 800, 390]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
        const heights = await page.locator('.' + homeStyles.content).evaluate(node => [...node.children].map(child => child.getBoundingClientRect().height))
        if (width >= 1280) expect(heights[0]).toBeLessThan(heights[1])
        if (process.env.SCHOOL_MANAGEMENT_SCREENSHOTS && [1440, 390].includes(width)) {
          mkdirSync(process.env.SCHOOL_MANAGEMENT_SCREENSHOTS, { recursive: true })
          await page.screenshot({ path: join(process.env.SCHOOL_MANAGEMENT_SCREENSHOTS, '学校信息-' + width + '.png'), fullPage: true })
        }
      }
    } finally { await page.close() }
  }, 30000)
})
