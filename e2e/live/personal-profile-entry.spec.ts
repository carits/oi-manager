import { chromium, firefox, expect, test } from '@playwright/test'

// 只读验收：真实点击账号菜单，不保存会话、不修改资料或业务数据。
test.use({ trace: 'off', video: 'off' })
for (const [name, engine] of [['Chromium', chromium], ['Firefox', firefox]] as const) {
  test(name + ' 账号菜单进入个人档案', async ({ baseURL }) => {
    const username = process.env.PROFILE_ENTRY_USERNAME
    const password = process.env.PROFILE_ENTRY_PASSWORD
    if (!baseURL || !username || !password) throw new Error('需要显式提供验收地址与账号凭据')
    const login = await fetch(baseURL + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    expect(login.status).toBe(200)
    const session = login.headers.getSetCookie().find(cookie => cookie.startsWith('oi_session='))?.split(';')[0]
    if (!session) throw new Error('未获得验收会话')
    const browser = await engine.launch({ headless: true })
    try {
      const context = await browser.newContext({ baseURL })
      await context.addCookies([{ name: 'oi_session', value: session.slice('oi_session='.length), url: baseURL }])
      const accountResponse = await context.request.get('/api/auth/me')
      expect(accountResponse.status()).toBe(200)
      const account = (await accountResponse.json()).data
      expect(Number.isInteger(account.userId)).toBe(true)
      const page = await context.newPage()
      const errors: string[] = []
      const failures: string[] = []
      page.on('pageerror', error => errors.push(error.name))
      page.on('response', response => {
        const path = new URL(response.url()).pathname
        if (path.startsWith('/api/') && response.status() >= 400) failures.push(path + ':' + response.status())
      })
      const startPaths = process.env.PROFILE_ENTRY_START_PATH
        ? [process.env.PROFILE_ENTRY_START_PATH]
        : ['/personal', '/org/' + (process.env.PROFILE_ENTRY_ORGANIZATION_ID || '42') + '/overview']
      for (const startPath of startPaths) {
        for (const width of [1440, 800, 390]) {
          await page.setViewportSize({ width, height: 900 })
          await page.goto(startPath)
          const trigger = page.getByRole('button', { name: '打开账号菜单' })
          if (width < 1100) await page.locator('#app-navigation-toggle').click()
          await expect(trigger).toBeVisible()
          await trigger.click()
          const menu = page.getByRole('menu')
          const entry = menu.getByRole('menuitem', { name: '个人主页', exact: true })
          await expect(entry).toHaveAttribute('href', '/profile/user/' + account.userId)
          await expect(menu.getByRole('menuitem', { name: '个人信息', exact: true })).toHaveAttribute('href', '/account/profile')
          const overviewResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/users/' + account.userId + '/profile/overview')
          await entry.focus()
          await page.keyboard.press('Enter')
          await expect(page).toHaveURL(new RegExp('/profile/user/' + account.userId + '$'))
          const overview = await overviewResponse
          expect(overview.status()).toBe(200)
          const payload = (await overview.json()).data
          expect(payload.user.id).toBe(account.userId)
          expect(payload.viewer.isSelf).toBe(true)
          await expect(page.getByRole('heading', { name: 'Rating 概览', exact: true })).toBeVisible()
          await expect(page.getByRole('heading', { name: '活动热力图', exact: true })).toBeVisible()
          await expect(page.getByText('@' + username, { exact: true }).or(page.getByRole('heading', { name: '@' + username, exact: true })).first()).toBeVisible()
          expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
          console.log(JSON.stringify({ browser: name, startPath, viewport: width, profileLoaded: true }))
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
