import { expect, test } from '@playwright/test'

test.use({ trace: 'off', video: 'off' })

test('学校分享按点击时来源生成，支持复制、取消、草稿与窄屏；不保存业务数据', async ({ browser, baseURL }) => {
  const password = process.env.SCHOOL_FORM_ADMIN_PASSWORD
  test.skip(!password, '需要显式提供管理员测试凭据')
  if (!baseURL || !password) throw new Error('需要候选地址和管理员测试凭据')
  const login = await fetch(baseURL + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.SCHOOL_FORM_ADMIN_USERNAME || 'admin', password }),
  })
  expect(login.status).toBe(200)
  expect((await login.json()).success).toBe(true)
  const session = login.headers.getSetCookie().find(value => value.startsWith('oi_session='))?.split(';')[0]
  if (!session) throw new Error('未获得管理员会话')
  // 第二个来源由浏览器代理回同一候选，不改 DNS、证书或系统站点。
  for (const origin of [baseURL, 'https://school-share.example.test']) {
    for (const width of [1440, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } })
      try {
        await context.addCookies([{ name: 'oi_session', value: session.slice('oi_session='.length), url: origin }])
        if (origin !== baseURL) {
          await context.route(origin + '/**', async route => {
            const url = new URL(route.request().url())
            // 分享测试不消费后台长连接，避免代理等待整个事件流。
            if (route.request().headers().accept?.includes('text/event-stream')) {
              await route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': 分享验证\\n\\n' })
              return
            }
            try {
              const response = await route.fetch({ url: baseURL + url.pathname + url.search,
                headers: { ...route.request().headers(), host: new URL(baseURL).host } })
              await route.fulfill({ response })
            } catch {
              // 不让代理异常把认证请求头写入测试日志。
              throw new Error('分享来源代理失败：' + url.pathname)
            }
          })
        }
        await context.addInitScript(() => {
          Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })
          document.execCommand = command => {
            if (command !== 'copy') return false
            const selected = document.activeElement
            if (!(selected instanceof HTMLTextAreaElement)) return false
            document.documentElement.dataset.copiedShare = selected.value
            return true
          }
        })
        const page = await context.newPage()
        const errors: string[] = []
        const writes: string[] = []
        page.on('pageerror', error => errors.push(error.message))
        page.on('request', request => {
          if (new URL(request.url()).pathname.startsWith('/api/') && !['GET', 'HEAD'].includes(request.method())) writes.push(request.method() + ' ' + new URL(request.url()).pathname)
        })
        await page.goto(origin + '/admin/schools/' + (process.env.SCHOOL_FORM_ORGANIZATION_ID || '42') + '/edit')
        await expect(page.getByRole('heading', { name: '学校品牌与专属入口', exact: true })).toBeVisible()
        const entrance = page.getByRole('link', { name: /^\/[a-z0-9-]+$/ })
        const path = await entrance.getAttribute('href')
        expect(path).toMatch(/^\/[a-z0-9-]+$/)
        const share = page.getByRole('button', { name: '分享', exact: true })
        const dialog = page.getByRole('dialog', { name: '分享学校入口', exact: true })
        await expect(dialog).toHaveCount(0)
        await page.getByLabel('修改分享地址后缀', { exact: true }).fill('unsaved-share-draft')
        await share.click()
        await expect(dialog).toBeVisible()
        await expect(dialog.getByLabel('分享链接', { exact: true })).toHaveValue(origin + path)
        await dialog.getByRole('button', { name: '复制链接', exact: true }).click()
        await expect.poll(() => page.evaluate(() => document.documentElement.dataset.copiedShare)).toBe(origin + path)
        await expect(page.getByText('分享链接已复制', { exact: true })).toBeVisible()
        expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(share).toBeFocused()
        await expect(page.getByLabel('修改分享地址后缀', { exact: true })).toHaveValue('unsaved-share-draft')
        await share.click()
        await expect(dialog.getByLabel('分享链接', { exact: true })).toHaveValue(origin + path)
        await page.evaluate(() => { document.execCommand = () => false })
        await dialog.getByRole('button', { name: '复制链接', exact: true }).click()
        await expect(page.getByText('未能自动复制，请选中链接后手动复制', { exact: true })).toBeVisible()
        await expect(dialog).toBeVisible()
        await dialog.getByRole('button', { name: '关闭', exact: true }).click()
        await expect(dialog).toHaveCount(0)
        expect(errors).toEqual([])
        expect(writes).toEqual([])
      } finally { await context.unrouteAll({ behavior: 'ignoreErrors' }); await context.close() }
    }
  }
})
