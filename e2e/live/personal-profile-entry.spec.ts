import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, firefox, expect, test } from '@playwright/test'

// 只读验收：会话仅保留在内存，不修改个人资料、组织或学习数据。
test.use({ trace: 'off', video: 'off' })
for (const [name, engine] of [['Chromium', chromium], ['Firefox', firefox]] as const) {
  test(name + ' 统一个人主页、成长记录与本人档案入口', async ({ baseURL }) => {
    test.setTimeout(180_000) // 每个浏览器串行覆盖两个入口、五种视口与故障恢复。
    const username = process.env.PROFILE_ENTRY_USERNAME
    const password = process.env.PROFILE_ENTRY_PASSWORD
    if (!baseURL || !username || !password) throw new Error('需要显式提供验收地址与账号凭据')
    const login = await fetch(baseURL + '/api/auth/login', {
      method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    expect(login.status).toBe(200)
    const session = login.headers.getSetCookie().find(cookie => cookie.startsWith('oi_session='))?.split(';')[0]
    if (!session) throw new Error('未获得验收会话')
    const browser = await engine.launch({ headless: true })
    try {
      const context = await browser.newContext({ baseURL })
      context.setDefaultTimeout(10_000)
      context.setDefaultNavigationTimeout(15_000)
      await context.addCookies([{ name: 'oi_session', value: session.slice('oi_session='.length), url: baseURL }])
      const accountResponse = await context.request.get('/api/auth/me')
      expect(accountResponse.status()).toBe(200)
      const account = (await accountResponse.json()).data
      const administrator = ['platform_admin', 'super_admin'].includes(account.accountRole)
      const target = administrator ? '/profile/user/' + account.userId : '/personal'
      const font = process.env.PROFILE_HOME_TEST_FONT ? readFileSync(process.env.PROFILE_HOME_TEST_FONT) : null
      if (font) await context.route('**/__personal_home_test_font', route => route.fulfill({ status: 200, contentType: 'font/ttf', body: font }))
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
        for (const width of [1440, 1280, 1100, 800, 390]) {
          await page.setViewportSize({ width, height: 900 })
          console.log(JSON.stringify({ browser: name, startPath, viewport: width }))
          await page.goto(startPath)
          if (font) {
            await page.addStyleTag({ content: '@font-face { font-family: "主页验收字体"; src: url("/__personal_home_test_font"); } body, button, select { font-family: "主页验收字体", sans-serif; }' })
            await page.evaluate(() => document.fonts.ready)
          }
          if (width < 1100) await page.locator('#app-navigation-toggle').click()
          await page.getByRole('button', { name: '打开账号菜单' }).click()
          const menu = page.getByRole('menu')
          await expect(menu.getByRole('menuitem', { name: '个人主页', exact: true })).toHaveCount(0)
          const entry = menu.getByRole('menuitem', { name: '个人信息', exact: true })
          await expect(menu.getByRole('menuitem').first()).toHaveText('个人信息')
          await expect(entry).toHaveAttribute('href', '/account/profile')
          await entry.focus()
          await page.keyboard.press('Enter')
          await expect(page).toHaveURL(url => url.pathname === '/account/profile')
          await expect(page.locator('[data-app-shell]')).toHaveAttribute('data-drawer-open', 'false')
          await expect(page.locator('[data-app-content]')).toHaveJSProperty('inert', false)
          await expect(menu).toHaveCount(0)
          await page.goto(target)
          if (!administrator) {
            await expect(page.getByRole('heading', { name: '个人主页', exact: true })).toBeVisible()
            await expect(page.getByRole('heading', { name: '@' + username, exact: true })).toBeVisible()
            await expect(page.getByRole('heading', { name: '学习活跃', exact: true })).toBeVisible()
            await expect(page.getByRole('heading', { name: '团队邀请', exact: true })).toBeVisible()
            await expect(page.getByRole('heading', { name: '比赛安排', exact: true })).toBeVisible()
            const recentBox = await page.getByRole('region', { name: '最近提交', exact: true }).boundingBox()
            const activityBox = await page.getByRole('region', { name: '学习活跃', exact: true }).boundingBox()
            expect(recentBox && activityBox && recentBox.y < activityBox.y).toBeTruthy()
            const overviewTab = page.getByRole('tab', { name: '学习概览', exact: true })
            await overviewTab.focus()
            await page.keyboard.press('ArrowRight')
            await expect(page.getByRole('tab', { name: '成长记录', exact: true })).toBeFocused()
            await expect(page.getByRole('heading', { name: 'Rating 与成长', exact: true })).toBeVisible()
            expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
            if (process.env.PROFILE_HOME_SCREENSHOT_DIR && [1440, 800, 390].includes(width) && startPath === startPaths[0]) {
              mkdirSync(process.env.PROFILE_HOME_SCREENSHOT_DIR, { recursive: true })
              await page.evaluate(() => window.scrollTo(0, 0))
              await expect.poll(async () => (await page.getByRole('banner').boundingBox())?.y).toBe(0)
              await page.screenshot({ path: join(process.env.PROFILE_HOME_SCREENSHOT_DIR, name + '-growth-' + width + '.png'), fullPage: true })
            }
            await page.keyboard.press('ArrowLeft')
            await expect(overviewTab).toHaveAttribute('aria-selected', 'true')
            await page.locator('summary').filter({ hasText: '查看逐日记录' }).focus()
            await page.keyboard.press('Enter')
            await expect(page.locator('details[open]')).toBeVisible()
            await page.locator('summary').filter({ hasText: '查看逐日记录' }).click()
            if (process.env.PROFILE_HOME_SCREENSHOT_DIR && [1440, 800, 390].includes(width) && startPath === startPaths[0]) {
              mkdirSync(process.env.PROFILE_HOME_SCREENSHOT_DIR, { recursive: true })
              await page.evaluate(() => window.scrollTo(0, 0))
              await expect.poll(async () => (await page.getByRole('banner').boundingBox())?.y).toBe(0)
              await page.screenshot({ path: join(process.env.PROFILE_HOME_SCREENSHOT_DIR, name + '-' + width + '.png'), fullPage: true })
            }
          } else {
            await expect(page.getByRole('heading', { name: 'Rating 概览', exact: true })).toBeVisible()
          }
          expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
        }
      }
      if (!administrator) {
        // 旧本人档案规范导航到主页；他人档案保持只读，不渲染本人的待办。
        console.log(JSON.stringify({ browser: name, phase: '本人档案规范导航与局部错误恢复' }))
        await page.goto('/profile/user/' + account.userId)
        await expect(page).toHaveURL(/\/personal$/)
        await expect(page.getByRole('heading', { name: '学习活跃', exact: true })).toBeVisible()
        const overviewResponse = await context.request.get('/api/users/' + account.userId + '/profile/overview')
        expect(overviewResponse.status()).toBe(200)
        const realOverview = (await overviewResponse.json()).data
        expect(realOverview.viewer.isSelf).toBe(true)
        const normalErrors = failures.splice(0)
        expect(normalErrors).toEqual([])
        const populatedOverview = {
          ...realOverview,
          user: { ...realOverview.user, bio: '坚持练习，记录成长。'.repeat(50) },
          practice: { ...realOverview.practice, difficultyDistribution: [{ difficulty: '入门', problemCount: 4 }, { difficulty: '提高', problemCount: 2 }] },
          ratings: ['OI', 'ACM'].map((track, index) => ({
            track, scope: 'GLOBAL', organizationId: null, organizationName: null,
            rating: 1520 - index * 200, peakRating: 1520 - index * 200, ratedContestCount: 2, provisional: true,
            history: [0, 1].map(offset => ({
              contestId: offset + 1, contestTitle: '成长记录排版验收：' + '长标题'.repeat(12),
              ratingBefore: 1480 - index * 200, ratingAfter: 1520 - index * 200 - offset * 20,
              appliedDelta: 40 - offset * 20, rank: 1, fieldSize: 10,
              at: '2026-10-' + (25 - offset) + 'T01:00:00Z',
            })),
          })),
        }
        let richProfile = false
        let failProfile = true
        await page.route('**/api/users/' + account.userId + '/profile/overview', async route => {
          if (failProfile) await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'SERVICE_UNAVAILABLE', message: '服务暂时不可用' }) })
          else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: richProfile ? populatedOverview : { ...realOverview, recentSubmissions: [], activity: [], ratings: [] } }) })
        })
        await page.reload()
        const profileError = page.getByRole('alert').filter({ has: page.getByRole('heading', { name: '暂时无法显示内容', exact: true }) })
        await expect(profileError).toBeVisible()
        await expect(page.getByRole('heading', { name: '比赛安排', exact: true })).toBeVisible()
        await expect(page.getByText('还没有个人练习记录', { exact: true })).toHaveCount(0)
        failProfile = false
        await profileError.getByRole('button', { name: '重试', exact: true }).click()
        await expect(page.getByText('还没有个人练习记录', { exact: true })).toBeVisible()
        await expect(page.getByRole('link', { name: '去题库开始第一题' })).toHaveAttribute('href', '/personal/problems')
        expect(failures.every(value => value.endsWith(':503'))).toBe(true)
        richProfile = true
        for (const width of [1440, 800, 390]) {
          await page.setViewportSize({ width, height: 900 })
          await page.reload()
          if (font) {
            await page.addStyleTag({ content: '@font-face { font-family: "主页验收字体"; src: url("/__personal_home_test_font"); } body, button, select { font-family: "主页验收字体", sans-serif; }' })
            await page.evaluate(() => document.fonts.ready)
          }
          await page.getByRole('tab', { name: '成长记录', exact: true }).click()
          const picker = page.getByLabel('赛道与范围', { exact: true })
          await expect(picker).toBeVisible()
          await expect(page.getByRole('img', { name: /OI · 全局/ })).toBeVisible()
          await picker.selectOption('GLOBAL-global-ACM')
          await expect(page.getByRole('img', { name: /ACM · 全局/ })).toBeVisible()
          await expect(page.getByRole('meter')).toHaveCount(2)
          expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false)
          if (process.env.PROFILE_HOME_SCREENSHOT_DIR) {
            await page.evaluate(() => window.scrollTo(0, 0))
            await expect.poll(async () => (await page.getByRole('banner').boundingBox())?.y).toBe(0)
            await page.screenshot({ path: join(process.env.PROFILE_HOME_SCREENSHOT_DIR, name + '-growth-populated-' + width + '.png'), fullPage: true })
          }
        }
      } else expect(failures).toEqual([])
      expect(errors).toEqual([])
      console.log(JSON.stringify({ browser: name, unifiedHome: !administrator, viewports: 5, entryPaths: startPaths.length, failures: '仅预期故障注入' }))
    } finally {
      await browser.close()
      await fetch(baseURL + '/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { Cookie: session } })
    }
  })
}
