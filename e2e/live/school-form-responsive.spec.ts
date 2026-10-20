import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

// 管理员凭据只从进程环境读取，不写入源码、命令行、浏览器 trace 或日志。
test.use({ trace: 'off', video: 'off' })

test('管理员学校创建与编辑：多屏幕、草稿保留、品牌调整取消；不保存业务数据', async ({ browser, baseURL }) => {
  const password = process.env.SCHOOL_FORM_ADMIN_PASSWORD
  test.skip(!password, '需要显式提供管理员测试凭据')
  if (!baseURL || !password) throw new Error('需要验收地址和管理员测试凭据')
  const login = await fetch(baseURL + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.SCHOOL_FORM_ADMIN_USERNAME || 'admin', password }),
  })
  expect(login.status).toBe(200)
  expect((await login.json()).success).toBe(true)
  const session = login.headers.getSetCookie().find(cookie => cookie.startsWith('oi_session='))?.split(';')[0]
  if (!session) throw new Error('未获得管理员会话')
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
  await context.addCookies([{ name: 'oi_session', value: session.slice('oi_session='.length), url: baseURL }])
  const page = await context.newPage()
  const errors: string[] = []
  const failures: string[] = []
  const brandingHeaders: Array<Record<string, string>> = []
  page.on('request', request => {
    if (/\/api\/organizations\/\d+\/branding$/.test(new URL(request.url()).pathname)) brandingHeaders.push(request.headers())
  })
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    const path = new URL(response.url()).pathname
    if (path.startsWith('/api/') && response.status() >= 500) failures.push(path + ':' + response.status())
  })
  const fontStyle = process.env.SCHOOL_FORM_TEST_FONT
    ? '@font-face { font-family: "表单验收字体"; src: url(data:font/collection;base64,' + readFileSync(process.env.SCHOOL_FORM_TEST_FONT).toString('base64') + '); } body, input, select, button { font-family: "表单验收字体", sans-serif; }'
    : ''
  try {
    for (const [path, title] of [
      ['/admin/schools/new', '创建学校'],
      ['/admin/schools/' + (process.env.SCHOOL_FORM_ORGANIZATION_ID || '42') + '/edit', '编辑学校'],
    ]) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible()
      if (fontStyle) { await page.addStyleTag({ content: fontStyle }); await page.evaluate(() => document.fonts.ready) }
      const name = page.getByRole('textbox', { name: '学校名称', exact: true })
      await expect(name).toBeVisible()
      if (title === '编辑学校') await expect(page.getByRole('heading', { name: '学校品牌与专属入口', exact: true })).toBeVisible()
      await name.fill('排版验收临时草稿，不保存')
      for (const width of [2560, 1920, 1440, 1280, 1100, 800, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await expect(name).toHaveValue('排版验收临时草稿，不保存')
        await expect(page.locator('main')).toHaveCount(1)
        const metrics = await page.locator('form').first().evaluate(form => {
          const rect = form.getBoundingClientRect()
          const host = form.closest('[data-page-host]')!
          return {
            width: rect.width, hostWidth: host.getBoundingClientRect().width,
            columns: getComputedStyle(form).gridTemplateColumns.split(' ').length,
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            controlsOverflow: [...form.querySelectorAll('input:not([hidden]), select, button')].some(control => {
              const r = control.getBoundingClientRect()
              return r.width > 0 && (r.left < rect.left - 1 || r.right > rect.right + 1)
            }),
          }
        })
        expect(Math.abs(metrics.width - metrics.hostWidth)).toBeLessThan(2)
        expect(metrics.width).toBeGreaterThan(width >= 1280 ? 900 : 300)
        expect(metrics.columns).toBe(metrics.width >= 960 ? 2 : 1)
        expect(metrics.overflow).toBe(false)
        expect(metrics.controlsOverflow).toBe(false)
        await page.getByRole('button', { name: title === '创建学校' ? '创建学校' : '保存', exact: true }).scrollIntoViewIfNeeded()
        console.log(JSON.stringify({ title, viewport: width, formWidth: Math.round(metrics.width), columns: metrics.columns, status: 'passed' }))
      }
      if (title === '创建学校') {
        const png = await page.evaluate(async () => {
          const canvas = document.createElement('canvas')
          canvas.width = 900; canvas.height = 650
          canvas.getContext('2d')!.fillRect(0, 0, 900, 650)
          const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), 'image/png'))
          return Array.from(new Uint8Array(await blob.arrayBuffer()))
        })
        await page.getByLabel('横向 LOGO 图片文件', { exact: true }).setInputFiles({ name: 'layout-only.png', mimeType: 'image/png', buffer: Buffer.from(png) })
        const dialog = page.getByRole('dialog', { name: '调整横向 LOGO', exact: true })
        await expect(dialog).toBeVisible()
        await dialog.getByRole('button', { name: '取消', exact: true }).click()
        const discard = page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })
        await expect(discard).toBeVisible()
        await discard.getByRole('button', { name: '放弃修改', exact: true }).click()
        await expect(dialog).toBeHidden()
        await expect(name).toHaveValue('排版验收临时草稿，不保存')
      }
      await page.getByRole('button', { name: '取消', exact: true }).click()
      await expect(page).toHaveURL(/\/admin\/schools$/)
    }
    expect(brandingHeaders.length).toBeGreaterThan(0)
    for (const headers of brandingHeaders) expect(headers['x-oi-organization-id']).toBeUndefined()
    expect(errors).toEqual([])
    expect(failures).toEqual([])
  } finally { await context.close() }
})
