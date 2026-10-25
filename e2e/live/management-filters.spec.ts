import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, firefox, expect, test } from '@playwright/test'

// 只读验收：会话只保留在内存，不提交成员编辑、邀请或负责人交接。
test.use({ trace: 'off', video: 'off' })
for (const [name, engine] of [['Chromium', chromium], ['Firefox', firefox]] as const) {
  test(name + ' 组织教师与学生筛选网格公网回归', async ({ baseURL }) => {
    const password = process.env.MANAGEMENT_FILTER_PASSWORD
    test.skip(!password, '需要显式提供组织管理测试凭据')
    if (!baseURL || !password) throw new Error('缺少验收地址或凭据')
    const login = await fetch(baseURL + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: process.env.MANAGEMENT_FILTER_USERNAME || 'teacher1', password }),
    })
    expect(login.status).toBe(200)
    const session = login.headers.getSetCookie().find(cookie => cookie.startsWith('oi_session='))?.split(';')[0]
    if (!session) throw new Error('未获得验收会话')
    const browser = await engine.launch({ headless: true })
    try {
      const context = await browser.newContext({ baseURL })
      await context.addCookies([{ name: 'oi_session', value: session.slice('oi_session='.length), url: baseURL }])
      const page = await context.newPage()
      const errors: string[] = []
      const failures: string[] = []
      page.on('pageerror', error => errors.push(error.name))
      page.on('response', response => {
        const path = new URL(response.url()).pathname
        if (path.startsWith('/api/') && response.status() >= 500) failures.push(path + ':' + response.status())
      })
      for (const [tab, fields] of [['teachers', ['搜索', '身份', '状态']], ['students', ['搜索', '年级', '主教练', '状态']]] as const) {
        await page.setViewportSize({ width: 1440, height: 900 })
        await page.goto('/org/' + (process.env.MANAGEMENT_FILTER_ORGANIZATION_ID || '42') + '/management?tab=' + tab)
        const toolbar = page.locator('[data-layout="filters"]')
        await expect(toolbar).toBeVisible()
        const grid = toolbar.locator(':scope > div').first()
        for (const label of fields) await expect(toolbar.getByLabel(label, { exact: true })).toBeVisible()
        for (const width of [1440, 1280, 1100, 800, 390]) {
          await page.setViewportSize({ width, height: 900 })
          const metrics = await grid.evaluate(element => {
            const rects = [...element.querySelectorAll('input, select')].map(control => control.getBoundingClientRect())
            return {
              columns: getComputedStyle(element).gridTemplateColumns.split(' ').filter(value => parseFloat(value) > 0).length,
              sameRow: rects.every(rect => Math.abs(rect.top - rects[0].top) < 2),
              overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
              clipped: rects.some(rect => rect.left < 0 || rect.right > window.innerWidth),
            }
          })
          expect(metrics.columns).toBe(width >= 1180 ? fields.length : width >= 760 ? 2 : 1)
          expect(metrics.overflow).toBe(false)
          expect(metrics.clipped).toBe(false)
          if (width >= 1180) expect(metrics.sameRow).toBe(true)
          const search = toolbar.getByRole('textbox', { name: '搜索', exact: true })
          await search.focus()
          await page.keyboard.press('Tab')
          expect(await grid.locator('select').first().evaluate(element => element === document.activeElement)).toBe(true)
          if (process.env.MANAGEMENT_FILTER_SCREENSHOT_DIR && [1440, 800, 390].includes(width)) {
            mkdirSync(process.env.MANAGEMENT_FILTER_SCREENSHOT_DIR, { recursive: true, mode: 0o700 })
            await page.screenshot({ path: join(process.env.MANAGEMENT_FILTER_SCREENSHOT_DIR, name + '-' + tab + '-' + width + '.png'), fullPage: true })
          }
          console.log(JSON.stringify({ browser: name, tab, viewport: width, ...metrics }))
        }
      }
      expect(errors).toEqual([])
      expect(failures).toEqual([])
    } finally {
      await browser.close()
      await fetch(baseURL + '/api/auth/logout', { method: 'POST', headers: { Cookie: session } })
    }
  })
}
